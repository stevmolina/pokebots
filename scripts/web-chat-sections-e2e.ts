// Run with bun scripts/web-chat-sections-e2e.ts [--record]. Clicks the chats of the real browser client on a mock
// server. A click, a read or a lost connection never moves a chat between Working and Done. Real work does.
// The CI step of sidebar-machine-switch-e2e.ts runs it too, and uploads its proof.
// Writes .openbot-build/sidebar-machine-switch/web-chat-sections/report.json, screenshots, and with --record a video.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Page } from "playwright-core";
import { build } from "vite";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

declare global {
  interface Window {
    /** The mock server of `web-chat-sections-fixture.tsx`. */
    webChats: {
      /** Ends the connection to the server. The client connects again when `online` is called. */
      drop: () => void;
      online: () => void;
      start: (name: string) => void;
      end: (name: string, status: "completed" | "failed") => void;
    };
  }
}

const out = resolve(import.meta.dirname, "../.openbot-build/sidebar-machine-switch/web-chat-sections");
mkdirSync(out, { recursive: true });
const record = process.argv.includes("--record");
/** With --record each step stays on the screen long enough to read. */
const PAUSE_MS = record ? 900 : 0;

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
    rollupOptions: { input: resolve(import.meta.dirname, "web-chat-sections-fixture.tsx") },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => ("output" in item ? item.output : []));
const files = new Map(outputs.map((item) => [item.fileName, item]));
const entry = outputs.find((item) => item.type === "chunk" && item.isEntry);
const css = outputs.find((item) => item.fileName.endsWith(".css"));
assert.ok(entry && css, "The fixture needs an entry point and stylesheet.");

const NAMES = ["Planner", "Builder", "Researcher", "Tester", "Writer"] as const;
type Name = (typeof NAMES)[number];
type Sections = { working: string[]; done: string[] };
/** The chats of each section by agent, in a fixed order, because this check is about the section only. */
async function sections(page: Page): Promise<Sections> {
  const read = (group: string) =>
    page
      .locator(`section[data-group="${group}"] .sidebar-work-open`)
      .evaluateAll(
        (rows, names) =>
          names.filter((name) => rows.some((row) => (row.getAttribute("aria-label") ?? "").split(". ").includes(name))),
        NAMES.map(String),
      );
  return { working: await read("working"), done: await read("done") };
}
/** The client opens Planner by itself. The chat of Builder works, and the client did not open it yet. */
const START: Sections = { working: ["Builder", "Researcher"], done: ["Planner", "Tester", "Writer"] };
const steps: { step: string; sections: Sections; expected: Sections }[] = [];

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ??
    (process.env.CI ? chromium.executablePath() : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
});
const size = { width: 1280, height: 800 };
try {
  const context = await browser.newContext({ viewport: size, ...(record ? { recordVideo: { dir: out, size } } : {}) });
  await context.route("https://fixture.local/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/${css.fileName}"></head><body><script type="module" src="/${entry.fileName}"></script></body></html>`,
      });
    const file = files.get(path);
    if (!file) return route.fulfill({ status: 404 });
    if (file.type === "chunk") return route.fulfill({ contentType: "text/javascript", body: file.code });
    return route.fulfill({
      ...(file.fileName.endsWith(".css") ? { contentType: "text/css" } : {}),
      body: typeof file.source === "string" ? file.source : Buffer.from(file.source),
    });
  });
  const page = await context.newPage();
  // A busy CI machine can need this long for the first paint.
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => process.stderr.write(`${error}\n`));
  const shot = (name: string) => page.screenshot({ path: resolve(out, `${name}.png`) });
  /** Waits for two frames, so a chat that would move did move, and keeps the sections for the report. */
  const check = async (step: string, expected: Sections) => {
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    steps.push({ step, sections: await sections(page), expected });
    if (PAUSE_MS) await page.waitForTimeout(PAUSE_MS);
  };
  const row = (name: Name) =>
    page
      .locator("section[data-group] .sidebar-work-open")
      .filter({ has: page.getByText(name, { exact: true }) })
      .first();
  const open = async (name: Name) => {
    await row(name).click();
    await page.locator('.sidebar-work-open[aria-current="page"]').filter({ hasText: name }).first().waitFor();
    // The page of the chat is loaded, so the client knows everything that a click can tell it.
    await page.locator(".conversation-scroll").getByText("Do the work.").first().waitFor();
  };
  /** Real work changes: the sections must follow, and then a click must not move the chat back. */
  const moved = async (step: string, name: Name, group: "working" | "done", expected: Sections) => {
    await page.locator(`section[data-group="${group}"] .sidebar-work-open`).filter({ hasText: name }).waitFor();
    await check(step, expected);
  };

  await page.goto("https://fixture.local/", { waitUntil: "domcontentloaded", timeout: 60_000 });
  await row("Writer").waitFor();
  await check("loaded", START);
  await shot("1-loaded");
  for (const round of [1, 2, 3])
    for (const name of NAMES) {
      await open(name);
      await check(`round ${round}: open ${name}`, START);
      if (round === 1) await shot(`2-open-${name.toLowerCase()}`);
    }
  await page.evaluate(() => window.webChats.drop());
  await check("connection lost", START);
  await page.evaluate(() => window.webChats.online());
  await check("connection back", START);
  await open("Tester");
  await check("open Tester after the connection", START);

  await page.evaluate(() => window.webChats.start("Planner"));
  await moved("Planner starts to work", "Planner", "working", {
    working: ["Planner", "Builder", "Researcher"],
    done: ["Tester", "Writer"],
  });
  await page.evaluate(() => window.webChats.end("Builder", "failed"));
  const last: Sections = { working: ["Planner", "Researcher"], done: ["Builder", "Tester", "Writer"] };
  await moved("Builder fails", "Builder", "done", last);
  await shot("3-work-changed");
  for (const name of NAMES) {
    await open(name);
    await check(`open ${name} after the work changed`, last);
  }
  await context.close();
} finally {
  writeFileSync(resolve(out, "report.json"), `${JSON.stringify(steps, null, 2)}\n`);
  await browser.close();
}
for (const { step, sections: found, expected } of steps) assert.deepEqual(found, expected, step);
process.stdout.write(`${steps.length} steps: no click moved a chat, and each change of the work did.\n`);
