// The `chat` phase of `bun run perf:web`: how long a person waits for the text of a chat.
//
// It builds the page `src/renderer/src/preview/bench-chat-visible.tsx` (production mode), serves it here
// and drives it in Chromium. The page shows the real web client or the real desktop renderer over a mock
// host with many long chats and a simulated link. For each open of a chat it measures, from the click:
// - `readable`: the first frame in which a person can read a message of that chat. A loading screen, an
//   empty chat, covered text and text that is more than half transparent do not count.
// - `fresh`: the first frame in which a person can read a message that the host got just before the click
//   and that the client heard nothing about. Only the reply of the host can bring it.
// - `full`, for a cold open: when the client got the full page. A small preview can show the text before it.
// A `warm` open is of a chat whose page the client got before, and a `cold` open is of any other chat.
// While a reply streams, `receivedToPainted` is the time from the event of each part of the text at the
// client to the first frame in which a person can read that part.
//
// `mainThread` is the work of the main thread for one open. It depends less on the graphics of the computer.
//
// It finds text only through what the page shows, so the same script measures each revision. A frame counts
// after the browser finished it. Text that does not show in time is a failure and has no time.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { isDynamicRecord, isNumber } from "@pokebots/contracts/runtime-values";
import type { Logger } from "@pokebots/logging";
import type { Browser, CDPSession, Page } from "playwright-core";

const ROOT = resolve(import.meta.dirname, "..");
const LINKS = {
  local: { roundTripMs: 0, bitsPerSecond: 0 },
  slow: { roundTripMs: 280, bitsPerSecond: 256_000 },
} as const;
const AGENTS = 40;
/**
 * The characters of a message. A page of 50 `large` messages is the page of `docs/performance/slow-network.md`.
 * `markdown` has long answers with headings, lists, code and tables, after short questions.
 */
const SIZES = {
  typical: { characters: 600, content: "plain" },
  large: { characters: 4_200, content: "plain" },
  markdown: { characters: 2_400, content: "markdown" },
} as const;
/** How long a mouse button stays down in a click. */
const PRESS_MS = 60;
const TIMEOUT_MS = 20_000;
const REPLY_CHUNKS = 30;
const CHUNK_GAP_MS = 50;

type LinkName = keyof typeof LINKS;
type SizeName = keyof typeof SIZES;
type Surface = "web" | "desktop";
type Style = "natural" | "classic";

export interface ChatMetric {
  count: number;
  failures: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}

interface OpenReading {
  readable: number | null;
  fresh: number | null;
  /** The work of the main thread from the mouse press until the chat is idle, with the work of the measurement. */
  mainThread: number;
  full: number | null;
}

interface ChatBenchDriver {
  ready: Promise<void>;
  agents: { name: string; mark: string }[];
  traffic: { requests: number; receivedBytes: number };
  received: Record<string, number>;
  fullPages: Record<string, number>;
  idle(): Promise<void>;
  wasServed(index: number): boolean;
  append(index: number): string;
  reply(index: number, chunks: number, gapMs: number): Promise<string[]>;
}
interface ReadableText {
  /** Resolves with the time of the first finished frame in which each text is readable, or null. */
  watch(texts: Record<string, string>, timeoutMs: number): Promise<Record<string, number | null>>;
  clickedAt: number;
  /** The label of the button that got the last click. */
  clicked: string;
}
declare global {
  var pokebotsChatBench: ChatBenchDriver;
  var pokebotsReadable: ReadableText;
}

