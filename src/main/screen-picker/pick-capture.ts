// The picture of a pick. An item is cut from a capture of its own window, so it never shows the bar, the
// overlays or a window that covers it. A region is cut from the display, as the user sees it.
//
// Nothing here writes a picture to the disk or to a log.

import { sourceText } from "@pokebots/i18n/source";
import { Effect, Schema, Semaphore } from "effect";
import type { Rectangle } from "electron";
import {
  type CaptureDisplay,
  type CaptureImage,
  type CaptureSource,
  nativeSize,
  regionPixels,
} from "../screen-capture";
import { type PickWindow, rectIntersection } from "./native-target-finder";

/** The largest side of a picture. As PNG it stays far below the size limit of an attachment. */
const MAX_PICTURE_SIDE = 2000;
/** `desktopCapturer` draws every open window at the size of the one that it needs. */
const MAX_WINDOW_CAPTURE_SIDE = 2560;
const PREVIEW_SIZE = { width: 320, height: 96 };
/** A capture has whole pixels, so its shape can differ a little from the window. */
const SHAPE_TOLERANCE_PIXELS = 3;
const SHAPE_TOLERANCE_SHARE = 0.01;
const OPAQUE = 250;

/** A screen picker operation that failed. The cause is safe for the user, or stays in the log. */
export class ScreenPickerFailed extends Schema.TaggedError<ScreenPickerFailed>()("ScreenPickerFailed", {
  cause: Schema.Defect(),
}) {}

export function pictureFailed(): ScreenPickerFailed {
  return new ScreenPickerFailed({ cause: new Error(sourceText("error.agent.screenCaptureFailed")) });
}

/** The part of a `NativeImage` that a pick uses. */
interface PickImage extends CaptureImage {
  crop(rectangle: Rectangle): PickImage;
  resize(options: { width: number; height: number; quality: "good" }): PickImage;
  /** BGRA. */
  toBitmap(): Uint8Array;
}

type PickSource = Omit<CaptureSource, "thumbnail"> & { thumbnail: PickImage };

export interface PickPicture {
  png: Uint8Array;
  width: number;
  height: number;
  previewUrl: string;
}

export interface PickCapturerOptions {
  getSources: (options: {
    types: Array<"screen" | "window">;
    thumbnailSize: { width: number; height: number };
  }) => Promise<PickSource[]>;
  /** The picture of a window that is not in the sources: on macOS each window above the normal level. */
  readWindow?: (window: PickWindow) => PickImage | null;
}

export class PickCapturer {
  readonly #options: PickCapturerOptions;
  /** Two captures at once would each hold a picture of every open window. */
  readonly #turn = Semaphore.makeUnsafe(1);

  constructor(options: PickCapturerOptions) {
    this.#options = options;
  }

