// Checks that the caret stays in view while a draft grows past the height of the message box.
//
// It builds the real desktop app and the real web client on the preview data (`composer-caret-fixture.tsx`)
// and types in headless Chrome: a long text, new lines, new lines after a tagged agent, and edits in the
// middle of a long draft. It also hides the chat pane in the frame where the box opens, as a server that
// connects again does, and types on. After each edit it measures the caret on a copy of the draft that has
// no scroll, so the measurement does not use the code that it checks.
//
// Run: `bun scripts/composer-caret-e2e.ts [--only=desktop|web|phone] [--built]`. It starts no app and touches
// no profile. `--built` uses the pages of the last run.
// Writes .openbot-build/composer-caret-e2e/report.json and screenshots.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { type Browser, chromium, type Page } from "playwright-core";
import { build } from "vite";
import { lazyLanguageCatalogs } from "../packages/i18n/src/vite-plugin";
import { argument } from "./channel-e2e-support";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

const OUT = resolve(import.meta.dirname, "../.openbot-build/composer-caret-e2e");
const SITE = resolve(OUT, "site");
/** Intercepted, so nothing listens there. The app needs a secure origin, and localhost is one. */
const ORIGIN = "http://localhost:8931";
const SENTENCE = "The quick brown fox jumps over the lazy dog. ";
/** The caret box and the line box differ by a rounding of the font metrics. */
const TOLERANCE_PX = 3;

const SURFACES = {
  desktop: { width: 1_200, query: "" },
  web: { width: 1_200, query: "?surface=web" },
  phone: { width: 390, query: "?surface=web" },
};
type Surface = keyof typeof SURFACES;

interface Reading {
  step: string;
  /** How far the caret line is outside the part of the draft that shows. */
  hiddenPx: number;
  composerPx: number;
  scrollTop: number;
}

interface CaseReport {
  surface: Surface;
  name: string;
  passed: boolean;
  readings: Reading[];
  error?: string;
}

/** The caret line of the draft, after the frames in which the editor scrolls to it. */
function readCaret(page: Page, step: string): Promise<Reading> {
  return page.evaluate(async (name) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    await frame();
    const editor = document.activeElement;
    if (!(editor instanceof HTMLElement) || !editor.matches(".composer-editor-surface"))
      throw new Error(`${name}: the message box has no focus.`);
    const composer = editor.closest<HTMLElement>(".composer");
    const label = editor.closest<HTMLElement>(".composer-input-label");
    if (!composer || !label) throw new Error("The editor is not in a message box.");
    await Promise.all(composer.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    await frame();
    await frame();
    const selection = document.getSelection();
    if (!selection?.focusNode || !editor.contains(selection.focusNode)) throw new Error(`${name}: no caret.`);

    const path: number[] = [];
    for (let node: Node = selection.focusNode; node !== editor && node.parentNode; node = node.parentNode)
      path.unshift(Array.from<Node>(node.parentNode.childNodes).indexOf(node));
    const copy = editor.cloneNode(true);
    if (!(copy instanceof HTMLElement)) throw new Error("The draft has no copy.");
    copy.style.cssText = "position:absolute;inset:0 0 auto;max-height:none;visibility:hidden";
    editor.parentElement?.append(copy);
    let focus: Node = copy;
    for (const index of path) focus = focus.childNodes[index] ?? focus;
    const marker = document.createElement("span");
    marker.textContent = "\u200b";
    const range = document.createRange();
    range.setStart(focus, selection.focusOffset);
    range.insertNode(marker);
    const line = marker.getBoundingClientRect();
    const caretTop =
      editor.getBoundingClientRect().top - editor.scrollTop + line.top - copy.getBoundingClientRect().top;
    copy.remove();

    const boxes = [composer, label, editor].map((element) => element.getBoundingClientRect());
    const top = Math.max(...boxes.map((box) => box.top));
    const bottom = Math.min(window.innerHeight, ...boxes.map((box) => box.bottom));
    return {
      step: name,
      hiddenPx: Math.round(Math.max(0, top - caretTop, caretTop + line.height - bottom)),
      composerPx: Math.round(composer.getBoundingClientRect().height),
      scrollTop: Math.round(editor.scrollTop),
    };
  }, step);
}

