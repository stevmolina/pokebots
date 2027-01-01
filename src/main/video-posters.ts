import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { setPriority } from "node:os";
import { join } from "node:path";
import {
  ATTACHMENT_POSTER_EDGE,
  type AttachmentPoster,
  decodeAttachmentPoster,
} from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { Deferred, Effect, Schema, Semaphore } from "effect";
import { BrowserWindow, session as electronSession } from "electron";
import { runCauseEffect } from "../backend/effect-boundary";
import { fileResponse } from "./file-response";

// Small pictures of the video attachments of this computer, kept on disk (`attachment-poster-v1`).
//
// A video from a joined server arrives whole, so its player was empty until the user pressed Play and
// the file was there. A poster is typically under 30 KB and holds the shape and the length of the video.
//
// A window that is never shown decodes one frame, as `video-reader.ts` does: no ffmpeg ships with the
// app. It reads the file in ranges, so a long video costs about as much as a short one. The window has
// its own session in memory, which can load only the one file that it decodes now.
//
// An attachment id names bytes that do not change, so a poster is made once: soon after the video is
// stored, or at the first request for an older one. One decode runs at a time. A request goes before the
// prepared ones, and those wait while the server is under load. The caller reads the attachment
// before its poster, so a poster of a deleted attachment is never sent.

const POSTER_PARTITION = "openbot-video-posters";
/** The scheme of `video-reader.ts`, with a handler of its own in this session. */
const VIDEO_SCHEME = "openbot-video";
const ORIGIN = `${VIDEO_SCHEME}://poster`;
/** Part of each file name. A change of the picture makes new posters. */
const POSTER_FORMAT = `v1-${ATTACHMENT_POSTER_EDGE}`;
const POSTER_CACHE_BYTES = 64 * 1024 * 1024;
const POSTER_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** The directory is checked against its budget after this many new posters, and at the first one. */
const PRUNE_EVERY = 64;
/** The picture gets a lower quality, then a smaller size, until it is under this size. */
const POSTER_TARGET_BYTES = 30_000;
const DECODE_TIMEOUT = "10 seconds";
/** A busy server can take long to start the window. That says nothing about the video. */
const WINDOW_TIMEOUT = "20 seconds";
/** After this many decodes that crashed or did not end in time, the video has no poster for a while. */
const MAX_FAILURES = 2;
const FAILURE_MS = 10 * 60_000;
/** The window takes about 100 MB, so it closes when no video needs it. */
const WINDOW_IDLE_MS = 15_000;
/** More requests than this at the same time get "busy". */
const MAX_WAITING = 32;
/** An older entry that falls out is made at its first request. */
const MAX_PREPARED = 200;
/** A stored video is not in its message yet, and the turn that made it can still run. */
const PREPARE_DELAY = "2 seconds";
const PREPARE_LOAD_DELAY = "15 seconds";
/** Below the agents and the app itself. */
const DECODER_NICENESS = 10;

/** The host could not make the poster now. A later request can work. */
export class VideoPosterBusy extends Schema.TaggedError<VideoPosterBusy>()("VideoPosterBusy", {}) {}

/** The window did not start, or it could not read the file. */
class DecodeFailed extends Schema.TaggedError<DecodeFailed>()("DecodeFailed", {}) {}
/** The decoder crashed, gave no usable answer or did not end in time. */
class DecodeStopped extends Schema.TaggedError<DecodeStopped>()("DecodeStopped", {}) {}

interface VideoSource {
  path: string;
  mimeType: string;
}

const DecodeResult = Schema.NullOr(
  Schema.Struct({
    width: Schema.Number,
    height: Schema.Number,
    durationMs: Schema.NullOr(Schema.Number),
    data: Schema.String,
  }),
);

/**
 * The function that the decode window runs. It answers null when Chromium cannot decode the file. The
 * first frame is the picture, so Play continues from it. A first frame of one color, such as a fade
 * from black, says nothing about the video, so a later frame replaces it.
 */
