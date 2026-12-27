import type { AttachmentSummary } from "@pokebots/contracts/ipc";
import { bytesToBase64 } from "@pokebots/team-client/base64";
import { createWebAttachmentMedia } from "../src/renderer/src/features/web-client/web-attachment-media";

// The page of `web-media-stream-e2e.ts`: the attachment files of the web client, with a host that is an HTTP
// server. `?host=old` is a host without `attachment-ranges-v1`.

let hostId = "host";
const hostFile = async (path: string) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error("The host does not answer.");
  return new Uint8Array(await response.arrayBuffer());
};
const media = createWebAttachmentMedia(
  {
    download: async (id) => ({
      name: `${id}.mp4`,
      mimeType: "video/mp4",
      base64: bytesToBase64(await hostFile(`/host/${id}`)),
    }),
    attachmentPart: async (id, start, length) => ({
      size: sizes.get(id) ?? 0,
      bytes: await hostFile(`/host/${id}?start=${start}&length=${length}`),
    }),
  },
  () => hostId,
  undefined,
  undefined,
  undefined,
  () => !location.search.includes("host=old"),
);
const sizes = new Map<string, number>();
const videos = new Map<string, HTMLVideoElement>();

const page = {
  limit: () => media.mediaLimit,
  /** Presses Play on a file: its address, or null when it cannot play. */
  async open(id: string, size: number, mimeType = "video/mp4"): Promise<string | null> {
    sizes.set(id, size);
    const attachment: AttachmentSummary = {
      id,
      name: `${id}.mp4`,
      size,
      kind: "file",
      mimeType,
      previewKind: "none",
      previewUrl: null,
    };
    if (!(await media.load(attachment))) return null;
    // The store of the addresses changes after this task.
    await new Promise((done) => setTimeout(done));
    return media.url(id) ?? null;
  },
  /** Plays an address until its first frame, and gives the time that took. */
  async start(id: string, url: string): Promise<number> {
    const video = document.createElement("video");
    videos.set(id, video);
    video.muted = true;
    document.body.append(video);
    const asked = performance.now();
    await new Promise<void>((done, failed) => {
      video.onplaying = () => done();
      video.onerror = () => failed(new Error(`The video failed: ${video.error?.message}`));
      video.src = url;
      void video.play().catch(() => undefined);
    });
    return Math.round(performance.now() - asked);
  },
  async seek(id: string, seconds: number): Promise<number> {
    const video = videos.get(id);
    if (!video) throw new Error("No such video.");
    await new Promise<void>((done) => {
      video.onseeked = () => done();
      video.currentTime = seconds;
    });
    return video.currentTime;
  },
  /** Waits for the end, and gives the position there. */
  async end(id: string): Promise<number> {
    const video = videos.get(id);
    if (!video) throw new Error("No such video.");
    if (!video.ended)
      await new Promise<void>((done, failed) => {
        video.onended = () => done();
        video.onerror = () => failed(new Error(`The video failed: ${video.error?.message}`));
      });
    return video.currentTime;
  },
  /** Removes a player as `VideoPlayer.tsx` does. */
  remove(id: string): void {
    const video = videos.get(id);
    video?.pause();
    video?.removeAttribute("src");
    video?.load();
    video?.remove();
  },
  /** Asks the worker for a range, and gives the answer. */
  async ask(url: string, range?: string) {
    const response = await fetch(url, range === undefined ? {} : { headers: { Range: range } });
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, headers: Object.fromEntries(response.headers), bytes: [...bytes.slice(0, 16)] };
  },
  switchHost(id: string): void {
    hostId = id;
    media.forgetOtherHosts();
  },
  signOut: () => media.dispose(),
};

Object.assign(window, { mediaTest: page });
