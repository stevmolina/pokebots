// Run with bun scripts/steer-wait-ui-e2e.ts [--record]. Checks the status "Waiting for the current step" and its
// "Send now" action in the real desktop app, the real browser client and a side thread, on a mock server:
// - a message that the agent reads at once shows nothing, and one that waits shows after 2 seconds;
// - "Send now" names the agent, the message and the turn, and can be used again after a refusal;
// - the line and the action stay inside the window at 960, 390 and 380 px;
// - a server without `agent-steer-waits-v1` is not asked, and shows nothing.
// Writes .openbot-build/steer-wait-ui-e2e/report.json, screenshots, and with --record a video.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type SendSteerNowInput, STEER_WAIT_SHOWN_AFTER_MS } from "@pokebots/contracts/ipc";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { build } from "vite";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

declare global {
  interface Window {
    /** The mock server of `steer-wait-ui-fixture.tsx`. */
    steer: {
      /** How many times the client asked which messages wait. */
      openWait: (open: boolean) => void;
      reads: number;
      sent: SendSteerNowInput[];
      begin: () => void;
      end: () => void;
      /** The next "Send now" fails. */
      refuse: () => void;
    };
    /** When each status line came on the screen, in epoch milliseconds. */
    steerLines: number[];
  }
}

const out = resolve(import.meta.dirname, "../.openbot-build/steer-wait-ui-e2e");
mkdirSync(out, { recursive: true });
const record = process.argv.includes("--record");
/** With --record each step stays on the screen long enough to read. */
const PAUSE_MS = record ? 1_200 : 0;

