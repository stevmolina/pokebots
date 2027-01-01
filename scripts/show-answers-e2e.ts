// Checks that the text of an answer is readable as it arrives, in the Natural and the Classic style, and
// measures the time from a received text event to the first painted frame that shows its words.
//
// It drives the web client in the `Web/Workspace/LongConversation` story, whose mock host writes a reply
// step by step (`src/renderer/src/preview/bench-web-runtime.ts`). Pass a running or a built Storybook:
// `bun scripts/show-answers-e2e.ts --storybook=<url> [--browser-executable=<path>] [--label=after]`,
// or `--static-root=<dir>` in place of `--storybook` for the folder of a built Storybook. CI does this.
// With `--label=before`, the script reports the failed checks and does not fail, to measure an older version.
// Writes .openbot-build/show-answers-e2e/<label>.json and screenshots.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium, type Page } from "playwright-core";

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const staticRoot = option("static-root");
const server = staticRoot ? serveStatic(resolve(staticRoot)) : undefined;
const storybook = option("storybook")?.replace(/\/$/, "") ?? server?.url.origin;
assert.ok(storybook, "Pass --storybook=<url> or --static-root=<dir>.");
const label = option("label") ?? "after";
assert.match(label, /^[a-z0-9-]+$/, "The label is lower case letters, digits and hyphens.");
const executablePath = option("browser-executable");
const OUT = resolve(import.meta.dirname, "../.openbot-build/show-answers-e2e");
const STYLES = ["natural", "classic"] as const;
type Style = (typeof STYLES)[number];
/** The text events of one latency run, and the time between two events. */
const SAMPLES = 120;
const GAP_MS = 60;
const MARKDOWN_EVENTS = 100;
/** The words that arrive, one event each 100 ms as from a host, after the long answer. */
const WORD_EVENTS = 100;

function serveStatic(root: string) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = resolve(root, `.${new URL(request.url).pathname}`);
      const file = path.startsWith(root + sep) ? Bun.file(path) : undefined;
      // The story also asks for paths of the account service, which a folder does not have. A missing file
      // in a response makes Bun end the script with an error code.
      return file && (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
    },
  });
}

interface Bench {
  calls: Record<string, number>;
  agentNames: { open: string };
  resetCalls(): void;
  idle(): Promise<void>;
  setStyle(style: Style): void;
  holdOlder(): void;
  releaseOlder(): void;
  holdLatest(): void;
  releaseLatest(): void;
  readAgain(): void;
  startReply(itemType?: string, routine?: boolean): Promise<string>;
  startUnread(itemType: string): string;
  write(delta: string): void;
  endReply(status: "completed" | "interrupted", itemType?: string): Promise<void>;
}

declare global {
  // The driver that `src/renderer/src/preview/bench-web-runtime.ts` installs in the story as
  // `openbotWebBench`. Other scripts declare that name with the part that they use.
  var showAnswersBench: Bench;
}

interface Latency {
  samples: number;
  shownBeforeCompletion: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

interface Cost {
  characters: number;
  events: number;
  scriptMs: number;
  styleMs: number;
  layoutMs: number;
  taskMs: number;
  longestFrameMs: number;
  framesOver50Ms: number;
  /** The main-thread time for each event of plain words at the end of the long answer. */
  wordTaskMs: number;
  wordStyleMs: number;
}

interface Check {
  name: string;
  passed: boolean;
  detail?: string;
}

const checks: Check[] = [];
const latency: Partial<Record<Style, Latency>> = {};
const cost: Partial<Record<Style, Cost>> = {};
const check = (name: string, passed: boolean, detail?: string) =>
  checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });

