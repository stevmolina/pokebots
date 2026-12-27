import { attachmentMimeTypeForName, playableMediaKind } from "@pokebots/contracts/attachment-files";
import { CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT } from "@pokebots/contracts/chat-preview";
import { isHtmlPageFile } from "@pokebots/contracts/chat-visual";
import type { AttachmentSummary } from "@pokebots/contracts/ipc";
import { base64ToBytes, bytesToBase64 } from "@pokebots/team-client/base64";
import { MOBILE_ATTACHMENT_BYTES } from "@pokebots/team-client/remote-peer";
import type { AttachmentMediaSource } from "@pokebots/ui/features/conversation/AttachmentCards";
import { type VideoPoster, videoPosterOf } from "@pokebots/ui/features/conversation/video-poster";
import { createStore } from "solid-js";
import { openWebMediaStream, webMediaStreamsPossible } from "./web-media-stream";
import type { WebWorkspaceRuntime } from "./web-runtime";

/** An image above this size keeps its file icon when no host preview is available. */
const WEB_THUMBNAIL_BYTES = 2 * 1024 * 1024;
/** Largest source image that can request a small host preview (`attachment-preview-v1`). */
const WEB_PREVIEW_SOURCE_BYTES = 40 * 1024 * 1024;
/**
 * The image that the user asked an agent to make. Above this size, the download and the base64 decode
 * stop the page for too long: about 0.5 s for 15 MB and 1 s for 30 MB.
 */
const WEB_GENERATED_IMAGE_BYTES = 20 * 1024 * 1024;
/** The chat holds each shown file in memory, so a larger file keeps its card and downloads on a click. */
const WEB_MEDIA_BYTES = MOBILE_ATTACHMENT_BYTES;
const CACHE_BYTES = 64 * 1024 * 1024;
/** The chat shares the host connection, so only a few full files download at the same time. */
const CONCURRENT_DOWNLOADS = 2;
/** Small image previews (30-150 KB) can download in parallel without filling the WebRTC buffer. */
const CONCURRENT_PREVIEW_DOWNLOADS = 6;

/** The host makes one poster at a time, so more requests only wait. They do not hold a place of a picture. */
const CONCURRENT_POSTERS = 2;
/** A poster is typically under 30 KB. */
const POSTER_CACHE_ENTRIES = 200;

const PREVIEWABLE_IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/avif"]);

/**
 * The only types that get an object URL. A blob URL has the origin of the app, so a type that a
 * browser can run as a page (HTML, SVG, XHTML) would get the account and host keys of this tab.
 */
const MEDIA_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "video/quicktime",
  "video/mp4",
]);
/**
 * An SVG thumbnail gets a `data:` URL, not an object URL. An `<img>` does not run SVG scripts, and
 * a `data:` document has no origin of its own, so the file cannot get the keys of this tab.
 */
const SVG_TYPE = "image/svg+xml";

/** A file that the chat already read from the host. */
interface WebMediaFile {
  name: string;
  blob: Blob;
}

export interface WebAttachmentMedia extends AttachmentMediaSource {
  /**
   * The file of an attachment that the chat holds, or that a running load gets. Null when neither,
   * so the caller reads it from the host. It starts no download.
   */
  file(attachmentId: string): Promise<WebMediaFile | null>;
  /** Holds the bytes of a file that the caller read from the host, so the chat and a later open use them. */
  keep(attachment: AttachmentSummary, bytes: Uint8Array<ArrayBuffer>): void;
  /** Drops every file of a host that is not the current one. */
  forgetOtherHosts(): void;
  /** Revokes every URL. */
  dispose(): void;
}

interface Entry {
  url: string;
  name: string;
  /** Null for a file that plays while it arrives. Its parts are in `web-media-stream.ts`. */
  blob: Blob | null;
  bytes: number;
  /** Ends the URL. A `data:` URL has nothing to end. */
  revoke?: () => void;
  /** True when the entry holds a resized preview copy rather than the full original file. */
  preview: boolean;
}

/**
 * Object URLs for the images, audio and video of host attachments. The browser client gets no
 * `previewUrl`, so each file is read through the host connection when the chat shows it.
 */
