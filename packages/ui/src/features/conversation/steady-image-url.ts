import { createEffect, createMemo, createSignal } from "solid-js";

/**
 * The URL that an `<img>` shows. A new URL replaces a drawn one only after it loads and decodes:
 * Chromium clears an image when its `src` changes, and the box stays empty until the new file
 * loads. A sent image gets the URL of its stored copy, and it keeps its pixels this way.
 */
export function createSteadyImageUrl(url: () => string | null | undefined): () => string | null {
  const [decoded, setDecoded] = createSignal<string | null>(null);
  const shown = createMemo<string | null>((previous = null) => {
    const next = url() ?? null;
    return previous && next && next !== previous && next !== decoded() ? previous : next;
  });
  createEffect(
    () => {
      const next = url() ?? null;
      return next !== shown() ? next : null;
    },
    (next) => {
      if (!next) return;
      const image = new Image();
      let done = false;
      image.src = next;
      // A URL that does not decode is shown too, so that the `<img>` reports the error.
      void image
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (done) return;
          done = true;
          setDecoded(next);
        });
      return () => {
        if (done) return;
        done = true;
        image.src = "";
      };
    },
  );
  return shown;
}

/**
 * Starts with `previewUrl` (usually already cached from the chat tile) and upgrades seamlessly to
 * `fullUrl` once the full-resolution image has decoded in the background.
 */
export function createProgressiveImageUrl(
  previewUrl: () => string | null | undefined,
  fullUrl: () => string | null | undefined,
): () => string | null {
  const [readyFull, setReadyFull] = createSignal<string | null>(null);
  createEffect(
    () => ({ preview: previewUrl() ?? null, full: fullUrl() ?? null }),
    ({ preview, full }) => {
      if (!full || !preview || preview === full) return;
      const image = new Image();
      let cancelled = false;
      image.src = full;
      void image
        .decode()
        .then(() => {
          if (!cancelled) setReadyFull(full);
        })
        .catch(() => {
          // Keep the preview visible if full-resolution upgrade fails.
        });
      return () => {
        cancelled = true;
        image.src = "";
      };
    },
  );
  return createMemo<string | null>(() => {
    const full = fullUrl() ?? null;
    const preview = previewUrl() ?? null;
    if (!preview || preview === full || readyFull() === full) return full;
    return preview;
  });
}
