import type { AttachmentSummary } from "@pokebots/contracts/ipc";
import { type AttachmentPoster, decodeAttachmentPoster } from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import { type Accessor, createEffect, createSignal } from "solid-js";
import { observeNear } from "../../on-screen";
import type { AttachmentMediaSource } from "./AttachmentCards";

/** The picture that a video shows before it plays, with its shape and its length. */
export interface VideoPoster {
  url: string;
  width: number;
  height: number;
  /** Null when the file does not give its length. */
  durationSeconds: number | null;
}

/** The address of a file on a joined server. */
const REMOTE_PREVIEW_URL = /^openbot-remote-attachment:/;

/** True for a video that a joined server holds: its first frame costs a download. */
export function isRemoteVideoUrl(url: string | null | undefined): boolean {
  return REMOTE_PREVIEW_URL.test(url ?? "");
}

export function videoPosterOf(poster: AttachmentPoster): VideoPoster {
  return {
    url: `data:image/jpeg;base64,${poster.data}`,
    width: poster.width,
    height: poster.height,
    durationSeconds: poster.durationMs === null ? null : poster.durationMs / 1000,
  };
}

/**
 * How to get the poster of a video, or undefined for a file on this computer: its player reads the first
 * frame from the file.
 */
export function videoPosterLoader(
  attachment: AttachmentSummary,
  mediaSource: Pick<AttachmentMediaSource, "loadPoster"> | undefined,
): (() => Promise<VideoPoster | null>) | undefined {
  const { previewUrl } = attachment;
  if (previewUrl) return isRemoteVideoUrl(previewUrl) ? () => fetchVideoPoster(previewUrl) : undefined;
  return mediaSource?.loadPoster ? () => mediaSource.loadPoster?.(attachment) ?? Promise.resolve(null) : undefined;
}

/** Reads the poster of a video of a joined server. Null when the server gives none, as an older one. */
async function fetchVideoPoster(previewUrl: string): Promise<VideoPoster | null> {
  try {
    const url = new URL(previewUrl);
    url.search = "?poster=1";
    const response = await fetch(url);
    return response.ok ? videoPosterOf(decodeAttachmentPoster(await response.json())) : null;
  } catch {
    return null;
  }
}

/** A video this far from the screen gets its poster, so a scroll at a usual speed shows no empty player. */
const NEAR_SCREEN = 600;
/** The server can be offline or busy at the first try. Then a video that is still near is asked for again. */
const RETRY_MS = [2_000, 8_000, 30_000];

/** The poster of the video in `stage`. It loads when the video is near the screen. */
export function createVideoPoster(
  stage: Accessor<HTMLElement | undefined>,
  load: Accessor<(() => Promise<VideoPoster | null>) | undefined>,
): Accessor<VideoPoster | null> {
  const [poster, setPoster] = createSignal<VideoPoster | null>(null);
  createEffect(
    () => ({ element: stage(), wanted: load() !== undefined }),
    ({ element, wanted }) => {
      if (!element || !wanted) return;
      let near = false;
      let tries = 0;
      let active = true;
      /** True from the start of a request to the end of the wait after it. */
      let busy = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        const run = load();
        if (!active || !near || busy || !run || tries > RETRY_MS.length) return;
        busy = true;
        void run()
          .catch(() => null)
          .then((found) => {
            if (!active) return;
            if (found) {
              stop();
              setPoster(found);
              return;
            }
            timer = setTimeout(() => {
              busy = false;
              start();
            }, RETRY_MS[tries]);
            tries += 1;
          });
      };
      const stop = observeNear(element, NEAR_SCREEN, (value) => {
        near = value;
        start();
      });
      return () => {
        active = false;
        clearTimeout(timer);
        stop();
      };
    },
  );
  return poster;
}