/** Runs in the page before its code. It reads only what the page shows. */
function installReadableText(): void {
  const opacity = (element: Element | null): number => {
    let total = 1;
    for (let node = element; node; node = node.parentElement) total *= Number(getComputedStyle(node).opacity);
    return total;
  };
  /** True when the text is in the chat, inside its visible part, on top and not transparent. */
  const readable = (text: string): boolean => {
    for (const chat of document.querySelectorAll(".conversation-scroll")) {
      if (!chat.textContent?.includes(text)) continue;
      const area = chat.getBoundingClientRect();
      const walker = document.createTreeWalker(chat, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.nodeValue ?? "";
        const parent = node.parentElement;
        for (let at = value.indexOf(text); at >= 0; at = value.indexOf(text, at + 1)) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + text.length);
          const box = range.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const y = box.top + box.height / 2;
          if (box.width === 0 || y < Math.max(0, area.top) || y > Math.min(innerHeight, area.bottom)) continue;
          if (!parent?.checkVisibility({ visibilityProperty: true }) || opacity(parent) < 0.5) continue;
          const top = document.elementFromPoint(x, y);
          if (top && chat.contains(top)) return true;
        }
      }
    }
    return false;
  };
  const watch: ReadableText["watch"] = (texts, timeoutMs) =>
    new Promise((done) => {
      const waiting = new Map(Object.entries(texts));
      const result: Record<string, number | null> = {};
      for (const name of waiting.keys()) result[name] = null;
      const deadline = performance.now() + timeoutMs;
      const frame = () => {
        const shown = [...waiting].filter(([, text]) => readable(text)).map(([name]) => name);
        for (const name of shown) waiting.delete(name);
        // This task runs after the browser finished the frame that holds the text.
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const now = performance.now();
          for (const name of shown) result[name] = now;
          if (waiting.size === 0 || now > deadline) done(result);
          else requestAnimationFrame(frame);
        };
        channel.port2.postMessage(null);
      };
      requestAnimationFrame(frame);
    });
  globalThis.pokebotsReadable = { watch, clickedAt: 0, clicked: "" };
  addEventListener(
    "click",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      globalThis.pokebotsReadable.clickedAt = event.timeStamp;
      globalThis.pokebotsReadable.clicked = button?.getAttribute("aria-label") ?? "";
    },
    { capture: true },
  );
}

const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

async function servePage(folder: string): Promise<{ url: string; server: Server }> {
  const base = join(folder, "page");
  const index = join(base, folder.slice(ROOT.length + 1), "source/index.html");
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const file = path === "/" ? index : join(base, normalize(path));
    readFile(file).then(
      (body) =>
        response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body),
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return { url: `http://127.0.0.1:${address.port}`, server };
}