const DECODER_SCRIPT = `window.pokebotsPoster = async (url, edge, targetBytes) => {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    const loaded = await new Promise((resolve) => {
      video.onloadeddata = () => resolve(true);
      video.onerror = () => resolve(false);
      video.src = url;
    });
    const { videoWidth: width, videoHeight: height } = video;
    if (!loaded || width < 1 || height < 1) return null;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const plain = () => {
      canvas.width = canvas.height = 16;
      context.drawImage(video, 0, 0, 16, 16);
      const { data } = context.getImageData(0, 0, 16, 16);
      let low = 255;
      let high = 0;
      for (let index = 0; index < data.length; index += 4) {
        const light = (data[index] * 3 + data[index + 1] * 6 + data[index + 2]) / 10;
        low = Math.min(low, light);
        high = Math.max(high, light);
      }
      return high - low < 12;
    };
    for (const time of duration === null ? [] : [Math.min(1, duration / 2), duration / 10]) {
      if (!plain()) break;
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.onerror = resolve;
        video.currentTime = time;
      });
    }
    let data = "";
    for (const [side, quality] of [[edge, 0.7], [edge, 0.5], [edge, 0.35], [(edge * 2) / 3, 0.35]]) {
      const scale = Math.min(1, side / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
      if (data.length * 0.75 <= targetBytes) break;
    }
    return { width, height, durationMs: duration === null ? null : Math.round(duration * 1000), data };
  } finally {
    video.removeAttribute("src");
    video.load();
  }
};
true`;

export interface VideoPostersOptions {
  root: string;
  /** The file of an attachment that a message still shows, or null. */
  resolve: (attachmentId: string) => Effect.Effect<VideoSource | null, unknown>;
  /** True while the computer has no room for work that nobody waits for. */
  underLoad: () => boolean;
}

export class VideoPosters {
  readonly #options: VideoPostersOptions;
  readonly #logger = createPokebotsLogger("video-posters");
  readonly #decodes = Semaphore.makeUnsafe(1);
  readonly #pending = new Map<string, Deferred.Deferred<AttachmentPoster | null, VideoPosterBusy>>();
  readonly #prepared = new Set<string>();
  readonly #failures = new Map<string, { count: number; at: number }>();
  #preparing = false;
  #waiting = 0;
  #written = 0;
  #window: BrowserWindow | null = null;
  #idle: ReturnType<typeof setTimeout> | null = null;
  #media: { token: string; source: VideoSource; unread: boolean } | null = null;
  /** Ends the decode that runs now. The answer of a window that closed never comes. */
  #stopDecode: (() => void) | null = null;
  #sessionReady = false;
  #disposed = false;

  constructor(options: VideoPostersOptions) {
    this.#options = options;
  }

  /** The poster on disk: null for a video that has none, and undefined when it is not made yet. */
  kept(attachmentId: string): Effect.Effect<AttachmentPoster | null | undefined> {
    return readPoster(join(this.#options.root, `${posterKey(attachmentId)}.json`));
  }

  /** The poster of a video, made now when there is none. Null when this computer cannot decode the video. */
  readonly poster = Effect.fn("VideoPosters.poster")(function* (
    this: VideoPosters,
    attachmentId: string,
    source: VideoSource,
  ): Effect.fn.Return<AttachmentPoster | null, VideoPosterBusy> {
    const key = posterKey(attachmentId);
    const pending = this.#pending.get(key);
    if (pending) return yield* Deferred.await(pending);
    if (this.#waiting >= MAX_WAITING) return yield* new VideoPosterBusy();
    const request = Deferred.makeUnsafe<AttachmentPoster | null, VideoPosterBusy>();
    this.#pending.set(key, request);
    this.#waiting += 1;
    // The request that started the decode can end first, as when its member leaves. The others still wait.
    yield* Effect.forkDetach(
      this.#load(key, source).pipe(
        Effect.onExit((exit) => Deferred.done(request, exit)),
        Effect.ensuring(
          Effect.sync(() => {
            this.#pending.delete(key);
            this.#waiting -= 1;
          }),
        ),
        Effect.ignore,
      ),
    );
    return yield* Deferred.await(request);
  });

  /** Makes the poster of a new video soon, when the computer has time for it. */
  prepare(attachmentId: string): void {
    if (this.#disposed) return;
    this.#prepared.add(attachmentId);
    for (const oldest of this.#prepared) {
      if (this.#prepared.size <= MAX_PREPARED) break;
      this.#prepared.delete(oldest);
    }
    if (this.#preparing) return;
    this.#preparing = true;
    Effect.runFork(
      this.#prepareAll().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#preparing = false;
          }),
        ),
      ),
    );
  }

  dispose(): void {
    this.#disposed = true;
    this.#prepared.clear();
    this.#closeWindow();
    if (this.#sessionReady) electronSession.fromPartition(POSTER_PARTITION).protocol.unhandle(VIDEO_SCHEME);
    this.#sessionReady = false;
  }

  readonly #prepareAll = Effect.fn("VideoPosters.prepareAll")(function* (this: VideoPosters) {
    while (!this.#disposed) {
      yield* Effect.sleep(PREPARE_DELAY);
      const [attachmentId] = this.#prepared;
      if (attachmentId === undefined) return;
      if (this.#waiting > 0) continue;
      if (this.#options.underLoad()) {
        yield* Effect.sleep(PREPARE_LOAD_DELAY);
        continue;
      }
      this.#prepared.delete(attachmentId);
      // A video that fails here is tried again at its first request.
      yield* this.#options.resolve(attachmentId).pipe(
        Effect.flatMap((source) => (source ? this.poster(attachmentId, source) : Effect.succeed(null))),
        Effect.ignore,
      );
    }
  });