/** A step that stops is a failed check, so an older version still gives the results of the other steps. */
async function step(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    check(`${name} runs to its end`, false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
}

const frames = (page: Page, count = 2) =>
  page.evaluate(async (total) => {
    for (let index = 0; index < total; index += 1) await new Promise((done) => requestAnimationFrame(done));
  }, count);

const row = (id: string) => `[data-chat-search-message="${id}"]`;

/** The text that the chat draws for a message, with one space for each white space. */
const drawnText = (page: Page, id: string) =>
  page.evaluate((selector) => {
    const body = document.querySelector(`${selector} .message-content-blocks`);
    return (body?.textContent ?? "").replace(/\s+/gu, " ").trim();
  }, row(id));

const start = (page: Page, itemType?: string, routine = false) =>
  page.evaluate(([type, run]) => globalThis.showAnswersBench.startReply(type ?? undefined, run), [
    itemType ?? null,
    routine,
  ] as const);
const write = async (page: Page, delta: string) => {
  await page.evaluate((text) => globalThis.showAnswersBench.write(text), delta);
  // The text applies in the next frame and is drawn in it. The second frame starts after that paint.
  await frames(page);
};
const end = async (page: Page, status: "completed" | "interrupted" = "completed") => {
  await page.evaluate((outcome) => globalThis.showAnswersBench.endReply(outcome), status);
  await frames(page);
};

async function open(width: number, height: number, style: Style): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height } });
  // A page error explains a story that does not start.
  page.on("pageerror", (error) => process.stderr.write(`Page error: ${error.message}\n`));
  await page.goto(`${storybook}/iframe.html?id=web-workspace--long-conversation&viewMode=story`, { timeout: 120_000 });
  await page.waitForFunction("globalThis.pokebotsWebBench !== undefined", undefined, { timeout: 120_000 });
  await page.evaluate("void (globalThis.showAnswersBench = globalThis.pokebotsWebBench)");
  await page.evaluate("globalThis.showAnswersBench.ready");
  if (width < 720) {
    const name = await page.evaluate(() => globalThis.showAnswersBench.agentNames.open);
    await page.locator(".sidebar-chat-list").getByText(name, { exact: true }).first().click();
  }
  await page.getByText("Question 158:").first().waitFor({ timeout: 60_000 });
  await page.evaluate("globalThis.showAnswersBench.idle()");
  await page.evaluate((value) => globalThis.showAnswersBench.setStyle(value), style);
  // The chat goes to the bottom at once while it opens. The checks start after that.
  await page.waitForTimeout(1_000);
  return page;
}

/**
 * Sends words at a steady pace and records, for each, the end of the first frame that shows it inside the
 * chat's view with at least half of its opacity. The reply completes one second after the last word.
 */
async function measureLatency(page: Page): Promise<Latency> {
  const id = await start(page, "final_answer");
  const times = await page.evaluate(
    async ({ selector, samples, gap }) => {
      const sent: number[] = [];
      const shown: number[] = [];
      let completedAt = Number.POSITIVE_INFINITY;
      const word = (index: number) => `word${String(index).padStart(3, "0")}`;
      const opacity = (element: Element | null) => {
        let value = 1;
        for (let node = element; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
        return value;
      };
      const readable = (text: string) => {
        const body = document.querySelector(`${selector} .message-content-blocks`);
        const view = body?.closest(".conversation-scroll")?.getBoundingClientRect();
        if (!body || !view) return false;
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent?.indexOf(text) ?? -1;
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + text.length);
          const box = range.getBoundingClientRect();
          return box.bottom <= view.bottom + 1 && box.top >= view.top - 1 && opacity(node.parentElement) >= 0.5;
        }
        return false;
      };
      const done = new Promise<void>((resolveDone) => {
        const frame = () => {
          // The callbacks of the client can run after this one in a frame, so read after the paint.
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            const now = performance.now();
            while (shown.length < sent.length && readable(word(shown.length))) shown.push(now);
            if (shown.length === samples || now > completedAt + 5_000) resolveDone();
            else requestAnimationFrame(frame);
          };
          channel.port2.postMessage(null);
        };
        requestAnimationFrame(frame);
      });
      for (let index = 0; index < samples; index += 1) {
        sent.push(performance.now());
        globalThis.showAnswersBench.write(`${word(index)} `);
        await new Promise((next) => setTimeout(next, gap));
      }
      await new Promise((next) => setTimeout(next, 1_000));
      completedAt = performance.now();
      await globalThis.showAnswersBench.endReply("completed");
      await done;
      return {
        delays: shown.map((at, index) => at - (sent[index] ?? at)),
        early: shown.filter((at) => at < completedAt).length,
      };
    },
    { selector: row(id), samples: SAMPLES, gap: GAP_MS },
  );
  const sorted = [...times.delays].sort((a, b) => a - b);
  const at = (share: number) => Math.round((sorted[Math.ceil(sorted.length * share) - 1] ?? Number.NaN) * 10) / 10;
  return { samples: sorted.length, shownBeforeCompletion: times.early, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: at(1) };
}

