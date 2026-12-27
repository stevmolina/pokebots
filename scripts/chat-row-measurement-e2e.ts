// Run with bun scripts/chat-row-measurement-e2e.ts.
// Uses real Solid refs and browser layout. The shared chat mounts before its container is attached.
// It then runs again with the message list, or the whole chat, out of the document for two frames:
// the same row elements return, and their refs do not run again.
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
  for (const { width, detached } of [
    { width: 960, detached: "" },
    { width: 390, detached: "" },
    { width: 960, detached: "list" },
    { width: 390, detached: "list" },
    { width: 960, detached: "chat" },
    { width: 390, detached: "chat" },
  ]) {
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
    const longReply = await page.waitForSelector("table");
    if (detached) {
      await page.evaluate(async (target) => {
        const twoFrames = () =>
          new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        const chat = document.querySelector('[aria-label="Chat"]');
        const element = target === "list" ? chat?.firstElementChild : chat;
        const parent = element?.parentElement;
        if (!element || !parent) throw new Error("Missing chat");
        await twoFrames();
        element.remove();
        await twoFrames();
        parent.append(element);
        // The scroll position goes with the element. Without it, the list builds new rows at the top.
        if (chat) chat.scrollTop = chat.scrollHeight;
      }, detached);
    }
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
    // Before the click: a failed click must leave a picture of the rows.
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    const name = detached ? `${detached}-returned-${width}` : `chat-${width}`;
    await page.screenshot({ path: resolve(output, `${name}.png`) });
    assert(await longReply.evaluate((table) => table.isConnected), "The long reply must keep its row element.");
    const expanded = await selectResult(12);
    assert.deepEqual(errors, []);
    report.push({ width, detached, initial, expanded });
    await page.close();
  }
} finally {
  await browser.close();
}
writeFileSync(resolve(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
