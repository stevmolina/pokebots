import assert from "node:assert/strict";
import { readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { app, BrowserWindow, nativeImage, protocol } from "electron";
import { VideoPosters } from "../src/main/video-posters";

// Makes the posters of the videos in `fixtures/video-posters` with the real decode window. `video-posters-e2e.ts` runs it.

const argument = (name: string) => {
  const value = process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
};
const fixtures = argument("fixtures");
const root = argument("root");
const reportPath = argument("report-path");

const TARGET_BYTES = 30_000;
const cases: { name: string; ms: number; bytes?: number }[] = [];

protocol.registerSchemesAsPrivileged([
  { scheme: "openbot-video", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const source = (file: string) => ({ path: join(fixtures, file), mimeType: "video/mp4" });

/** The part of the picture that is not near black. */
function litShare(jpeg: Buffer): number {
  const bitmap = nativeImage.createFromBuffer(jpeg).toBitmap();
  let lit = 0;
  for (let index = 0; index < bitmap.length; index += 4)
    if ((bitmap[index] ?? 0) + (bitmap[index + 1] ?? 0) + (bitmap[index + 2] ?? 0) > 96) lit += 1;
  return lit / (bitmap.length / 4);
}

async function run(): Promise<void> {
  const folder = join(root, "posters");
  let loaded = true;
  const options = { root: folder, resolve: () => Effect.succeed(source("upright.mp4")), underLoad: () => loaded };
  const posters = new VideoPosters(options);
  const make = async (name: string, id: string, file: string) => {
    const start = performance.now();
    const poster = await Effect.runPromise(posters.poster(id, source(file)));
    const bytes = poster ? Buffer.from(poster.data, "base64") : null;
    cases.push({ name, ms: Math.round(performance.now() - start), ...(bytes ? { bytes: bytes.length } : {}) });
    return { poster, bytes };
  };

  for (const [name, file, width, height] of [
    ["an upright video", "upright.mp4", 360, 640],
    ["a video with its index at the end", "moov-at-end.mp4", 1280, 720],
    ["a video that a phone recorded on its side", "sideways.mp4", 360, 640],
    ["a video that starts black", "black-start.mp4", 640, 360],
  ] as const) {
    const { poster, bytes } = await make(name, file, file);
    assert.ok(poster && bytes, `${name} has no poster.`);
    assert.deepEqual([poster.width, poster.height], [width, height], `${name} has the wrong size.`);
    assert.ok(
      Math.abs((poster.durationMs ?? 0) - (file === "black-start.mp4" ? 3400 : 3000)) < 150,
      `${name}: length.`,
    );
    assert.ok(bytes.length <= TARGET_BYTES, `The poster of ${name} has ${bytes.length} bytes.`);
    const picture = nativeImage.createFromBuffer(bytes).getSize();
    assert.ok(Math.max(picture.width, picture.height) <= 480, `The poster of ${name} is too large.`);
    assert.equal(picture.width > picture.height, width > height, `The poster of ${name} is turned.`);
    assert.ok(litShare(bytes) > 0.3, `The poster of ${name} is dark.`);
    await writeFile(join(dirname(reportPath), file.replace(".mp4", ".jpg")), bytes);
  }

  await writeFile(join(root, "broken.mp4"), "not a video");
  const broken = await Effect.runPromise(
    posters.poster("broken", { path: join(root, "broken.mp4"), mimeType: "video/mp4" }),
  );
  assert.equal(broken, null, "A file that does not decode has no poster.");
  cases.push({ name: "a file that does not decode", ms: 0 });

  // The files are kept, so a second service answers with no window.
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  const later = new VideoPosters(options);
  const again = await Effect.runPromise(later.poster("upright.mp4", { path: "/missing", mimeType: "video/mp4" }));
  assert.equal(again?.width, 360, "A kept poster is used again.");
  assert.equal((await Effect.runPromise(later.kept("upright.mp4")))?.width, 360, "The kept poster is read alone.");
  assert.equal(await Effect.runPromise(later.kept("new")), undefined, "A video with no poster yet is not a failure.");
  assert.equal(await Effect.runPromise(later.poster("broken", source("upright.mp4"))), null, "A failure is kept too.");
  assert.equal(BrowserWindow.getAllWindows().length, 0, "A kept poster opened a window.");
  cases.push({ name: "a kept poster", ms: 0 });

  // A file that cannot be read now says nothing about the video, so the next request works.
  const unread = Effect.runPromise(Effect.result(posters.poster("late", { path: "/missing", mimeType: "video/mp4" })));
  assert.equal((await unread)._tag, "Failure", "A file that cannot be read has no answer.");
  assert.equal((await make("a file that is there at the second try", "late", "upright.mp4")).poster?.width, 360);

  // A decoder that crashes ends its request at once, and the next request gets a new window.
  const crashed = Effect.runPromise(Effect.result(posters.poster("crash", source("moov-at-end.mp4"))));
  while (BrowserWindow.getAllWindows().length === 0) await new Promise((resolve) => setImmediate(resolve));
  for (const window of BrowserWindow.getAllWindows()) window.webContents.forcefullyCrashRenderer();
  assert.equal((await crashed)._tag, "Failure", "A crash is not an answer.");
  assert.equal((await make("a video after a crash of the decoder", "crash", "moov-at-end.mp4")).poster?.width, 1280);

  // Requests for one video share one decode, and each other video waits for its turn.
  const shared = await Promise.all(
    ["a", "a", "b", "c"].map((id) => Effect.runPromise(posters.poster(id, source("upright.mp4")))),
  );
  assert.ok(
    shared.every((poster) => poster?.height === 640),
    "A request at the same time failed.",
  );
  cases.push({ name: "requests at the same time", ms: 0 });

  // A new video waits while the computer is under load.
  const count = async () => (await readdir(folder)).length;
  const before = await count();
  posters.prepare("new");
  await new Promise((done) => setTimeout(done, 3_000));
  assert.equal(await count(), before, "A prepared poster was made under load.");
  posters.dispose();
  loaded = false;
  const calm = new VideoPosters(options);
  calm.prepare("new");
  const deadline = Date.now() + 15_000;
  while ((await count()) === before) {
    assert.ok(Date.now() < deadline, "The poster of a new video was not made.");
    await new Promise((done) => setTimeout(done, 100));
  }
  calm.dispose();
  assert.equal(BrowserWindow.getAllWindows().length, 0, "The window stays open after the stop.");
  cases.push({ name: "a new video", ms: 0 });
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
  await rm(root, { recursive: true, force: true });
  app.exit(error ? 1 : 0);
});