  /** `rect` is in DIP in the desktop. The part of it outside the window is cut off. */
  captureItem(
    window: PickWindow,
    rect: Rectangle,
    scaleFactor: number,
  ): Effect.Effect<PickPicture, ScreenPickerFailed> {
    return this.#turn.withPermit(
      Effect.gen({ self: this }, function* () {
        const bounds = window.captureBounds;
        const visible = rectIntersection(rect, bounds);
        if (!visible) return yield* pictureFailed();
        const pixels = nativeSize({ bounds, scaleFactor });
        const scale = Math.min(1, MAX_WINDOW_CAPTURE_SIDE / Math.max(pixels.width, pixels.height));
        const sources = yield* this.#sources("window", {
          width: Math.max(1, Math.round(pixels.width * scale)),
          height: Math.max(1, Math.round(pixels.height * scale)),
        });
        const source = sources.find(({ id }) => id.startsWith(`window:${window.id}:`));
        return yield* attempt(() => {
          const captured = source?.thumbnail ?? this.#options.readWindow?.(window);
          if (!captured || captured.isEmpty()) return null;
          const image = windowOnly(captured, bounds);
          return image && encode(image.crop(regionPixels({ bounds }, image.getSize(), visible)));
        });
      }),
    );
  }

  captureRegion(
    display: CaptureDisplay,
    rect: Rectangle,
    onlyDisplay: boolean,
  ): Effect.Effect<PickPicture, ScreenPickerFailed> {
    return this.#turn.withPermit(
      Effect.gen({ self: this }, function* () {
        const sources = yield* this.#sources("screen", nativeSize(display));
        // Some Linux desktops give no display id. With one display there is only one screen to take.
        const source =
          sources.find(({ display_id }) => display_id === String(display.id)) ??
          (onlyDisplay && sources.length === 1 ? sources[0] : undefined);
        if (!source || source.thumbnail.isEmpty()) return yield* pictureFailed();
        const image = source.thumbnail;
        return yield* attempt(() => encode(image.crop(regionPixels(display, image.getSize(), rect))));
      }),
    );
  }

  #sources(type: "screen" | "window", thumbnailSize: { width: number; height: number }) {
    return Effect.tryPromise({
      try: () => this.#options.getSources({ types: [type], thumbnailSize }),
      catch: pictureFailed,
    });
  }
}

function attempt(make: () => PickPicture | null): Effect.Effect<PickPicture, ScreenPickerFailed> {
  return Effect.try({ try: make, catch: pictureFailed }).pipe(
    Effect.flatMap((picture) => (picture ? Effect.succeed(picture) : Effect.fail(pictureFailed()))),
  );
}

/**
 * The capture with only the window in it. A system can put the shadow of the window, or empty space,
 * around it. Then the shape of the capture is not the shape of the window, and the window is the part
 * with no transparent pixels. Null when that part is not the window either: a cut there would show
 * something that the user did not pick.
 */
function windowOnly(image: PickImage, bounds: Rectangle): PickImage | null {
  if (hasShapeOf(image.getSize(), bounds)) return image;
  const size = image.getSize();
  const opaque = opaquePart(image.toBitmap(), size.width, size.height);
  return opaque && hasShapeOf(opaque, bounds) ? image.crop(opaque) : null;
}

function hasShapeOf(size: { width: number; height: number }, bounds: Rectangle): boolean {
  const expected = (size.width * bounds.height) / bounds.width;
  return Math.abs(expected - size.height) <= Math.max(SHAPE_TOLERANCE_PIXELS, size.height * SHAPE_TOLERANCE_SHARE);
}

/** The middle row and column find it: the corners of a window can be round. */
function opaquePart(pixels: Uint8Array, width: number, height: number): Rectangle | null {
  const solid = (x: number, y: number) => (pixels[(y * width + x) * 4 + 3] ?? 0) >= OPAQUE;
  const column = Math.floor(width / 2);
  const row = Math.floor(height / 2);
  let left = 0;
  let right = width - 1;
  let top = 0;
  let bottom = height - 1;
  while (left < right && !solid(left, row)) left += 1;
  while (right > left && !solid(right, row)) right -= 1;
  while (top < bottom && !solid(column, top)) top += 1;
  while (bottom > top && !solid(column, bottom)) bottom -= 1;
  return right > left && bottom > top ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null;
}

function scaledInto(image: PickImage, box: { width: number; height: number }): PickImage {
  const { width, height } = image.getSize();
  const scale = Math.min(1, box.width / width, box.height / height);
  if (scale === 1) return image;
  return image.resize({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: "good",
  });
}

function encode(cut: PickImage): PickPicture | null {
  if (cut.isEmpty()) return null;
  const image = scaledInto(cut, { width: MAX_PICTURE_SIDE, height: MAX_PICTURE_SIDE });
  const preview = Buffer.from(scaledInto(image, PREVIEW_SIZE).toPNG()).toString("base64");
  return { png: image.toPNG(), ...image.getSize(), previewUrl: `data:image/png;base64,${preview}` };
}
