// The title of a main chat row is the last message of the user. Message markers (a quote, a mention, a
// file) must show as words in the real sidebar, and a plain message must show as written.
// Run: bun scripts/sidebar-message-title-e2e.ts
// Writes .openbot-build/sidebar-message-title/report.json and sidebar.png.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build } from "vite";

const EXPECTED: Record<string, string> = {
  Quote: "“Front desk” can you check this?",
  Encoded: "“1. Sales & revenue 2. Costs”",
  Mention: "@Chief please review",
  Attachment: "report.pdf",
  Plain: "1. Fix the **login** bug then ship",
  Woken: "Add dark mode and ship it",
  Long: `${"x".repeat(90)} “Front de`,
};

const out = resolve(import.meta.dirname, "../.openbot-build/sidebar-message-title");
mkdirSync(out, { recursive: true });
const result = await build({
  configFile: false,
  logLevel: "error",
  plugins: [solid({ performanceTracks: false })],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  build: {
    write: false,
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, "sidebar-message-title-fixture.tsx"),
      formats: ["es"],
      name: "Fixture",
    },
    rollupOptions: { output: { codeSplitting: false } },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((o) => ("output" in o ? o.output : []));
const entry = outputs.find((o) => o.type === "chunk" && o.isEntry);
const css = outputs.find((o) => o.fileName.endsWith(".css"));
assert(entry?.type === "chunk" && css?.type === "asset" && typeof css.source === "string");
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ??
    (process.env.CI ? chromium.executablePath() : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
});
const report: { passed: boolean; titles: Record<string, string> } = { passed: false, titles: {} };
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
  page.setDefaultTimeout(5000);
  await page.route("http://fixture.local/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body></body></html>' }),
  );
  await page.goto("http://fixture.local/");
  await page.addStyleTag({ content: css.source });
  await page.addScriptTag({ type: "module", content: entry.code });
  // The accessible name of a row is "<title>. <bot>. <state>".
  for (const bot of Object.keys(EXPECTED)) {
    const row = page.getByRole("button", { name: new RegExp(`\\. ${bot}\\. `) }).first();
    await row.waitFor();
    const label = (await row.getAttribute("aria-label")) ?? "";
    report.titles[bot] = label.slice(0, label.lastIndexOf(`. ${bot}. `));
  }
  await page.screenshot({ path: resolve(out, "sidebar.png") });
  process.stdout.write(`${JSON.stringify(report.titles, null, 2)}\n`);
  assert.deepEqual(report.titles, EXPECTED);
  report.passed = true;
} finally {
  writeFileSync(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await browser.close();
}
