// Run with bun scripts/chat-recovery-controls-e2e.ts --storybook=http://localhost:6006
// Both stories use local sample data. No provider, server or real attachment is needed.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const url = process.argv.find((arg) => arg.startsWith("--storybook="))?.slice("--storybook=".length);
assert.ok(url, "Pass --storybook=<url> of the running Storybook.");
const out = resolve(".openbot-build/chat-recovery-controls");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of [360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 360 ? 680 : 715 } });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const story = (id: string) => page.goto(new URL(`/iframe.html?id=${id}&viewMode=story`, url).href);

    await story("conversation-agent-threads--failed-send");
    const switcher = button("Switch chat: Pricing page copy");
    await switcher.waitFor();
    await page.screenshot({ path: resolve(out, `session-${width}.png`) });
    await switcher.click();
    await page
      .getByRole("menuitem", { name: /Competitor scan/ })
      .first()
      .click();
    await button("Switch chat: Competitor scan").waitFor();

    const file = "customer-interviews-transcripts-2026-10.zip";
    const retry = button(`Retry ${file}`);
    const remove = button(`Remove ${file}`);
    const reason = page.locator('.composer-attachment[data-upload="failed"] small');
    await story("conversation-pastedimages--composer-upload-failed");
    await reason.waitFor();
    assert.ok(
      await reason.evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight),
    );
    const a = await retry.boundingBox();
    const b = await remove.boundingBox();
    assert.ok(a && b && (a.x + a.width <= b.x || b.x + b.width <= a.x));
    assert.equal(await remove.evaluate((node) => getComputedStyle(node).opacity), "1");
    await page.screenshot({ path: resolve(out, `upload-${width}.png`) });
    await retry.click();
    await reason.waitFor({ state: "hidden" });
    await remove.waitFor();
    await page.reload();
    await reason.waitFor();
    await remove.click();
    await retry.waitFor({ state: "hidden" });
    await page.getByText(file, { exact: true }).waitFor({ state: "hidden" });
    await page.close();
  }
} finally {
  await browser.close();
}
