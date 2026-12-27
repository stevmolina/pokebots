// Plays videos of a slow fake host in Chrome, through the real service worker of the web client
// (`apps/auth-api/service-worker/app-sw.js`) and its real page code (`web-attachment-media.ts` and
// `web-media-stream.ts`), and writes .openbot-build/web-media-stream-e2e/report.json. It checks that:
// - a video starts before the whole file is here, with its index at the start or at the end;
// - a seek reads no part again, and a lost part or a stopped worker does not end a video;
// - a removed player stops the reads, and a slow connection has at most two parts on their way;
// - an old worker, no worker, and a host without parts get the whole file, as before;
// - the worker refuses the address of another page, a navigation, a request without a range, and a file
//   that is closed by a host switch or a sign-out, and keeps nothing in Cache Storage.
//
// `--serve=<port>` checks nothing here. It serves a page that checks itself in a browser that no script drives,
// such as Safari on a phone, and prints its results and each range that its players ask for.
//
// `bun scripts/web-media-stream-e2e.ts [--serve=<port>] [--browser-executable=<path>]`. It needs a browser that plays H.264,
// so the default is Google Chrome. Run it under `~/.local/bin/vps-dev-run` on the VPS.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright-core";

/** What `web-media-stream-fixture.tsx` puts in the page. */
interface MediaTest {
  limit(): number;
  open(id: string, size: number, mimeType?: string): Promise<string | null>;
  openWhole(id: string, size: number): Promise<string | null>;
  start(id: string, url: string): Promise<number>;
  seek(id: string, seconds: number): Promise<number>;
  end(id: string): Promise<number>;
  remove(id: string): void;
  ask(url: string, range?: string): Promise<{ status: number; headers: Record<string, string>; bytes: number[] }>;
  switchHost(id: string): void;
  signOut(): void;
}
declare global {
  interface Window {
    mediaTest: MediaTest;
  }
}

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/web-media-stream-e2e");
const FIXTURES = join(ROOT, "scripts/fixtures/video-posters");
const PART_BYTES = 128 * 1024;
/** What the fake host adds to a file, so that a player that needs the whole file is easy to see. */
const PADDING = 6 * 1024 * 1024;
const ALL_PARTS = Math.ceil(PADDING / PART_BYTES);
const PART_DELAY_MS = 40;
const SLOW_PART_DELAY_MS = 650;
const cases: { name: string; detail?: unknown }[] = [];
const passed = (name: string, detail?: unknown) => {
  cases.push({ name, ...(detail === undefined ? {} : { detail }) });
  process.stdout.write(`ok   ${name} ${detail === undefined ? "" : JSON.stringify(detail)}\n`);
};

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

const upright = readFileSync(join(FIXTURES, "upright.mp4"));
const atEnd = readFileSync(join(FIXTURES, "moov-at-end.mp4"));
const moov = boxStart(atEnd, "moov");
const front = Buffer.concat([upright, padding(PADDING)]);
const tail = Buffer.concat([atEnd.subarray(0, moov), padding(PADDING), atEnd.subarray(moov)]);
/** Above the limit of a file that the chat holds in memory. */
const large = Buffer.concat([upright, padding(PADDING * 10)]);
const fileOf = (id: string) => (id.startsWith("tail") ? tail : id.startsWith("large") ? large : front);

interface FakeHost {
  /** The part that each request read, or -1 for the whole file. */
  reads: { id: string; index: number }[];
  /** The most parts that were on their way at the same time. */
  most: number;
  delay: number;
  failures: number;
}

/** The web client page, its worker and a fake host on one origin. An `old` worker does not know the media messages. */
async function startServer(script: string, worker: string, port = 0) {
  const host: FakeHost = { reads: [], most: 0, delay: PART_DELAY_MS, failures: 0 };
  let out = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const send = (type: string, body: string | Buffer) => response.writeHead(200, { "content-type": type }).end(body);
    if (url.pathname === "/app")
      return send(
        "text/html",
        '<!doctype html><link rel="icon" href="data:,"><body><script type="module" src="/page.js"></script>',
      );
    if (url.pathname === "/page.js") return send("text/javascript", script);
    if (url.pathname === "/app-sw.js") return send("text/javascript", worker);
    if (url.pathname === "/log") {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const parts = host.reads.length;
        process.stdout.write(`${new Date().toISOString().slice(11, 23)} parts=${parts} ${Buffer.concat(chunks)}\n`);
        response.writeHead(204).end();
      });
      return;
    }
    // The real server answers an unknown path under /app with the page of the app.
    if (!url.pathname.startsWith("/host/")) return response.writeHead(404).end("<h1>From the network</h1>");
    const id = url.pathname.slice("/host/".length);
    const start = url.searchParams.get("start");
    host.reads.push({ id, index: start === null ? -1 : Number(start) / PART_BYTES });
    out += 1;
    host.most = Math.max(host.most, out);
    setTimeout(() => {
      out -= 1;
      if (id.startsWith("flaky") && Number(start) > 0 && host.failures > 0) {
        host.failures -= 1;
        response.writeHead(503).end();
        return;
      }
      const from = Number(start ?? 0);
      const length = url.searchParams.get("length");
      send("application/octet-stream", fileOf(id).subarray(from, length === null ? undefined : from + Number(length)));
    }, host.delay);
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return { url: `http://127.0.0.1:${address.port}`, host, stop: () => server.close() };
}

