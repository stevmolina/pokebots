import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Deferred, Effect, Result } from "effect";
import { app, BrowserWindow, protocol } from "electron";
import { MEDIA_PART_BYTES, RemoteMediaStreams } from "../src/main/remote-media-stream";
import { RemoteRequestError } from "../src/main/remote-server-errors";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";

// Plays the videos in `fixtures/video-posters` from a fake server. `video-stream-e2e.ts` runs it.

const argument = (name: string) => {
  const value = process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
};
const fixtures = argument("fixtures");
const reportPath = argument("report-path");
const ORIGIN = "openbot-stream://test";
/** What the fake server adds to a file, so that a player that needs the whole file is easy to see. */
const PADDING = 24 * 1024 * 1024;
const PART_DELAY_MS = 40;
const cases: { name: string; ms?: number; parts?: number }[] = [];

protocol.registerSchemesAsPrivileged([
  { scheme: "openbot-stream", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

/** An MP4 box that players skip. */
function padding(size: number): Buffer {
  const box = Buffer.alloc(size);
  box.writeUInt32BE(size, 0);
  box.write("free", 4, "latin1");
  return box;
}

/** The start of the box `name` at the top level of an MP4 file. */
function boxStart(file: Buffer, name: string): number {
  for (let at = 0; at < file.length; at += file.readUInt32BE(at))
    if (file.toString("latin1", at + 4, at + 8) === name) return at;
  throw new Error(`The file has no ${name} box.`);
}

const files = new Map<string, { bytes: Buffer; mimeType: string }>();
const reads: { id: string; index: number }[] = [];
const readsOf = (id: string) => reads.filter((read) => read.id === id).length;
/** The reads at the end of "flaky", where its index is, that still fail. */
let failures = 2;
let chat: Deferred.Deferred<void> | null = null;

const media = new RemoteMediaStreams({
  read: (_serverId, id, start, length) =>
    Effect.gen(function* () {
      reads.push({ id, index: start / MEDIA_PART_BYTES });
      yield* Effect.sleep(PART_DELAY_MS);
      const file = files.get(id);
      if (!file || (id === "flaky" && start >= PADDING && failures-- > 0))
        return yield* new RemoteWorkflowError({ cause: new Error("The connection was lost.") });
      if (start >= file.bytes.length)
        return yield* new RemoteWorkflowError({
          cause: new RemoteRequestError(416, "No such range."),
        });
      return { size: file.bytes.length, mimeType: file.mimeType, bytes: file.bytes.subarray(start, start + length) };
    }),
  afterChat: () => Effect.suspend(() => (chat ? Deferred.await(chat) : Effect.void)),
});

async function until(what: string, test: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!test()) {
    assert.ok(Date.now() < deadline, `This did not occur: ${what}.`);
    await new Promise((done) => setTimeout(done, 10));
  }
}
/** Longer than a part takes, so a read that should not start had the time to start. */
const settle = () => new Promise((done) => setTimeout(done, PART_DELAY_MS * 5));

async function run(): Promise<void> {
  const front = await readFile(join(fixtures, "upright.mp4"));
  files.set("front", { bytes: Buffer.concat([front, padding(PADDING)]), mimeType: "video/mp4" });
  const tail = await readFile(join(fixtures, "moov-at-end.mp4"));
  const moov = boxStart(tail, "moov");
  files.set("tail", {
    bytes: Buffer.concat([tail.subarray(0, moov), padding(PADDING), tail.subarray(moov)]),
    mimeType: "video/mp4",
  });
  files.set("flaky", { bytes: files.get("tail")?.bytes ?? tail, mimeType: "video/mp4" });
  files.set("page", { bytes: Buffer.from("<h1>Hello</h1>"), mimeType: "text/html" });
  const allParts = Math.ceil(PADDING / MEDIA_PART_BYTES);

  protocol.handle("openbot-stream", async (request) => {
    const id = new URL(request.url).pathname.slice(1);
    if (id === "")
      return new Response("<!doctype html><title>Video</title>", { headers: { "Content-Type": "text/html" } });
    const range = request.headers.get("Range") ?? "bytes=0-";
    const answer = await Effect.runPromise(Effect.result(media.response("server", id, range, () => ({}))));
    return Result.isSuccess(answer) && answer.success ? answer.success : new Response("Not found", { status: 404 });
  });
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  await window.loadURL(`${ORIGIN}/`);
  /** The parts that the server sent when the first frame of a file showed. */
  const atFrame = new Map<string, number>();
  window.on("page-title-updated", (_event, id) => atFrame.set(id, readsOf(id)));
  const page = (code: string) => window.webContents.executeJavaScript(`(async () => { ${code} })()`);
  /** Plays a file to its end. `seek` is the position, in seconds, where it goes after the first frame. */
  const play = (id: string, seek = 0): Promise<{ first: number; time: number; error: number | null }> =>
    page(`
      const video = document.createElement("video");
      video.muted = true;
      document.body.append(video);
      const start = performance.now();
      const frame = new Promise((done) => (video.onplaying = () => {
        document.title = "${id}";
        done(performance.now() - start);
      }));
      const end = new Promise((done) => { video.onended = done; video.onerror = done; });
      video.src = "${ORIGIN}/${id}";
      void video.play().catch(() => undefined);
      const first = await Promise.race([frame, end.then(() => -1)]);
      if (${seek} > 0) video.currentTime = ${seek};
      await end;
      const result = { first: Math.round(first), time: video.currentTime, error: video.error?.code ?? null };
      video.removeAttribute("src");
      video.load();
      video.remove();
      return result;
    `);

  for (const [name, id] of [
    ["a video with its index at the start", "front"],
    ["a video with its index at the end", "tail"],
  ] as const) {
    const played = await play(id);
    const parts = atFrame.get(id) ?? allParts;
    assert.equal(played.error, null, `${name} does not play.`);
    assert.ok(played.time > 2.8, `${name} did not play to its end.`);
    assert.ok(parts < allParts / 2, `${name} showed its first frame after ${parts} of ${allParts} parts.`);
    cases.push({ name, ms: played.first, parts });
  }

  // A replay and a seek find their parts in memory.
  const again = await play("front", 2);
  assert.equal(again.error, null, "A replay with a seek failed.");
  await settle();
  const indexes = reads.filter((read) => read.id === "front").map((read) => read.index);
  assert.equal(new Set(indexes).size, indexes.length, "A replay read its parts again.");
  cases.push({ name: "a replay with a seek", ms: again.first });

  // The player asks again after a lost connection.
  const flaky = await play("flaky");
  assert.ok(failures <= 0, "No part failed.");
  assert.ok(flaky.error === null && flaky.time > 2.8, `A lost connection ended the video: ${JSON.stringify(flaky)}.`);
  cases.push({ name: "a video that loses its connection", ms: flaky.first });

  // A reader that leaves stops the reads, although it asked for the whole file.
  media.clear();
  reads.length = 0;
  await page(`
    const reader = (await fetch("${ORIGIN}/front", { headers: { Range: "bytes=0-" } })).body.getReader();
    await reader.read();
    await reader.cancel();
  `);
  await settle();
  const atCancel = reads.length;
  await settle();
  assert.equal(reads.length, atCancel, "The reads go on after the reader left.");
  assert.ok(atCancel < allParts / 2, `A reader that left read ${atCancel} parts.`);
  cases.push({ name: "a reader that leaves", parts: atCancel });

  // A reader that does not read more asks for no more parts than the ones ahead.
  media.clear();
  reads.length = 0;
  const idle = await Effect.runPromise(media.response("server", "front", "bytes=0-", () => ({})));
  const idleReader = idle?.body?.getReader();
  await idleReader?.read();
  await settle();
  assert.ok(reads.length <= 9, `A reader that waits read ${reads.length} parts.`);
  await idleReader?.cancel();
  cases.push({ name: "a reader that waits", parts: reads.length });

  // A chat read goes first. A player that leaves while it waits reads nothing.
  media.clear();
  reads.length = 0;
  chat = Deferred.makeUnsafe<void>();
  const held = Effect.runPromise(media.response("server", "front", "bytes=0-", () => ({})));
  let fed = false;
  let early = false;
  void Effect.runPromise(media.whenFed("server")).then(() => {
    early = true;
  });
  await settle();
  assert.equal(reads.length, 0, "A part went before the chat.");
  assert.equal(early, false, "A poster went before the first part of a player.");
  await Effect.runPromise(Deferred.succeed(chat, undefined));
  chat = null;
  const answer = await held;
  assert.equal(answer?.status, 206);
  // A poster waits for a player that waits, and not for one that has its part.
  const reader = answer?.body?.getReader();
  await reader?.read();
  const waiting = reader?.read().then(() => reader.read());
  void Effect.runPromise(media.whenFed("server")).then(() => {
    fed = true;
  });
  await waiting;
  await until("a poster goes after the player", () => fed);
  await reader?.cancel();
  cases.push({ name: "the chat goes first" });

  // A part that was on its way when its server was removed is not kept.
  await settle();
  media.clear();
  reads.length = 0;
  const removed = Effect.runPromise(media.response("server", "tail", "bytes=0-", () => ({})));
  await until("the read of a part", () => reads.length > 0);
  media.forget("server");
  await (await removed)?.body?.cancel();
  await settle();
  const before = reads.length;
  await (await Effect.runPromise(media.response("server", "tail", "bytes=0-", () => ({}))))?.body?.cancel();
  assert.ok(reads.length > before, "A part of a removed server was kept.");
  // A player that still plays at a sign-out gets no more, also of the parts in memory.
  const left = (await Effect.runPromise(media.response("server", "tail", "bytes=0-", () => ({}))))?.body?.getReader();
  await left?.read();
  media.clear();
  await assert.rejects(async () => left?.read(), "A player went on after the sign-out.");
  await settle();
  reads.length = 0;
  await (await Effect.runPromise(media.response("server", "tail", "bytes=0-", () => ({}))))?.body?.cancel();
  assert.ok(reads.length > 0, "A part of the account that left was kept.");
  cases.push({ name: "a removed server" });

  const headers = async (id: string, range: string) => {
    const response = await Effect.runPromise(media.response("server", id, range, () => ({ "X-Test": "1" })));
    await response?.body?.cancel();
    return response && [response.status, response.headers.get("Content-Range"), response.headers.get("X-Test")];
  };
  const size = files.get("front")?.bytes.length ?? 0;
  assert.deepEqual(await headers("front", "bytes=10-19"), [206, `bytes 10-19/${size}`, "1"]);
  assert.deepEqual(await headers("front", "bytes=-5"), [206, `bytes ${size - 5}-${size - 1}/${size}`, "1"]);
  assert.deepEqual(await headers("front", `bytes=${size + MEDIA_PART_BYTES}-`), [416, null, "1"]);
  assert.equal(await headers("page", "bytes=0-"), null, "A page is not a file for a player.");
  cases.push({ name: "the answers of the ranges" });
  window.destroy();
}

app.on("window-all-closed", () => undefined);
void app.whenReady().then(async () => {
  let error: string | null = null;
  try {
    await run();
  } catch (cause) {
    error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
  }
  await writeFile(reportPath, `${JSON.stringify({ status: error ? "failed" : "passed", error, cases }, null, 2)}\n`);
  app.exit(error ? 1 : 0);
});