type Read = (step: string) => Promise<void>;
const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

async function pressTimes(page: Page, key: string, count: number, read?: Read): Promise<void> {
  for (let index = 1; index <= count; index += 1) {
    await page.keyboard.press(key);
    await read?.(`${key} ${index}`);
  }
}

const CASES: Record<string, (page: Page, read: Read) => Promise<void>> = {
  "effort keys and selection": async (page) => {
    const composer = page.locator(".conversation-panel .composer").first();
    const checkEffort = async (effort: string) => {
      await composer.getByRole("button", { name: new RegExp(`Agent model: .* · ${effort}$`) }).waitFor();
    };
    await checkEffort("Medium");
    for (const [key, effort] of [
      ["ArrowUp", "High"],
      ["ArrowUp", "High"],
      ["ArrowDown", "Medium"],
      ["ArrowDown", "Low"],
      ["ArrowDown", "Low"],
      ["ArrowUp", "Medium"],
    ] as const) {
      await page.keyboard.press(`Shift+${key}`);
      await checkEffort(effort);
    }
    await page.keyboard.insertText("select me");
    await page.keyboard.press("Shift+ArrowUp");
    assert.equal(await page.evaluate(() => document.getSelection()?.toString()), "select me");
    await checkEffort("Medium");
  },
  "long text": async (page, read) => {
    for (let index = 1; index <= 12; index += 1) {
      await page.keyboard.insertText(SENTENCE.repeat(2));
      await read(`text ${index}`);
    }
    await page.keyboard.type("typed");
    await read("typed");
  },
  "new lines at the end": async (page, read) => {
    await page.keyboard.type("first");
    await pressTimes(page, "Shift+Enter", 9, read);
  },
  "new lines after a tagged agent": async (page, read) => {
    await page.keyboard.type("@Res");
    await page
      .getByRole("option", { name: /Research/u })
      .first()
      .waitFor();
    await page.keyboard.press("Enter");
    await page.locator(".composer-editor-surface [data-mention-id]").first().waitFor();
    await pressTimes(page, "Shift+Enter", 9, read);
    await page.keyboard.type("end");
    await read("typed");
    const shown = await page.evaluate(() => (document.activeElement?.textContent ?? "").split("\n").length - 1);
    const breaks = await page.evaluate(() => document.activeElement?.querySelectorAll("br").length ?? 0);
    assert.equal(shown + breaks, 9, "Nine presses make nine new lines.");
  },
  "new lines in the middle": async (page, read) => {
    await page.keyboard.insertText(lines(16));
    await pressTimes(page, "ArrowUp", 8);
    await read("in the middle");
    await pressTimes(page, "Shift+Enter", 9, read);
    await page.keyboard.type("typed");
    await read("typed");
  },
  "text in the middle": async (page, read) => {
    await page.keyboard.insertText(SENTENCE.repeat(24));
    await page.keyboard.press("ControlOrMeta+Home");
    await pressTimes(page, "ArrowDown", 2);
    for (let index = 1; index <= 12; index += 1) {
      await page.keyboard.insertText(SENTENCE);
      await read(`text ${index}`);
    }
  },
  "pane hides while the box opens": async (page, read) => {
    await page.evaluate(async (text) => {
      const pane = document.querySelector<HTMLElement>(".server-connection-content");
      const editor = document.activeElement;
      const composer = editor?.closest<HTMLElement>(".composer");
      if (!pane || !composer || !(editor instanceof HTMLElement)) throw new Error("The chat pane is missing.");
      // The resize starts in the frame of the first wrap. An observer runs before the next frame does.
      const opened = new Promise<void>((done) => {
        const observer = new MutationObserver(() => {
          if (composer.dataset.resizing === undefined) return;
          observer.disconnect();
          pane.hidden = true;
          done();
        });
        observer.observe(composer, { attributes: true });
      });
      document.execCommand("insertText", false, text);
      await opened;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      pane.hidden = false;
      editor.focus();
    }, SENTENCE.repeat(4));
    await read("shown again");
    await page.keyboard.insertText(SENTENCE.repeat(6));
    await read("typed on");
  },
};