const result = await build({
  configFile: false,
  logLevel: "error",
  publicDir: false,
  plugins: [solid({ performanceTracks: false }), tailwindcss({ optimize: false }), tailwindPropertyFallbackRemoval()],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  build: {
    write: false,
    minify: false,
    target: "esnext",
    cssCodeSplit: false,
    rollupOptions: { input: resolve(import.meta.dirname, "steer-wait-ui-fixture.tsx") },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => ("output" in item ? item.output : []));
const files = new Map(outputs.map((item) => [item.fileName, item]));
const entry = outputs.find((item) => item.type === "chunk" && item.isEntry);
const css = outputs.find((item) => item.fileName.endsWith(".css"));
assert.ok(entry && css, "The fixture needs an entry point and stylesheet.");

const VIEWS = [
  { name: "desktop-960", view: "app", width: 960, height: 700 },
  { name: "side-thread-380", view: "thread", width: 380, height: 700 },
  { name: "web-960", view: "web", width: 960, height: 700 },
  { name: "web-390", view: "web", width: 390, height: 780 },
] as const;
interface ViewReport {
  /** From the start of the wait to the line on the screen. */
  shownAfterMs: number;
  box: { x: number; y: number; width: number; height: number };
  sent: SendSteerNowInput | undefined;
}
const report: { views: Record<string, ViewReport>; olderServerReads: number | null; passed: boolean } = {
  views: {},
  olderServerReads: null,
  passed: false,
};

async function serve(context: BrowserContext): Promise<void> {
  await context.route("https://fixture.local/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/${css?.fileName}"></head><body><script type="module" src="/${entry?.fileName}"></script></body></html>`,
      });
    const file = files.get(path);
    if (!file) return route.fulfill({ status: 404 });
    if (file.type === "chunk") return route.fulfill({ contentType: "text/javascript", body: file.code });
    return route.fulfill({
      ...(file.fileName.endsWith(".css") ? { contentType: "text/css" } : {}),
      body: typeof file.source === "string" ? file.source : Buffer.from(file.source),
    });
  });
}

async function open(context: BrowserContext, view: string): Promise<Page> {
  const page = await context.newPage();
  // A busy CI machine can need this long for the first paint.
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => process.stderr.write(`${error}\n`));
  await page.goto(`https://fixture.local/?view=${view}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const message = page.locator(".message-shell").getByText("Skip the slow browser tests, please.");
  await message.waitFor({ state: "attached" });
  // On a phone width, the browser client opens on the list of the chats.
  if (!(await message.isVisible())) await page.locator(".sidebar-work-open").first().click();
  await message.waitFor();
  await page.evaluate(() => {
    window.steerLines = [];
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (
            node instanceof Element &&
            (node.matches(".steer-wait-status") || node.querySelector(".steer-wait-status"))
          )
            window.steerLines.push(Date.now());
    }).observe(document.body, { childList: true, subtree: true });
  });
  return page;
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ??
    (process.env.CI ? chromium.executablePath() : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
});
try {
  for (const { name, view, width, height } of VIEWS) {
    const size = { width, height };
    const context = await browser.newContext({
      viewport: size,
      deviceScaleFactor: 2,
      ...(record ? { recordVideo: { dir: resolve(out, name), size } } : {}),
    });
    await serve(context);
    const page = await open(context, view);
    const line = page.locator(".steer-wait-status");
    const action = line.getByRole("button", { name: "Send now" });
    if (PAUSE_MS) await page.waitForTimeout(PAUSE_MS);

    // The first message is read at once. Only the second one waits.
    const beganAt = await page.evaluate(() => {
      window.steer.begin();
      window.steer.end();
      window.steer.begin();
      return Date.now();
    });
    await line.waitFor();
    const lines = await page.evaluate(() => window.steerLines);
    const shownAfterMs = (lines[0] ?? 0) - beganAt;
    assert.equal(lines.length, 1, `${name}: only the message that waits shows the line.`);
    // The wait starts a moment before `beganAt`.
    assert.ok(shownAfterMs >= STEER_WAIT_SHOWN_AFTER_MS - 100, `${name}: the line came after ${shownAfterMs} ms.`);
    assert.equal(await line.getByRole("status").innerText(), "Waiting for the current step");
    const box = await line.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, `${name}: the line stays inside the window.`);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      `${name}: the page does not scroll sideways.`,
    );
    await page.screenshot({ path: resolve(out, `${name}.png`) });
    if (PAUSE_MS) await page.waitForTimeout(PAUSE_MS);

    // The video shows the usual way only.
    const refusals = record ? 0 : 1;
    if (refusals > 0) {
      await page.evaluate(() => window.steer.refuse());
      await action.click();
      await page.getByText("The message could not be sent now.").first().waitFor();
      assert.ok(await action.isEnabled(), `${name}: the action works again after a refusal.`);
    }
    await action.click();
    await page.waitForFunction((count) => window.steer.sent.length === count, refusals + 1);
    assert.ok(await action.isDisabled(), `${name}: the action runs one time.`);
    const sent = await page.evaluate(() => window.steer.sent.at(-1));
    assert.deepEqual(
      [sent?.deliveryId, sent?.expectedTurnId],
      ["delivery-steer-wait", "turn-steer-wait"],
      `${name}: the action names the message and the turn.`,
    );
    await page.evaluate(() => window.steer.end());
    await line.waitFor({ state: "detached" });
    await page.screenshot({ path: resolve(out, `${name}-after.png`) });
    if (PAUSE_MS) await page.waitForTimeout(PAUSE_MS);
    if (view === "app") {
      await page.evaluate(() => window.steer.openWait(true));
      const menu = page.getByRole("button", { name: "More actions: Check release" });
      await menu.click({ trial: true });
      // Redisplay the same pane without closing the wait. Its action must still take the next click.
      const reachable = await menu.evaluate((button) => {
        const pane = button.closest<HTMLElement>(".composer-wrap");
        if (!pane) throw new Error("Missing composer");
        const box = button.getBoundingClientRect();
        pane.style.display = "none";
        pane.getBoundingClientRect();
        pane.style.removeProperty("display");
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
      assert.ok(reachable, "An open wait must keep its action available when the pane returns.");
      await page.evaluate(() => window.steer.openWait(false));
      await menu.waitFor({ state: "detached" });
    }
    report.views[name] = { shownAfterMs, box, sent };
    await context.close();
  }

  const context = await browser.newContext({ viewport: { width: 960, height: 700 } });
  await serve(context);
  const page = await open(context, "older");
  await page.evaluate(() => window.steer.begin());
  const reads = await page.evaluate(() => window.steer.reads);
  assert.equal(reads, 0, "The client does not ask an older server.");
  assert.equal(await page.locator(".steer-wait-status").count(), 0, "An older server shows no line and no action.");
  report.olderServerReads = reads;
  report.passed = true;
} finally {
  await browser.close();
  writeFileSync(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`PASS ${resolve(out, "report.json")}\n`);