function metric(values: readonly (number | null)[]): ChatMetric {
  const times = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  // The nearest-rank percentile: a time that was measured, not one between two.
  const at = (share: number) => {
    const value = times[Math.max(0, Math.ceil(times.length * share) - 1)];
    return value === undefined ? null : Math.round(value * 10) / 10;
  };
  return { count: times.length, failures: values.length - times.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

/** The `chat` part of a saved report. */
export function parseChatMetrics(value: unknown): Record<string, ChatMetric> {
  const metrics: Record<string, ChatMetric> = {};
  if (!isDynamicRecord(value)) return metrics;
  const time = (input: unknown) => (isNumber(input) ? input : null);
  for (const [name, item] of Object.entries(value))
    if (isDynamicRecord(item) && isNumber(item.count) && isNumber(item.failures))
      metrics[name] = {
        count: item.count,
        failures: item.failures,
        p50: time(item.p50),
        p95: time(item.p95),
        max: time(item.max),
      };
  return metrics;
}

async function openPage(
  browser: Browser,
  url: string,
  options: { surface: Surface; style: Style; link: LinkName; size: SizeName; olderHost?: boolean },
): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  const page = await context.newPage();
  await page.addInitScript(installReadableText);
  const query = new URLSearchParams({
    surface: options.surface,
    style: options.style,
    agents: String(AGENTS),
    messageCharacters: String(SIZES[options.size].characters),
    content: SIZES[options.size].content,
    roundTripMs: String(LINKS[options.link].roundTripMs),
    bitsPerSecond: String(LINKS[options.link].bitsPerSecond),
    previews: options.olderHost ? "no" : "yes",
  });
  await page.goto(`${url}/?${query}`);
  await page.waitForFunction(() => globalThis.pokebotsChatBench !== undefined, undefined, { timeout: 120_000 });
  await page.evaluate(() => globalThis.pokebotsChatBench.ready);
  return page;
}

/** The place of a chat in the list, once the list stopped to move. An open can move the row to another place. */
async function settledRow(page: Page, name: string): Promise<{ x: number; y: number }> {
  // A recent chat also has a row in the group above. That group changes its order, and this one does not.
  const row = page.locator(`button[aria-label^="${name}"]`).last();
  let last = "";
  let same = 0;
  while (true) {
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox();
    assert.ok(box, `${name} is not in the chat list.`);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const now = JSON.stringify(point);
    same = now === last ? same + 1 : 0;
    if (same === 3) return point;
    last = now;
    await page.waitForTimeout(50);
  }
}

/** The time that the main thread worked since the page opened. */
async function mainThreadTime(session: CDPSession): Promise<number> {
  const { metrics } = await session.send("Performance.getMetrics");
  return (metrics.find((item) => item.name === "TaskDuration")?.value ?? 0) * 1_000;
}

/** Clicks a chat in the list as a person does and measures what shows. */
async function openChat(page: Page, session: CDPSession, index: number): Promise<OpenReading> {
  const agent = await page.evaluate((at) => globalThis.pokebotsChatBench.agents[at], index);
  assert.ok(agent);
  const point = await settledRow(page, agent.name);
  const fresh = await page.evaluate((at) => globalThis.pokebotsChatBench.append(at), index);
  await page.mouse.move(point.x, point.y);
  const shown = page.evaluate(([texts, timeoutMs]) => globalThis.pokebotsReadable.watch(texts, timeoutMs), [
    { readable: agent.mark, fresh: `${fresh}.` },
    TIMEOUT_MS,
  ] as const);
  const before = await mainThreadTime(session);
  await page.mouse.down();
  await page.waitForTimeout(PRESS_MS);
  await page.mouse.up();
  const times = await shown;
  const { clickedAt, clicked } = await page.evaluate(() => {
    const { clickedAt, clicked } = globalThis.pokebotsReadable;
    return { clickedAt, clicked };
  });
  assert.ok(clicked.startsWith(agent.name), `The click for ${agent.name} hit "${clicked}".`);
  await page.evaluate(() => globalThis.pokebotsChatBench.idle());
  const mainThread = (await mainThreadTime(session)) - before;
  const full = await page.evaluate((at) => globalThis.pokebotsChatBench.fullPages[at], index);
  const since = (time: number | null | undefined) => (time === null || time === undefined ? null : time - clickedAt);
  return { readable: since(times.readable), fresh: since(times.fresh), full: since(full), mainThread };
}

async function measureOpens(
  browser: Browser,
  url: string,
  options: {
    surface: Surface;
    link: LinkName;
    size: SizeName;
    temperature: "warm" | "cold";
    olderHost: boolean;
    samples: number;
  },
  screenshot: string,
): Promise<OpenReading[]> {
  const readings: OpenReading[] = [];
  while (readings.length < options.samples) {
    const page = await openPage(browser, url, { ...options, style: "natural" });
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
    try {
      const before = readings.length;
      if (options.temperature === "cold") {
        for (let index = 1; index < AGENTS && readings.length < options.samples; index += 1) {
          // The client reads some chats ahead. The next read is then not the first one of the chat.
          if (await page.evaluate((at) => globalThis.pokebotsChatBench.wasServed(at), index)) continue;
          readings.push(await openChat(page, session, index));
        }
      } else {
        const chats = [0, 1, 2, 3, 4];
        for (const index of chats) await openChat(page, session, index);
        while (readings.length < options.samples) {
          const index = chats[readings.length % chats.length] ?? 0;
          assert.ok(await page.evaluate((at) => globalThis.pokebotsChatBench.wasServed(at), index));
          readings.push(await openChat(page, session, index));
        }
      }
      assert.ok(readings.length > before, "No chat was cold: the client read every chat ahead.");
      await page.screenshot({ path: screenshot });
    } finally {
      await page.context().close();
    }
  }
  return readings;
}

async function measureReplies(
  browser: Browser,
  url: string,
  options: { surface: Surface; link: LinkName; style: Style; samples: number },
): Promise<{ parts: (number | null)[]; first: (number | null)[] }> {
  const parts: (number | null)[] = [];
  const first: (number | null)[] = [];
  const page = await openPage(browser, url, { ...options, size: "typical" });
  try {
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
    await openChat(page, session, 1);
    while (parts.length < options.samples) {
      const reply = first.length;
      const reading = await page.evaluate(
        async ([number, chunks, gapMs, timeoutMs]) => {
          const mark = (chunk: number) => `R${String(number).padStart(3, "0")}-${String(chunk).padStart(3, "0")}`;
          const marks = Object.fromEntries(Array.from({ length: chunks }, (_, chunk) => [mark(chunk), mark(chunk)]));
          const shown = globalThis.pokebotsReadable.watch(marks, chunks * gapMs + timeoutMs);
          await globalThis.pokebotsChatBench.reply(1, chunks, gapMs);
          const times = await shown;
          return Object.keys(marks).map((name) => {
            const received = globalThis.pokebotsChatBench.received[name];
            const time = times[name];
            return received === undefined || time === null || time === undefined ? null : time - received;
          });
        },
        [reply, REPLY_CHUNKS, CHUNK_GAP_MS, TIMEOUT_MS] as const,
      );
      parts.push(...reading);
      first.push(reading[0] ?? null);
      await page.evaluate(() => globalThis.pokebotsChatBench.idle());
    }
  } finally {
    await page.context().close();
  }
  return { parts, first };
}

/**
 * Builds the page. Call it before the browser starts: the build takes about 1.3 GB, and its process gives
 * that back when it ends.
 */
export function buildChatPage(out: string): void {
  execFileSync(process.execPath, [join(ROOT, "scripts/web-client-perf-chat-page.ts"), out], { stdio: "inherit" });
}

/** Measures every case and gives one metric for each. `samples` is the number of opens and of text parts. */
export async function measureChat(
  browser: Browser,
  options: { out: string; samples: number; surfaces: readonly Surface[]; cases: readonly string[]; logger: Logger },
): Promise<Record<string, ChatMetric>> {
  const { out, samples, logger } = options;
  const { url, server } = await servePage(out);
  const metrics: Record<string, ChatMetric> = {};
  const wanted = (name: string) => options.cases.length === 0 || options.cases.some((part) => name.includes(part));
  const add = (name: string, values: readonly (number | null)[]) => {
    metrics[name] = metric(values);
    logger.info(`${name}: ${JSON.stringify(metrics[name])}`);
  };
  try {
    for (const surface of options.surfaces) {
      for (const [link, size] of [
        ["local", "typical"],
        ["local", "markdown"],
        ["slow", "typical"],
        ["slow", "large"],
        ["slow", "markdown"],
      ] as const) {
        for (const [temperature, olderHost] of [
          ["warm", false],
          ["cold", false],
          // A host that gives no preview: the cost of the preview for the full page is the difference.
          ["cold", true],
        ] as const) {
          const name = `${surface}.${link}.${size}.${temperature}${olderHost ? ".olderHost" : ""}`;
          if (!wanted(name)) continue;
          const readings = await measureOpens(
            browser,
            url,
            { surface, link, size, temperature, olderHost, samples },
            join(out, `${name}.png`),
          );
          add(
            `chat.${name}.clickToReadable`,
            readings.map((reading) => reading.readable),
          );
          add(
            `chat.${name}.clickToFresh`,
            readings.map((reading) => reading.fresh),
          );
          add(
            `chat.${name}.mainThread`,
            readings.map((reading) => reading.mainThread),
          );
          if (temperature === "cold")
            add(
              `chat.${name}.clickToFull`,
              readings.map((reading) => reading.full),
            );
        }
      }
      for (const style of ["natural", "classic"] as const) {
        for (const link of ["local", "slow"] as const) {
          if (!wanted(`${surface}.${link}.${style}.reply`)) continue;
          const { parts, first } = await measureReplies(browser, url, { surface, link, style, samples });
          add(`chat.${surface}.${link}.${style}.receivedToPainted`, parts);
          add(`chat.${surface}.${link}.${style}.firstReceivedToPainted`, first);
        }
      }
    }
  } finally {
    server.close();
  }
  return metrics;
}