async function openPage(browser: Browser, surface: Surface): Promise<Page> {
  const { width, query } = SURFACES[surface];
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => process.stderr.write(`${surface} page error: ${error.message}\n`));
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = resolve(SITE, `.${new URL(route.request().url()).pathname}`);
    return path.startsWith(SITE) && existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  await page.goto(`${ORIGIN}/composer-caret-fixture.html${query}`);
  await openChat(page, surface);
  return page;
}

async function openChat(page: Page, surface: Surface): Promise<void> {
  // A phone opens on the chat list.
  if (surface === "phone") await page.locator(".sidebar-chat-list").getByText("Chief", { exact: true }).first().click();
  await page.locator(".conversation-panel .composer-editor-surface[contenteditable='true']").first().waitFor();
}

async function runSurface(browser: Browser, surface: Surface): Promise<CaseReport[]> {
  const page = await openPage(browser, surface);
  const editor = page.locator(".conversation-panel .composer-editor-surface").first();
  const reports: CaseReport[] = [];
  for (const [name, run] of Object.entries(CASES)) {
    const report: CaseReport = { surface, name, passed: false, readings: [] };
    reports.push(report);
    let worst = -1;
    try {
      await editor.evaluate((element) => element.focus());
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await page.locator(".conversation-panel .composer[data-compact]:not([data-resizing])").first().waitFor();
      await run(page, async (step) => {
        const reading = await readCaret(page, step);
        report.readings.push(reading);
        if (reading.hiddenPx <= Math.max(worst, TOLERANCE_PX)) return;
        worst = reading.hiddenPx;
        await page.screenshot({ path: resolve(OUT, `${surface}-${name.replaceAll(" ", "-")}-hidden.png`) });
      });
      const hidden = report.readings.filter((reading) => reading.hiddenPx > TOLERANCE_PX);
      assert.deepEqual(hidden, [], "The caret left the part of the draft that shows.");
      report.passed = true;
    } catch (error) {
      report.error = error instanceof Error ? error.message.slice(0, 600) : "Unknown error";
      // A stuck message box would fail each later case too.
      await page.reload();
      await openChat(page, surface);
    }
    await page.screenshot({ path: resolve(OUT, `${surface}-${name.replaceAll(" ", "-")}.png`) });
    printCase(report);
  }
  await page.close();
  return reports;
}

function printCase(item: CaseReport): void {
  const worst = Math.max(0, ...item.readings.map((reading) => reading.hiddenPx));
  const result = `${item.passed ? "pass" : "FAIL"}  ${item.surface}: ${item.name}`;
  process.stdout.write(`${result} (${item.readings.length} readings, worst ${worst}px)\n`);
  if (item.error && !item.error.startsWith("The caret left")) process.stdout.write(`      ${item.error}\n`);
}

mkdirSync(OUT, { recursive: true });
if (!process.argv.includes("--built"))
  await build({
    configFile: false,
    root: import.meta.dirname,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      solid({ performanceTracks: false }),
      tailwindcss({ optimize: false }),
      tailwindPropertyFallbackRemoval(),
      lazyLanguageCatalogs(),
    ],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    build: {
      outDir: SITE,
      emptyOutDir: true,
      minify: false,
      reportCompressedSize: false,
      rollupOptions: { input: resolve(import.meta.dirname, "composer-caret-fixture.html") },
    },
  });
const only = argument("only");
const surfaces = (["desktop", "web", "phone"] as const).filter((surface) => !only || surface === only);
assert.ok(surfaces.length > 0, "--only is desktop, web or phone.");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const cases = (await Promise.all(surfaces.map((surface) => runSurface(browser, surface)))).flat();
  const passed = cases.every((item) => item.passed);
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify({ passed, cases }, null, 2)}\n`);
  assert.ok(passed, "The caret must stay in view.");
} finally {
  await browser.close();
}
