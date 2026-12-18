// The Electron fixture uses the production preload and trusted IPC group. Vite
// serves only this test's renderer. A separate browser exercises cross-origin access.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron, chromium, type Page } from "playwright-core";
import { preview } from "vite";

export async function captureNative(url: string, agentId: string, token: string) {
  const out = resolve(".openbot-build/independent-native");
  mkdirSync(out, { recursive: true });
  const server = await preview({
    configFile: false,
    build: { outDir: resolve(".openbot-build/ui") },
    preview: { host: "127.0.0.1", port: 19813, strictPort: true },
  });
  const fixture = "http://127.0.0.1:19813/";
  const login = async (page: Page) => {
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => process.stderr.write(error.message + "\n"));
    await page.getByLabel("Owner login for this server").fill(token);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  };
  try {
    const app = await _electron.launch({
      executablePath: resolve("node_modules/electron/dist/electron"),
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", resolve(".openbot-build/electron.cjs")],
      env: {
        ...process.env,
        ELECTRON_RENDERER_URL: fixture + "?" + new URLSearchParams({ home: url, agent: agentId }),
      },
      timeout: 18000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(12000);
      assert(await page.evaluate(() => Boolean(window.openbot?.independent?.request)), "Missing production preload");
      await page.getByRole("button", { name: /Run on/ }).click();
      await page.getByText("Open Contabo chats").click();
      await login(page);
      await page.getByText("Move the current Chief chat").click();
      await page.getByRole("button", { name: "Move chat", exact: true }).click();
      const pane = page.getByRole("dialog");
      await pane.getByText("The field notes are in notes.txt.").waitFor();
      await page.screenshot({ path: out + "/desktop.png" });
      await pane.locator('[contenteditable="true"]').first().fill("Read the notes from this computer.");
      await pane.locator('[contenteditable="true"]').first().press("Enter");
      await pane.getByText("Three cranes at the north pier.").waitFor();
      await page.screenshot({ path: out + "/desktop-sent.png" });
      await pane.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("button", { name: /Run on/ }).click();
      await page.getByText("Open Contabo chats").click();
      await login(page);
      await pane.getByText("Three cranes at the north pier.").waitFor();
    } finally {
      await app.close();
    }
    const browser = await chromium.launch(
      process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {},
    );
    try {
      const page = await browser.newPage({ viewport: { width: 1050, height: 720 } });
      await page.goto(fixture + "?independent");
      await page.getByLabel("Server address").fill(url);
      await login(page);
      const pane = page.getByRole("dialog");
      const chat = pane.getByRole("button", { name: /Chief .*Contabo/ });
      await chat.waitFor();
      await page.screencast.start({ path: out + "/chat.webm" });
      await delay(800);
      await chat.click();
      await pane.getByText("Three cranes at the north pier.").waitFor();
      await delay(900);
      const editor = pane.locator('[contenteditable="true"]').first();
      await editor.fill("Check notes.txt once more.");
      await delay(1000);
      await editor.press("Enter");
      await pane.getByText("Three cranes at the north pier.").nth(1).waitFor();
      await delay(1300);
      await page.screenshot({ path: out + "/after.png" });
      await page.screencast.stop();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: out + "/phone-web.png" });
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}
