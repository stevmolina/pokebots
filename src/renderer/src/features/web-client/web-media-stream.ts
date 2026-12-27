import { isDynamicRecord } from "@pokebots/contracts/runtime-values";

// Plays a video or an audio file of the host while it arrives (`attachment-ranges-v1`).
//
// A player streams only from an address, so this page makes one with a random token, and the service worker
// (`app-sw.js`) answers it. The worker keeps nothing: for each `Range` request it asks the page that made the
// request for the bytes, so it can restart at any time, and a token means nothing in another page.
//
// Each answer is short: one part of the file, and the parts after it that are already here. The player asks again
// from its end. A player that is full or gone asks for nothing, so only the few parts ahead are read after that.

const MEDIA_PATH = "/app/__media/";
const MEDIA_PING = "openbot-media-ping";
const MEDIA_READ = "openbot-media-read";
/** An older worker does not know the ping. */
const PING_MS = 1_500;
const PART_BYTES = 128 * 1024;
/** All files together. */
const KEPT_BYTES = 32 * 1024 * 1024;
/** The parts on their way at the same time, for all players together. */
const MIN_PARTS = 2;
const MAX_PARTS = 4;
/** A part that takes longer than this fills the connection, which the chat uses too. */
const FAST_PART_MS = 500;

/** One part of a file, with the size of the whole file. */
export interface WebMediaPart {
  size: number;
  bytes: Uint8Array<ArrayBuffer>;
}

interface MediaFile {
  /** One of the types that the worker plays. */
  mimeType: string;
  size: number;
  read: (start: number, length: number) => Promise<WebMediaPart>;
}

interface PendingPart {
  token: string;
  file: MediaFile;
  index: number;
  started: boolean;
  /** A player waits for it. Without one, it is only read ahead. */
  needed: boolean;
  bytes: Promise<Uint8Array<ArrayBuffer>>;
  resolve: (bytes: Uint8Array<ArrayBuffer>) => void;
  reject: (error: unknown) => void;
}

const files = new Map<string, MediaFile>();
// The first entry is the least recently used.
const kept = new Map<string, { token: string; bytes: Uint8Array<ArrayBuffer> }>();
const pending = new Map<string, PendingPart>();
let keptBytes = 0;
let reading = 0;
let limit = MIN_PARTS;
let listening = false;
let checked: { worker: ServiceWorker; plays: Promise<boolean> } | null = null;

/** The worker that answers this page. Null on the first visit, until it takes over, and without service workers. */
function controller(): ServiceWorker | null {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
}

/** False when no file can stream in this page. When true, the worker can still be too old. */
export function webMediaStreamsPossible(): boolean {
  return controller() !== null;
}

/**
 * An address that plays the file, with the function that ends it and drops its parts. Null when this page has no
 * worker that can answer it, or when the first part does not arrive: the caller then reads the whole file.
 */
export async function openWebMediaStream(file: MediaFile): Promise<{ url: string; close: () => void } | null> {
  if (file.size === 0 || !(await workerPlays())) return null;
  if (!listening) {
    listening = true;
    navigator.serviceWorker.addEventListener("message", onWorkerMessage);
  }
  const token = crypto.randomUUID();
  files.set(token, file);
  try {
    await partOf(token, file, 0);
  } catch {
    close(token);
    return null;
  }
  return { url: `${MEDIA_PATH}${token}`, close: () => close(token) };
}

function workerPlays(): Promise<boolean> {
  const worker = controller();
  if (!worker) return Promise.resolve(false);
  if (checked?.worker !== worker) {
    const plays = new Promise<boolean>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const answered = (value: boolean) => {
        clearTimeout(timer);
        port1.close();
        resolve(value);
      };
      const timer = setTimeout(() => answered(false), PING_MS);
      port1.onmessage = () => answered(true);
      worker.postMessage({ type: MEDIA_PING }, [port2]);
    });
    checked = { worker, plays };
  }
  return checked.plays;
}

