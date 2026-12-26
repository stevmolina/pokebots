// bun scripts/web-create-agent-e2e.ts --storybook=<url> [--browser-executable=<path>]
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const storybook = option("storybook");
assert.ok(storybook, "Pass --storybook=<url> from bun run storybook");
const output = ".openbot-build/web-create-agent-e2e";
mkdirSync(output, { recursive: true });
const executablePath = option("browser-executable");
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 700 }, locale: "en-US" });
    await page.goto(new URL("/iframe.html?id=web-workspace--new-server&viewMode=story", storybook).href);
    await page.getByRole("button", { name: "New agent on" }).click();
    await page.getByRole("menuitem", { name: "Preview computer" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("QA Pine");
    const create = dialog.getByRole("button", { name: "Create agent" });
    const box = await create.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.click(x, y);
    const model = page.locator(".provider-model-trigger:visible").first();
    await dialog.waitFor({ state: "hidden" });
    await model.waitFor();
    // Hit the same screen point once the chat replaces the form, even if the click count resets.
    await page.mouse.click(x, y);
    await page.getByText("Mock reply from QA Pine", { exact: false }).waitFor();
    await page.screenshot({ path: `${output}/created-${width}.png` });
    assert.equal(await model.getAttribute("aria-expanded"), "false", "Create must leave the picker closed");
    await model.click();
    await page.getByPlaceholder("Search models").waitFor();
    await page.close();
  }
} finally {
  await browser.close();
}
