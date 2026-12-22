// Run with bun scripts/chat-row-measurement-e2e.ts.
// Uses real Solid refs and browser layout. The shared chat mounts before its container is attached.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solidPlugin from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build } from "vite";

const output = resolve(import.meta.dirname, "../.openbot-build/chat-row-measurement");
mkdirSync(output, { recursive: true });
const result = await build({
  configFile: false,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "error",
  plugins: [solidPlugin({ performanceTracks: false })],
  build: {
    write: false,
    lib: {
      entry: resolve(import.meta.dirname, "chat-row-measurement-fixture.tsx"),
      formats: ["es"],
    },
  },
});
const entry = (Array.isArray(result) ? result : [result])
  .flatMap((bundle) => ("output" in bundle ? bundle.output : []))
  .find((file) => file.type === "chunk" && file.isEntry);
assert(entry?.type === "chunk");

const browser = await chromium.launch({ channel: "chrome" });
const report = [];
try {
  for (const width of [960, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1020 } });
    page.setDefaultTimeout(5_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("http://chat-fixture.local/**", (route) =>
      route.request().url().endsWith("/chat.js")
        ? route.fulfill({ contentType: "application/javascript", body: entry.code })
        : route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><script type=module src='/chat.js'></script>",
          }),
    );
    await page.goto("http://chat-fixture.local/");
    await page.getByRole("button", { name: "Open chat" }).click();
    await page.getByRole("button", { name: "Send a message" }).click();
    await page.evaluate(() => {
      const chat = document.querySelector('[aria-label="Chat"]');
      if (chat) chat.scrollTop = chat.scrollHeight;
    });

    const selectResult = async (index: number) => {
      await page.getByRole("button", { name: `Select result ${index}`, exact: true }).click();
      const selection = `Selected result ${index}`;
      await page.getByText(selection, { exact: true }).waitFor();
      return selection;
    };
    const initial = await selectResult(4);
    await page.getByRole("button", { name: "Expand reply" }).click();
    const expanded = await selectResult(12);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: resolve(output, `chat-${width}.png`) });
    report.push({ width, initial, expanded });
    await page.close();
  }
} finally {
  await browser.close();
}
writeFileSync(resolve(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