/** Answers the worker with the bytes from a position, with null for an unknown token, or with `failed`. */
function onWorkerMessage(event: MessageEvent): void {
  const message = event.data;
  const port = event.ports[0];
  if (!port || !isDynamicRecord(message) || message.type !== MEDIA_READ) return;
  const { token, start, end } = message;
  const file = typeof token === "string" ? files.get(token) : undefined;
  if (typeof token !== "string" || typeof start !== "number" || !file) {
    port.postMessage(null);
    return;
  }
  const { mimeType, size } = file;
  if (start >= size) {
    port.postMessage({ mimeType, size, bytes: null });
    return;
  }
  const index = Math.floor(start / PART_BYTES);
  const partStart = index * PART_BYTES;
  partOf(token, file, index).then(
    (part) => {
      const parts = [part];
      while (parts.length < MAX_PARTS) {
        const next = kept.get(`${token}:${index + parts.length}`);
        if (!next) break;
        parts.push(next.bytes);
      }
      readAhead(token, file, index + parts.length - 1);
      const bytes = joined(parts).slice(start - partStart, typeof end === "number" ? end + 1 - partStart : undefined);
      port.postMessage({ mimeType, size, bytes }, [bytes.buffer]);
    },
    () => port.postMessage({ failed: true }),
  );
}

function joined(parts: Uint8Array<ArrayBuffer>[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0));
  parts.forEach((part, at) => {
    bytes.set(part, at * PART_BYTES);
  });
  return bytes;
}

/** One part, from memory or from the host. It also starts the parts after it. */
function partOf(token: string, file: MediaFile, index: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = `${token}:${index}`;
  const ready = kept.get(key);
  if (ready) {
    kept.delete(key);
    kept.set(key, ready);
  }
  const result = ready ? Promise.resolve(ready.bytes) : want(token, file, index, true);
  readAhead(token, file, index);
  return result;
}

/** Starts the parts after `index`. */
function readAhead(token: string, file: MediaFile, index: number): void {
  const last = Math.min(index + limit - 1, Math.ceil(file.size / PART_BYTES) - 1);
  // After a seek, the parts ahead of the old position are not needed.
  for (const [key, part] of pending)
    if (part.token === token && !part.started && !part.needed && (part.index < index || part.index > last))
      pending.delete(key);
  for (let next = index + 1; next <= last; next += 1)
    if (!kept.has(`${token}:${next}`)) void want(token, file, next, false);
  readNext();
}

function want(token: string, file: MediaFile, index: number, needed: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const key = `${token}:${index}`;
  const known = pending.get(key);
  if (known) {
    known.needed ||= needed;
    return known.bytes;
  }
  let resolve: PendingPart["resolve"] = () => undefined;
  let reject: PendingPart["reject"] = () => undefined;
  const bytes = new Promise<Uint8Array<ArrayBuffer>>((onBytes, onError) => {
    resolve = onBytes;
    reject = onError;
  });
  pending.set(key, { token, file, index, started: false, needed, bytes, resolve, reject });
  // Nobody waits for a part that is read ahead, so its error has no other reader.
  bytes.catch(() => undefined);
  return bytes;
}

function readNext(): void {
  while (reading < limit) {
    const waiting = [...pending].filter(([, part]) => !part.started);
    const next = waiting.find(([, part]) => part.needed) ?? waiting[0];
    if (!next) return;
    next[1].started = true;
    void read(...next);
  }
}

async function read(key: string, part: PendingPart): Promise<void> {
  const { file, token } = part;
  const start = part.index * PART_BYTES;
  const asked = performance.now();
  reading += 1;
  try {
    const { size, bytes } = await file.read(start, PART_BYTES);
    limit = performance.now() - asked < FAST_PART_MS ? Math.min(MAX_PARTS, limit + 1) : MIN_PARTS;
    if (size !== file.size || bytes.byteLength !== Math.min(PART_BYTES, size - start))
      throw new Error("The host sent an incomplete part.");
    if (files.get(token) !== file) throw new Error("The file is closed.");
    keep(key, token, bytes);
    part.resolve(bytes);
  } catch (error) {
    part.reject(error);
  } finally {
    reading -= 1;
    if (pending.get(key) === part) pending.delete(key);
    readNext();
  }
}

function keep(key: string, token: string, bytes: Uint8Array<ArrayBuffer>): void {
  kept.set(key, { token, bytes });
  keptBytes += bytes.byteLength;
  for (const oldest of kept.keys()) {
    if (keptBytes <= KEPT_BYTES) break;
    drop(oldest);
  }
}

function drop(key: string): void {
  keptBytes -= kept.get(key)?.bytes.byteLength ?? 0;
  kept.delete(key);
}

function close(token: string): void {
  files.delete(token);
  for (const [key, part] of kept) if (part.token === token) drop(key);
  for (const [key, part] of pending) {
    if (part.token !== token) continue;
    pending.delete(key);
    // A part on its way ends in `read`, which does not keep it.
    if (!part.started) part.reject(new Error("The file is closed."));
  }
}