export function createWebAttachmentMedia(
  remote: Pick<WebWorkspaceRuntime, "download"> &
    Partial<Pick<WebWorkspaceRuntime, "downloadPreview" | "attachmentPoster" | "attachmentPart">>,
  hostId: () => string,
  urls: { create(blob: Blob): string; revoke(url: string): void } = {
    create: (blob) => URL.createObjectURL(blob),
    revoke: (url) => URL.revokeObjectURL(url),
  },
  supportsPreview?: () => boolean,
  supportsPoster?: () => boolean,
  supportsRanges?: () => boolean,
): WebAttachmentMedia {
  // Insertion order is the use order: the first entry is the least recently used.
  const entries = new Map<string, Entry>();
  // Decoded HTML attachments stay as raw bytes + text without creating same-origin object URLs.
  const htmlEntries = new Map<string, { name: string; bytes: Uint8Array<ArrayBuffer>; html: string }>();
  const [shown, setShown] = createStore<Record<string, string | undefined>>({});
  const loading = new Map<string, Promise<boolean>>();
  const posters = new Map<string, VideoPoster>();
  const htmlLoading = new Map<string, Promise<string | null>>();
  const waiting: (() => void)[] = [];
  const previewWaiting: (() => void)[] = [];
  const posterWaiting: (() => void)[] = [];
  let activePosters = 0;
  let active = 0;
  let activePreviews = 0;
  let cachedHost = "";
  let total = 0;
  let htmlTotal = 0;
  const HTML_CACHE_MAX_ENTRIES = 16;
  const HTML_CACHE_MAX_BYTES = 4 * 1024 * 1024;
  // A clear makes every running download stale, so it cannot store a URL that nothing revokes.
  let generation = 0;
  let disposed = false;

  // Fine-grained store writes so loading one attachment only notifies its own card, not every card on screen.
  const clear = () => {
    const oldKeys = [...entries.keys()];
    for (const entry of entries.values()) entry.revoke?.();
    entries.clear();
    htmlEntries.clear();
    posters.clear();
    loading.clear();
    htmlLoading.clear();
    total = 0;
    htmlTotal = 0;
    generation += 1;
    if (oldKeys.length > 0) {
      queueMicrotask(() => {
        if (disposed) return;
        setShown((draft) => {
          for (const key of oldKeys) if (!entries.has(key)) delete draft[key];
        });
      });
    }
  };
  /** The files of another host are not shown here, so a host switch drops them. */
  const currentHost = () => {
    const host = hostId();
    if (host !== cachedHost) {
      clear();
      cachedHost = host;
    }
    return host;
  };
  const store = (key: string, entry: Entry) => {
    const previous = entries.get(key);
    if (previous) {
      entries.delete(key);
      total -= previous.bytes;
      previous.revoke?.();
    }
    entries.set(key, entry);
    total += entry.bytes;
    const evicted: string[] = [];
    for (const [oldKey, old] of entries) {
      if (total <= CACHE_BYTES || oldKey === key) break;
      entries.delete(oldKey);
      total -= old.bytes;
      old.revoke?.();
      evicted.push(oldKey);
    }
    setShown((draft) => {
      for (const oldKey of evicted) delete draft[oldKey];
      draft[key] = entry.url;
    });
  };
  const slot = async () => {
    if (active >= CONCURRENT_DOWNLOADS) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
  };
  const release = () => {
    active -= 1;
    waiting.shift()?.();
  };
  const previewSlot = async () => {
    if (activePreviews >= CONCURRENT_PREVIEW_DOWNLOADS)
      await new Promise<void>((resolve) => previewWaiting.push(resolve));
    activePreviews += 1;
  };
  const releasePreview = () => {
    activePreviews -= 1;
    previewWaiting.shift()?.();
  };

  const entryFor = (
    attachment: AttachmentSummary,
    type: string,
    bytes: Uint8Array<ArrayBuffer>,
    preview = false,
  ): Entry => {
    const blob = new Blob([bytes], { type });
    const base = { name: attachment.name, blob, bytes: bytes.byteLength, preview };
    if (type === SVG_TYPE) return { ...base, url: `data:${SVG_TYPE};base64,${bytesToBase64(bytes)}` };
    const url = urls.create(blob);
    return { ...base, url, revoke: () => urls.revoke(url) };
  };
  const canStream = () => Boolean(remote.attachmentPart) && supportsRanges?.() === true && webMediaStreamsPossible();
  /** The largest file of this type that the chat holds. */
  const limitFor = (type: string, size: "thumbnail" | "generated") =>
    playableMediaKind(type) ? WEB_MEDIA_BYTES : size === "generated" ? WEB_GENERATED_IMAGE_BYTES : WEB_THUMBNAIL_BYTES;
  const canUsePreview = (type: string, size: "thumbnail" | "generated") =>
    size === "thumbnail" &&
    Boolean(remote.downloadPreview) &&
    supportsPreview?.() === true &&
    PREVIEWABLE_IMAGE_TYPES.has(type);

  async function download(
    attachment: AttachmentSummary,
    type: string,
    limit: number,
    key: string,
    usePreview: boolean,
  ) {
    const started = generation;
    if (usePreview && remote.downloadPreview) {
      await previewSlot();
      try {
        if (generation !== started) return false;
        const previewFile = await remote.downloadPreview(attachment.id);
        const bytes = base64ToBytes(previewFile.base64);
        const previewType = previewFile.mimeType.split(";", 1)[0]?.trim().toLowerCase() || type;
        if (bytes.byteLength <= WEB_THUMBNAIL_BYTES && MEDIA_TYPES.has(previewType) && generation === started) {
          store(key, entryFor(attachment, previewType, bytes, true));
          return true;
        }
      } catch {
        // Fall through to full download when the host has no small copy and the original fits.
      } finally {
        releasePreview();
      }
      if (attachment.size > limit || generation !== started) return false;
    }
    await slot();
    try {
      if (generation !== started) return false;
      const file = await remote.download(attachment.id);
      const bytes = base64ToBytes(file.base64);
      if (bytes.byteLength > limit || generation !== started) return false;
      store(key, entryFor(attachment, type, bytes, false));
      return true;
    } catch {
      // The card keeps its icon and its download button.
      return false;
    } finally {
      release();
    }
  }

  /** Gives a video or an audio file an address that plays while the file arrives. */
  async function stream(attachment: AttachmentSummary, type: string, key: string): Promise<boolean> {
    const { attachmentPart } = remote;
    if (!attachmentPart) return false;
    const started = generation;
    const opened = await openWebMediaStream({
      mimeType: type,
      size: attachment.size,
      read: (start, length) => {
        if (generation !== started || hostId() !== cachedHost) throw new Error("The file is of another host.");
        return attachmentPart(attachment.id, start, length);
      },
    });
    if (!opened) return false;
    if (generation !== started) {
      opened.close();
      return false;
    }
    store(key, {
      name: attachment.name,
      url: opened.url,
      blob: null,
      bytes: 0,
      revoke: opened.close,
      preview: false,
    });
    return true;
  }

  const storeHtml = (key: string, entry: { name: string; bytes: Uint8Array<ArrayBuffer>; html: string }) => {
    const previous = htmlEntries.get(key);
    if (previous) {
      htmlTotal -= previous.bytes.byteLength;
      htmlEntries.delete(key);
    }
    htmlEntries.set(key, entry);
    htmlTotal += entry.bytes.byteLength;
    for (const [oldKey, old] of htmlEntries) {
      if ((htmlEntries.size <= HTML_CACHE_MAX_ENTRIES && htmlTotal <= HTML_CACHE_MAX_BYTES) || oldKey === key) break;
      htmlEntries.delete(oldKey);
      htmlTotal -= old.bytes.byteLength;
    }
  };

  async function downloadHtml(attachment: AttachmentSummary, key: string): Promise<string | null> {
    const started = generation;
    await slot();
    try {
      if (generation !== started) return null;
      const file = await remote.download(attachment.id);
      const bytes = base64ToBytes(file.base64);
      if (bytes.byteLength > CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT || generation !== started) return null;
      const html = new TextDecoder().decode(bytes);
      if (!html.trim()) return null;
      storeHtml(key, { name: attachment.name, bytes, html });
      return html;
    } catch {
      return null;
    } finally {
      release();
    }
  }

  return {
    get thumbnailLimit() {
      return remote.downloadPreview && supportsPreview?.() === true ? WEB_PREVIEW_SOURCE_BYTES : WEB_THUMBNAIL_BYTES;
    },
    async loadPoster(attachment) {
      if (disposed || !remote.attachmentPoster || supportsPoster?.() !== true) return null;
      const key = `${currentHost()}:${attachment.id}`;
      const known = posters.get(key);
      if (known) return known;
      const started = generation;
      if (activePosters >= CONCURRENT_POSTERS) await new Promise<void>((resolve) => posterWaiting.push(resolve));
      activePosters += 1;
      try {
        if (generation !== started) return null;
        const poster = videoPosterOf(await remote.attachmentPoster(attachment.id));
        if (generation !== started) return null;
        posters.set(key, poster);
        for (const oldKey of posters.keys()) {
          if (posters.size <= POSTER_CACHE_ENTRIES) break;
          posters.delete(oldKey);
        }
        return poster;
      } catch {
        // The player shows without a picture.
        return null;
      } finally {
        activePosters -= 1;
        posterWaiting.shift()?.();
      }
    },
    generatedImageLimit: WEB_GENERATED_IMAGE_BYTES,
    get mediaLimit() {
      // A file that plays while it arrives is never whole in memory.
      return canStream() ? Number.POSITIVE_INFINITY : WEB_MEDIA_BYTES;
    },
    url: (id) => (disposed ? undefined : shown[`${hostId()}:${id}`]),
    readHtml(attachment) {
      if (disposed) return Promise.resolve(null);
      const host = currentHost();
      const key = `${host}:${attachment.id}`;
      const cached = htmlEntries.get(key);
      if (cached) {
        htmlEntries.delete(key);
        htmlEntries.set(key, cached);
        return Promise.resolve(cached.html);
      }
      const running = htmlLoading.get(key);
      if (running) return running;
      const mimeType = attachment.mimeType || attachmentMimeTypeForName(attachment.name);
      if (
        !isHtmlPageFile({ name: attachment.name, mimeType }) ||
        attachment.size > CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT
      ) {
        return Promise.resolve(null);
      }
      const job = downloadHtml(attachment, key).finally(() => {
        if (htmlLoading.get(key) === job) htmlLoading.delete(key);
      });
      htmlLoading.set(key, job);
      return job;
    },
    load(attachment, size = "thumbnail") {
      const host = currentHost();
      const key = `${host}:${attachment.id}`;
      const entry = entries.get(key);
      if (entry) {
        entries.delete(key);
        entries.set(key, entry);
        return Promise.resolve(true);
      }
      const running = loading.get(key);
      if (running) return running;
      const type = mediaType(attachment);
      if (!type) return Promise.resolve(false);
      const limit = limitFor(type, size);
      const usePreview = canUsePreview(type, size);
      const maxSourceSize = usePreview ? WEB_PREVIEW_SOURCE_BYTES : limit;
      const whole = () =>
        attachment.size > maxSourceSize ? false : download(attachment, type, limit, key, usePreview);
      const started = generation;
      const streams = playableMediaKind(type) !== null && canStream();
      if (!streams && attachment.size > maxSourceSize) return Promise.resolve(false);
      const job = (
        streams
          ? stream(attachment, type, key).then((opened) => opened || (generation === started && whole()))
          : Promise.resolve(whole())
      ).finally(() => {
        if (loading.get(key) === job) loading.delete(key);
      });
      loading.set(key, job);
      return job;
    },
    loadWhole(attachment) {
      const key = `${currentHost()}:${attachment.id}`;
      const running = loading.get(key);
      if (running) return running;
      const type = mediaType(attachment);
      const entry = entries.get(key);
      if (!type || !entry || entry.blob || attachment.size > WEB_MEDIA_BYTES) return Promise.resolve(false);
      entries.delete(key);
      entry.revoke?.();
      const job = download(attachment, type, WEB_MEDIA_BYTES, key, false).finally(() => {
        if (loading.get(key) === job) loading.delete(key);
      });
      loading.set(key, job);
      return job;
    },
    async file(attachmentId) {
      if (disposed) return null;
      const key = `${currentHost()}:${attachmentId}`;
      const running = loading.get(key);
      if (running && !(await running)) return null;
      const entry = entries.get(key);
      // Only return full-resolution files here; resized previews must not replace a real download.
      if (entry?.blob && !entry.preview) return { name: entry.name, blob: entry.blob };
      const runningHtml = htmlLoading.get(key);
      if (runningHtml) await runningHtml;
      const htmlEntry = htmlEntries.get(key);
      return htmlEntry ? { name: htmlEntry.name, blob: new Blob([htmlEntry.bytes], { type: "text/html" }) } : null;
    },
    keep(attachment, bytes) {
      if (disposed) return;
      const key = `${currentHost()}:${attachment.id}`;
      const type = mediaType(attachment);
      // Replace any resized preview with the full bytes, while leaving an existing full copy alone.
      const existing = entries.get(key);
      if (
        !type ||
        (existing && !existing.preview) ||
        loading.has(key) ||
        bytes.byteLength > limitFor(type, "generated")
      )
        return;
      store(key, entryFor(attachment, type, bytes, false));
    },
    forgetOtherHosts() {
      if (!disposed) currentHost();
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}

/** The allowed type of an attachment, from its own type or else its name. The host's file type is not used. */
function mediaType(attachment: AttachmentSummary): string | null {
  const declared =
    attachment.mimeType.split(";")[0]?.trim().toLowerCase() || attachmentMimeTypeForName(attachment.name);
  return MEDIA_TYPES.has(declared) || declared === SVG_TYPE ? declared : null;
}