/** Longer than a part takes, so a read that should not start had the time to start. */
const settle = (host: FakeHost) => new Promise((done) => setTimeout(done, host.delay * 8));
const indexesOf = (host: FakeHost, id: string) => host.reads.filter((read) => read.id === id).map((read) => read.index);

async function openPage(context: BrowserContext, url: string, controlled = true): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${url}/app`);
  await page.waitForFunction(() => window.mediaTest !== undefined);
  if (!controlled) return page;
  await page.evaluate(async () => {
    const controls = new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", done));
    await navigator.serviceWorker.register("/app-sw.js", { scope: "/app" });
    if (!navigator.serviceWorker.controller) await controls;
  });
  return page;
}

const open = (page: Page, id: string, mimeType?: string) =>
  page.evaluate(([name, size, type]) => window.mediaTest.open(name, size, type), [
    id,
    fileOf(id).length,
    mimeType,
  ] as const);
const start = (page: Page, id: string, url: string) =>
  page.evaluate(([name, address]) => window.mediaTest.start(name, address), [id, url] as const);
const end = (page: Page, id: string) => page.evaluate((name) => window.mediaTest.end(name), id);
const remove = (page: Page, id: string) => page.evaluate((name) => window.mediaTest.remove(name), id);
const ask = (page: Page, url: string, range?: string) =>
  page.evaluate(([address, value]) => window.mediaTest.ask(address, value), [url, range] as const);
async function openStream(page: Page, id: string): Promise<string> {
  const url = await open(page, id);
  assert.match(url ?? "", /^\/app\/__media\/[0-9a-f-]{36}$/u, `${id} does not stream.`);
  return url ?? "";
}

async function checkPlayback(context: BrowserContext, base: string, host: FakeHost): Promise<void> {
  const page = await openPage(context, base);
  for (const id of ["front", "tail"]) {
    host.most = 0;
    const url = await openStream(page, id);
    const ms = await start(page, id, url);
    const parts = indexesOf(host, id).length;
    assert.ok(parts < ALL_PARTS / 4, `${id} showed its first frame after ${parts} of ${ALL_PARTS} parts.`);
    if (id === "front") assert.ok((await page.evaluate(() => window.mediaTest.seek("front", 2))) >= 1.9);
    assert.ok((await end(page, id)) > 2.8, `${id} did not play to its end.`);
    const indexes = indexesOf(host, id);
    assert.equal(new Set(indexes).size, indexes.length, "A part was read again.");
    assert.ok(!indexes.includes(-1), "The whole file was read.");
    assert.ok(host.most <= 4, `${host.most} parts were on their way.`);
    await remove(page, id);
    passed(`${id} starts before the whole file is here${id === "front" ? ", and seeks" : ""}`, {
      ms,
      parts,
      of: ALL_PARTS,
      together: host.most,
    });
  }

  host.failures = 2;
  await start(page, "flaky", await openStream(page, "flaky"));
  assert.ok((await end(page, "flaky")) > 2.8);
  await settle(host);
  assert.equal(host.failures, 0, "No part failed.");
  await remove(page, "flaky");
  passed("a lost part does not end a video");

  // The browser can stop the worker at any time.
  const url = await openStream(page, "restart");
  await start(page, "restart", url);
  const devtools = await context.newCDPSession(page);
  await devtools.send("ServiceWorker.enable");
  await devtools.send("ServiceWorker.stopAllWorkers");
  assert.equal((await ask(page, url, "bytes=0-")).status, 206, "A new worker does not know the file.");
  assert.ok((await end(page, "restart")) > 2.8);
  await remove(page, "restart");
  passed("a stopped worker starts again without its state");

  assert.equal(await page.evaluate(() => window.mediaTest.limit()), Number.POSITIVE_INFINITY);
  const largeUrl = await openStream(page, "large");
  await start(page, "large", largeUrl);
  // The player fills its own buffer. This shows how fast the parts go to it.
  const before = indexesOf(host, "large").length;
  await new Promise((done) => setTimeout(done, 1_000));
  const second = indexesOf(host, "large").length - before;
  await remove(page, "large");
  await settle(host);
  const left = indexesOf(host, "large").length;
  await settle(host);
  assert.equal(indexesOf(host, "large").length, left, "The reads go on after the player left.");
  assert.ok(left <= before + second + 4, `A player that left read ${left - before - second} parts more.`);
  passed("a removed player stops the reads", { parts: left, of: ALL_PARTS * 10, partsInOneSecond: second });

  // The card asks for the whole file after an error of the player.
  const openWhole = (id: string) =>
    page.evaluate(([name, size]) => window.mediaTest.openWhole(name, size), [id, fileOf(id).length] as const);
  const address = await openStream(page, "whole");
  const whole = await openWhole("whole");
  assert.match(whole ?? "", /^blob:/u, "The whole file did not load after an error.");
  await start(page, "whole", whole ?? "");
  await remove(page, "whole");
  assert.equal((await ask(page, address, "bytes=0-1")).status, 404, "The address still plays.");
  assert.equal(indexesOf(host, "whole").filter((index) => index === -1).length, 1);
  assert.equal(await openWhole("whole"), null, "A whole file loaded again.");
  assert.equal(await openWhole("large"), null, "A large file loaded whole.");
  passed("a player error loads the whole file, up to the limit");

  host.delay = SLOW_PART_DELAY_MS;
  // The first slow part shows that the connection is slow.
  const slow = await openStream(page, "slow");
  await settle(host);
  host.most = 0;
  await start(page, "slow", slow);
  await settle(host);
  await remove(page, "slow");
  assert.equal(host.most, 2, `${host.most} parts were on their way on a slow connection.`);
  host.delay = PART_DELAY_MS;
  passed("a slow connection has two parts on their way");
  await page.close();
}

async function checkAnswers(context: BrowserContext, base: string): Promise<void> {
  const page = await openPage(context, base);
  const url = await openStream(page, "front");
  const size = front.length;
  const probe = await ask(page, url, "bytes=0-1");
  assert.equal(probe.status, 206);
  assert.deepEqual(probe.bytes, [...front.subarray(0, 2)]);
  const expected = {
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "content-length": "2",
    "content-range": `bytes 0-1/${size}`,
    "content-security-policy": "default-src 'none'; sandbox",
    "content-type": "video/mp4",
    "x-content-type-options": "nosniff",
  };
  assert.deepEqual(probe.headers, expected);
  // The answer ends where the parts that are here end.
  const middle = await ask(page, url, `bytes=${PART_BYTES - 4}-`);
  assert.deepEqual(middle.bytes, [...front.subarray(PART_BYTES - 4, PART_BYTES - 4 + middle.bytes.length)]);
  const [, middleEnd = ""] = /^bytes 131068-(\d+)\//u.exec(middle.headers["content-range"] ?? "") ?? [];
  assert.equal((Number(middleEnd) + 1) % PART_BYTES, 0, `A wrong range: ${middle.headers["content-range"]}.`);
  assert.equal(Number(middle.headers["content-length"]), Number(middleEnd) + 1 - (PART_BYTES - 4));
  const last = await ask(page, url, `bytes=${size - 5}-${size + 100}`);
  assert.equal(last.headers["content-range"], `bytes ${size - 5}-${size - 1}/${size}`);
  const after = await ask(page, url, `bytes=${size}-`);
  assert.deepEqual([after.status, after.headers["content-range"]], [416, `bytes */${size}`]);
  passed("the answers of the ranges");

  assert.equal((await ask(page, url)).status, 404, "A request without a range got an answer.");
  // Another page of the same origin, which plays its own file.
  const other = await openPage(context, base);
  const own = await openStream(other, "front");
  assert.equal((await ask(other, own, "bytes=0-1")).status, 206);
  const foreign = await ask(other, url, "bytes=0-1");
  assert.deepEqual(
    [foreign.status, foreign.bytes],
    [404, [...Buffer.from("Not found")]],
    "A page read the file of another page.",
  );
  passed("the address of another page is refused");

  const frame = await page.evaluate(async (address) => {
    const element = document.createElement("iframe");
    const loaded = new Promise((done) => (element.onload = done));
    element.src = address;
    document.body.append(element);
    await loaded;
    return element.contentDocument?.body?.innerHTML ?? "";
  }, url);
  assert.equal(frame, "", "A frame showed the file.");
  const visited = await other.goto(`${base}${url}`);
  assert.deepEqual([visited?.status(), visited?.fromServiceWorker()], [404, true], "A navigation got the file.");
  assert.equal(await other.locator("body").innerText(), "Not found", "A navigation showed content.");
  await other.close();
  passed("a navigation is refused");

  assert.equal(await open(page, "page", "text/html"), null, "A page got an address.");
  await page.evaluate(() => window.mediaTest.switchHost("other"));
  assert.equal((await ask(page, url, "bytes=0-1")).status, 404, "The file of the old host still plays.");
  const next = await openStream(page, "front");
  await page.evaluate(() => window.mediaTest.signOut());
  assert.equal((await ask(page, next, "bytes=0-1")).status, 404, "A file still plays after the sign-out.");
  passed("a host switch and a sign-out end the addresses");

  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    return urls.filter((item) => item.includes("__media") || item.includes("/host/"));
  });
  assert.deepEqual(cached, [], "Cache Storage holds a file.");
  passed("nothing goes to Cache Storage");
  await page.close();
}

/** The whole file, as before. */
async function checkWholeFile(name: string, page: Page, host: FakeHost): Promise<void> {
  host.reads.length = 0;
  const url = await open(page, "front");
  assert.match(url ?? "", /^blob:/u, `${name}: the file has no blob address.`);
  await start(page, "front", url ?? "");
  assert.deepEqual(indexesOf(host, "front"), [-1], `${name}: the file was not read once, whole.`);
  await page.close();
  passed(`${name} gets the whole file`);
}

async function main(): Promise<void> {
  rmSync(join(OUT, "report.json"), { force: true });
  mkdirSync(OUT, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(ROOT, "scripts/web-media-stream-fixture.tsx")],
    target: "browser",
    conditions: ["browser"],
  });
  const script = await built.outputs[0]?.text();
  assert.ok(script, "The page did not build.");
  const worker = readFileSync(join(ROOT, "apps/auth-api/service-worker/app-sw.js"), "utf8")
    .replace("__OPENBOT_BUILD_ID__", "test")
    .replace("__OPENBOT_APP_NAME__", "Pokebots");
  const servePort = process.argv.find((item) => item.startsWith("--serve="))?.split("=")[1];
  if (servePort) {
    // The first listener sees each request before the worker answers it.
    const logged = `self.addEventListener("fetch", (event) => {
      const range = event.request.headers.get("Range");
      if (!event.request.url.includes("/__media/")) return;
      const step = event.request.destination + " " + event.request.mode;
      event.waitUntil(fetch("/log", { method: "POST", body: JSON.stringify({ step, range }) }));
    });\n${worker}`;
    const { url } = await startServer(script, logged, Number(servePort));
    const auto = JSON.stringify({ front: front.length, tail: tail.length, large: large.length });
    process.stdout.write(`${url}/app?auto=${encodeURIComponent(auto)}\n`);
    return;
  }
  const oldWorker = worker.replaceAll("openbot-media-", "openbot-unknown-");
  assert.notEqual(oldWorker, worker);
  const executablePath = process.argv.find((item) => item.startsWith("--browser-executable="))?.split("=")[1];
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const current = await startServer(script, worker);
  const old = await startServer(script, oldWorker);
  let error: string | null = null;
  try {
    const context = await browser.newContext();
    await checkPlayback(context, current.url, current.host);
    await checkAnswers(context, current.url);
    await checkWholeFile("a page with an old worker", await openPage(context, old.url), old.host);
    const oldHost = await openPage(context, current.url);
    await oldHost.goto(`${current.url}/app?host=old`);
    await oldHost.waitForFunction(() => window.mediaTest !== undefined);
    await checkWholeFile("a host without parts", oldHost, current.host);
    const blocked = await browser.newContext({ serviceWorkers: "block" });
    await checkWholeFile("a page without a worker", await openPage(blocked, current.url, false), current.host);
  } catch (cause) {
    error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
    process.stderr.write(`${error}\n`);
    process.exitCode = 1;
  } finally {
    await browser.close();
    current.stop();
    old.stop();
  }
  const report = { status: error ? "failed" : "passed", browser: browser.version(), error, cases };
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

await main();