  readonly #load = Effect.fn("VideoPosters.load")(function* (this: VideoPosters, key: string, source: VideoSource) {
    const path = join(this.#options.root, `${key}.json`);
    const kept = yield* readPoster(path);
    if (kept !== undefined) return kept;
    const failure = this.#failures.get(key);
    if (failure && Date.now() - failure.at > FAILURE_MS) this.#failures.delete(key);
    else if (failure && failure.count >= MAX_FAILURES) return null;
    const made = yield* this.#decodes.withPermit(this.#decode(source)).pipe(
      Effect.catchTag("DecodeStopped", () =>
        Effect.gen({ self: this }, function* () {
          if (this.#disposed) return yield* new VideoPosterBusy();
          this.#failures.set(key, { count: (this.#failures.get(key)?.count ?? 0) + 1, at: Date.now() });
          this.#logger.warn("A video poster was not made.");
          return yield* new VideoPosterBusy();
        }),
      ),
      Effect.catchTag("DecodeFailed", () => Effect.fail(new VideoPosterBusy())),
    );
    // A poster that is not on disk is made again at the next request.
    yield* this.#write(path, JSON.stringify(made)).pipe(Effect.ignore);
    return made;
  });

  readonly #decode = Effect.fn("VideoPosters.decode")(function* (
    this: VideoPosters,
    source: VideoSource,
  ): Effect.fn.Return<AttachmentPoster | null, DecodeFailed | DecodeStopped> {
    if (this.#disposed) return yield* new DecodeFailed();
    if (this.#idle) clearTimeout(this.#idle);
    const token = randomUUID();
    const media = { token, source, unread: false };
    this.#media = media;
    return yield* this.#openWindow().pipe(
      Effect.timeoutOrElse({ duration: WINDOW_TIMEOUT, orElse: () => Effect.fail(new DecodeFailed()) }),
      Effect.flatMap((window) =>
        Effect.tryPromise(
          () =>
            new Promise<unknown>((resolve, reject) => {
              this.#stopDecode = () => reject(new Error("The window closed."));
              window.webContents
                .executeJavaScript(
                  `pokebotsPoster(${JSON.stringify(`${ORIGIN}/${token}`)}, ${ATTACHMENT_POSTER_EDGE}, ${POSTER_TARGET_BYTES})`,
                )
                .then(resolve, reject);
            }),
        ).pipe(
          Effect.flatMap((value) => Schema.decodeUnknownEffect(DecodeResult)(value)),
          Effect.flatMap((value) => Effect.try(() => (value === null ? null : decodeAttachmentPoster(value)))),
          Effect.mapError(() => new DecodeStopped()),
          Effect.timeoutOrElse({ duration: DECODE_TIMEOUT, orElse: () => Effect.fail(new DecodeStopped()) }),
        ),
      ),
      // The file was not read, so "no poster" is not known and is not kept.
      Effect.flatMap((poster) =>
        poster === null && media.unread ? Effect.fail(new DecodeFailed()) : Effect.succeed(poster),
      ),
      // A window that failed can hold a decoder that still runs.
      Effect.onError(() => Effect.sync(() => this.#closeWindow())),
      Effect.ensuring(
        Effect.sync(() => {
          this.#media = null;
          this.#stopDecode = null;
          if (this.#window) this.#idle = setTimeout(() => this.#closeWindow(), WINDOW_IDLE_MS);
        }),
      ),
    );
  });

  readonly #openWindow = Effect.fn("VideoPosters.openWindow")(function* (this: VideoPosters) {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    return yield* Effect.tryPromise({
      try: async () => {
        this.#prepareSession();
        const window = new BrowserWindow({
          show: false,
          width: 320,
          height: 240,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false,
            partition: POSTER_PARTITION,
          },
        });
        this.#window = window;
        const contents = window.webContents;
        contents.setAudioMuted(true);
        contents.setWindowOpenHandler(() => ({ action: "deny" }));
        contents.on("will-navigate", (event) => event.preventDefault());
        contents.on("will-redirect", (event) => event.preventDefault());
        contents.on("render-process-gone", () => {
          if (this.#window === window) this.#closeWindow();
        });
        await contents.loadURL(`${ORIGIN}/page`);
        try {
          setPriority(contents.getOSProcessId(), DECODER_NICENESS);
        } catch {
          // The decode is short. It also works at the usual priority.
        }
        await contents.executeJavaScript(DECODER_SCRIPT);
        return window;
      },
      catch: () => new DecodeFailed(),
    });
  });

  #prepareSession(): void {
    if (this.#sessionReady) return;
    const session = electronSession.fromPartition(POSTER_PARTITION, { cache: false });
    session.protocol.handle(VIDEO_SCHEME, async (request) => {
      const name = new URL(request.url).pathname.slice(1);
      if (name === "page")
        return new Response("<!doctype html><meta charset=utf-8><title>Video</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      const media = this.#media;
      if (!media || name !== media.token) return new Response("Not found", { status: 404 });
      try {
        return await runCauseEffect(
          fileResponse(
            media.source.path,
            { "Content-Type": media.source.mimeType, "Cache-Control": "no-store" },
            request.headers.get("Range"),
          ),
        );
      } catch {
        media.unread = true;
        return new Response("Not found", { status: 404 });
      }
    });
    session.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !details.url.startsWith(`${ORIGIN}/`) }),
    );
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.on("will-download", (event) => event.preventDefault());
    this.#sessionReady = true;
  }

  #closeWindow(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
    const window = this.#window;
    this.#window = null;
    this.#stopDecode?.();
    if (window && !window.isDestroyed()) window.destroy();
  }

  /** Writes the file whole, through a new name, so a reader never sees a part of it. */
  readonly #write = Effect.fn("VideoPosters.write")(function* (this: VideoPosters, path: string, text: string) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    yield* Effect.tryPromise(async () => {
      await mkdir(this.#options.root, { recursive: true, mode: 0o700 });
      await writeFile(temporary, text, { mode: 0o600 });
      await rename(temporary, path);
    }).pipe(Effect.onError(() => Effect.promise(() => rm(temporary, { force: true }))));
    if (this.#written++ % PRUNE_EVERY === 0) yield* Effect.forkDetach(this.#prune().pipe(Effect.ignore));
  });

  /** Removes the posters older than the age limit, then the oldest ones until the directory is in its budget. */
  readonly #prune = Effect.fn("VideoPosters.prune")(function* (this: VideoPosters) {
    const { root } = this.#options;
    const names = yield* Effect.tryPromise(() => readdir(root));
    const files: { path: string; size: number; at: number }[] = [];
    for (const name of names) {
      const path = join(root, name);
      const metadata = yield* Effect.promise(() => stat(path).catch(() => null));
      if (metadata?.isFile()) files.push({ path, size: metadata.size, at: metadata.mtimeMs });
    }
    files.sort((left, right) => left.at - right.at);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    const oldest = Date.now() - POSTER_MAX_AGE_MS;
    for (const file of files) {
      if (total <= POSTER_CACHE_BYTES && file.at >= oldest) break;
      yield* Effect.promise(() => rm(file.path, { force: true }).catch(() => undefined));
      total -= file.size;
    }
  });
}

function posterKey(attachmentId: string): string {
  return createHash("sha256").update(`${POSTER_FORMAT}:${attachmentId}`).digest("hex").slice(0, 32);
}

/** A kept poster, null for a video with no poster, or undefined when there is no usable file. */
function readPoster(path: string): Effect.Effect<AttachmentPoster | null | undefined> {
  return Effect.promise(async () => {
    try {
      const text = await readFile(path, "utf8");
      return text === "null" ? null : decodeAttachmentPoster(JSON.parse(text));
    } catch {
      return undefined;
    }
  });
}