/** A long Markdown answer, one text event in each frame, with the main-thread time that it needs. */
async function measureCost(page: Page, style: Style): Promise<Cost> {
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const read = async () =>
    new Map((await session.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value * 1_000]));
  const id = await start(page, "final_answer");
  const before = await read();
  const { characters, gaps } = await page.evaluate(async (events) => {
    const parts = [
      "## Part\n\nThe build is **ready** and the [notes](https://example.com/notes) name each `change`.\n\n",
      "- The first item has *some* text.\n- The second item has more text.\n\n",
      "```ts\nexport const value = { id: 1, ready: true };\nconsole.log(value);\n```\n\n",
      "| Name | State |\n| --- | --- |\n| Build | Ready |\n| Tests | Ready |\n\n",
      "A last sentence of this part ends here, and the next part starts after it.\n\n",
    ];
    let characters = 0;
    const gaps: number[] = [];
    let last = performance.now();
    for (let index = 0; index < events; index += 1) {
      const text = parts[index % parts.length] ?? "";
      characters += text.length;
      globalThis.showAnswersBench.write(text);
      await new Promise((done) => requestAnimationFrame(done));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }
    return { characters, gaps };
  }, MARKDOWN_EVENTS);
  const after = await read();
  const spent = (name: string) => Math.round((after.get(name) ?? 0) - (before.get(name) ?? 0));
  // An older version still draws the text that it holds back, so wait until the chat is quiet.
  await page.waitForTimeout(8_000);
  const wordsBefore = await read();
  await page.evaluate(async (events) => {
    for (let index = 0; index < events; index += 1) {
      globalThis.showAnswersBench.write("some more words ");
      await new Promise((done) => setTimeout(done, 100));
    }
  }, WORD_EVENTS);
  const wordsAfter = await read();
  const perWord = (name: string) =>
    Math.round((((wordsAfter.get(name) ?? 0) - (wordsBefore.get(name) ?? 0)) / WORD_EVENTS) * 10) / 10;
  await end(page);
  const drawn = await drawnText(page, id);
  check(
    `${style}: the long answer has all its parts`,
    drawn.split("A last sentence of this part").length - 1 === MARKDOWN_EVENTS / 5,
  );
  await session.detach();
  return {
    characters,
    events: MARKDOWN_EVENTS,
    scriptMs: spent("ScriptDuration"),
    styleMs: spent("RecalcStyleDuration"),
    layoutMs: spent("LayoutDuration"),
    taskMs: spent("TaskDuration"),
    longestFrameMs: Math.round(Math.max(...gaps)),
    framesOver50Ms: gaps.filter((gap) => gap > 50).length,
    wordTaskMs: perWord("TaskDuration"),
    wordStyleMs: perWord("RecalcStyleDuration"),
  };
}

async function checkPausedAnswer(page: Page, style: Style, width: number): Promise<void> {
  const name = `${style} at ${width}px`;
  const id = await start(page, "final_answer");
  await write(page, "The release plan is ready. The owner is Ana,");
  const first = await drawnText(page, id);
  check(
    `${name}: the first text shows before the answer is complete`,
    first === "The release plan is ready. The owner is Ana,",
    first,
  );
  await page.screenshot({ path: resolve(OUT, `${label}-${style}-${width}-paused.png`) });
  await write(page, " and the date is Friday.");
  await end(page);
  const whole = await drawnText(page, id);
  check(
    `${name}: the final text is exact`,
    whole === "The release plan is ready. The owner is Ana, and the date is Friday.",
    whole,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(`${name}: the page does not scroll sideways`, overflow <= 0, `${overflow}px`);
}

/** Text that must not show while it streams. */
async function checkHeldText(page: Page, style: Style): Promise<void> {
  const held = async (name: string, itemType: string | undefined, text: string, routine = false) => {
    const id = await start(page, itemType, routine);
    await write(page, text);
    const visible = await page.evaluate(
      (part) => document.querySelector(".conversation-scroll")?.textContent?.includes(part) === true,
      text,
    );
    check(`${style}: ${name} does not show while it arrives`, !visible);
    return id;
  };
  const marker = await held("the start of a silent marker", "final_answer", "NO_RE");
  await write(page, "LEASE is the name of the flag.");
  const flag = await drawnText(page, marker);
  check(`${style}: text that is not the marker shows at once`, flag === "NO_RELEASE is the name of the flag.", flag);
  await end(page);
  await held("a message that no page described", undefined, "Undescribed streamed text.");
  await end(page);
  await held("the answer of a routine run", "final_answer", "Routine streamed text.", true);
  await end(page);
  // A note can show in the activity line of the Classic style, but not as a message.
  const note = await start(page, "commentary");
  await write(page, "I check the shared folder first.");
  check(`${style}: an unfinished note is not a message`, (await page.locator(row(note)).count()) === 0);
  await end(page);
  // Text of Claude, Pi and the ACP agents shows before the provider says whether it is a note.
  const open = await start(page, "agentMessage");
  await write(page, "I read the shared folder.");
  const early = await drawnText(page, open);
  check(`${style}: text with no kind yet shows at once`, early === "I read the shared folder.", early);
  await page.evaluate(() => globalThis.showAnswersBench.endReply("completed", "commentary"));
  await frames(page);
  const kept = await page.locator(row(open)).count();
  check(
    `${style}: a note ${style === "natural" ? "stays as a message" : "moves to the steps"}`,
    kept === (style === "natural" ? 1 : 0),
    `${kept} messages`,
  );
}

async function checkCodeBlock(page: Page, style: Style): Promise<void> {
  const id = await start(page, "final_answer");
  const lines = Array.from({ length: 300 }, (_, index) => `const value${index} = ${index};`);
  await write(page, `The file:\n\n\`\`\`ts\n${lines.slice(0, 40).join("\n")}\n`);
  const early = await drawnText(page, id);
  check(`${style}: an open code block shows its lines`, early.includes("const value39 = 39;"));
  await page.screenshot({ path: resolve(OUT, `${label}-${style}-code.png`) });
  for (let index = 40; index < lines.length; index += 20)
    await write(page, `${lines.slice(index, index + 20).join("\n")}\n`);
  await write(page, "```\n");
  await end(page);
  const code = await page
    .locator(`${row(id)} .message-code-line-source`)
    .evaluateAll((sources) => sources.map((source) => source.textContent).join("\n"));
  check(
    `${style}: the code block has the exact text`,
    code.trimEnd() === lines.join("\n"),
    `${code.length} characters`,
  );
}

async function checkInterrupted(page: Page, style: Style): Promise<void> {
  const id = await start(page, "final_answer");
  await write(page, "This answer stops in the mid");
  await end(page, "interrupted");
  const text = await drawnText(page, id);
  check(`${style}: an interrupted answer keeps its text`, text === "This answer stops in the mid", text);
}

async function checkReader(page: Page, style: Style): Promise<void> {
  const scroll = page.locator(".conversation-scroll").first();
  const place = () =>
    scroll.evaluate((element) => ({
      top: element.scrollTop,
      left: element.scrollHeight - element.scrollTop - element.clientHeight,
    }));
  const box = await scroll.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await start(page, "final_answer");
  let furthest = 0;
  for (let index = 0; index < 20; index += 1) {
    await write(page, `Line ${index} of the answer.\n\n`);
    furthest = Math.max(furthest, (await place()).left);
  }
  check(`${style}: a reader at the bottom stays there`, furthest <= 2, `${Math.round(furthest)}px from the bottom`);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(400);
  const before = await place();
  for (let index = 20; index < 60; index += 1) await write(page, `Line ${index} of the answer.\n\n`);
  const after = await place();
  check(
    `${style}: a reader who scrolled up does not move`,
    Math.abs(after.top - before.top) <= 1 && after.left > before.left,
    `${before.top} to ${after.top}`,
  );
  await end(page);
  await page.mouse.wheel(0, 100_000);
  await page.waitForTimeout(400);
}

/** A slow read of the latest page or of an older page must not hold the answer, or add text two times. */
async function checkReads(page: Page, style: Style): Promise<void> {
  const latest = await start(page, "final_answer");
  await write(page, "One two");
  await page.evaluate(() => {
    globalThis.showAnswersBench.holdLatest();
    globalThis.showAnswersBench.readAgain();
  });
  await frames(page);
  await write(page, " three four");
  const during = await drawnText(page, latest);
  check(`${style}: text shows during a slow read of the latest page`, during === "One two three four", during);
  await page.evaluate("globalThis.showAnswersBench.releaseLatest(); globalThis.showAnswersBench.idle()");
  await frames(page, 3);
  const merged = await drawnText(page, latest);
  check(`${style}: an older latest page keeps the newer text once`, merged === "One two three four", merged);
  await write(page, " five");
  await end(page);
  const last = await drawnText(page, latest);
  check(`${style}: the final text after a slow read is exact`, last === "One two three four five", last);

  for (const itemType of ["final_answer", "commentary"]) {
    await page.evaluate(() => {
      globalThis.showAnswersBench.holdLatest();
      globalThis.showAnswersBench.readAgain();
    });
    const unread = await page.evaluate((type) => globalThis.showAnswersBench.startUnread(type), itemType);
    await write(page, "Text before its page");
    const early = await drawnText(page, unread);
    if (itemType === "commentary")
      check(`${style}: a note that comes before its page does not show`, early === "", early);
    else check(`${style}: an answer shows before its page`, early === "Text before its page", early);
    await page.evaluate("globalThis.showAnswersBench.releaseLatest(); globalThis.showAnswersBench.idle()");
    await write(page, " and after.");
    await end(page);
    if (itemType === "commentary") continue;
    const whole = await drawnText(page, unread);
    check(`${style}: an answer from before its page is exact`, whole === "Text before its page and after.", whole);
  }

  const older = await start(page, "final_answer");
  await write(page, "Alpha");
  await page.evaluate("globalThis.showAnswersBench.resetCalls(); globalThis.showAnswersBench.holdOlder()");
  await page.locator(".conversation-scroll").first().hover();
  await page.mouse.wheel(0, -200_000);
  await page.waitForFunction("globalThis.showAnswersBench.calls.conversationOlder >= 1", undefined, {
    timeout: 15_000,
  });
  await write(page, " beta");
  // The chat does not draw the rows far from the view, so go back to the answer while the read waits.
  await page.mouse.wheel(0, 200_000);
  await page.locator(row(older)).waitFor({ timeout: 15_000 });
  const held = await drawnText(page, older);
  check(`${style}: text arrives during a slow read of an older page`, held === "Alpha beta", held);
  await page.evaluate("globalThis.showAnswersBench.releaseOlder(); globalThis.showAnswersBench.idle()");
  await write(page, " gamma");
  await end(page);
  await page.mouse.wheel(0, 200_000);
  await page.locator(row(older)).waitFor({ timeout: 15_000 });
  const settled = await drawnText(page, older);
  check(`${style}: the final text after an older page is exact`, settled === "Alpha beta gamma", settled);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(
  executablePath ? { executablePath } : process.env.CI ? {} : { channel: "chrome" },
);
let failure: string | undefined;
try {
  for (const style of STYLES) {
    let page = await open(1280, 800, style);
    latency[style] = await measureLatency(page);
    await checkPausedAnswer(page, style, 1280);
    await checkHeldText(page, style);
    await checkInterrupted(page, style);
    await step(`${style}: slow reads`, () => checkReads(page, style));
    await page.close();
    page = await open(1280, 800, style);
    await checkReader(page, style);
    await checkCodeBlock(page, style);
    await page.close();
    page = await open(1280, 800, style);
    cost[style] = await measureCost(page, style);
    await page.close();
    page = await open(390, 844, style);
    await checkPausedAnswer(page, style, 390);
    await page.close();
  }
} catch (error) {
  failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await browser.close();
  await server?.stop(true);
}
const passed = failure === undefined && checks.every((entry) => entry.passed);
const report = {
  label,
  createdAt: new Date().toISOString(),
  passed,
  latency,
  cost,
  checks,
  ...(failure === undefined ? {} : { error: failure }),
};
writeFileSync(resolve(OUT, `${label}.json`), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!passed && label !== "before") process.exitCode = 1;
