// A joined server refreshes before its agent list loads. All machines must show the loaded agent.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";
import { build } from "vite";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

declare global {
  interface Window {
    e2eAgentListRequests: number;
    e2eRefreshMachines: () => void;
  }
}

const out = resolve(import.meta.dirname, "../.openbot-build/all-machines-agent-refresh");
mkdirSync(out, { recursive: true });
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
    rollupOptions: { input: resolve(import.meta.dirname, "all-machines-agent-refresh-fixture.tsx") },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => ("output" in item ? item.output : []));
const files = new Map(outputs.map((item) => [item.fileName, item]));
const entry = outputs.find((item) => item.type === "chunk" && item.isEntry);
const css = outputs.find((item) => item.fileName.endsWith(".css"));
assert(entry && css, "The fixture needs an entry point and stylesheet.");

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ??
    (process.env.CI ? chromium.executablePath() : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.setDefaultTimeout(10_000);
const release = Promise.withResolvers<void>();
let requests = 0;
const report = { passed: false, searchFound: false, sidebarFound: false };
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.exposeFunction("e2eListRemoteAgents", () => {
    requests += 1;
    return release.promise;
  });
  await page.route("http://fixture.local/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/${css.fileName}"></head><body><script type="module" src="/${entry.fileName}"></script></body></html>`,
      });
    }
    const file = files.get(path);
    if (!file) return route.fulfill({ status: 404 });
    if (file.type === "chunk") return route.fulfill({ contentType: "text/javascript", body: file.code });
    return route.fulfill({
      ...(file.fileName.endsWith(".css") ? { contentType: "text/css" } : {}),
      body: typeof file.source === "string" ? file.source : Buffer.from(file.source),
    });
  });
  await page.goto("http://fixture.local/", { waitUntil: "domcontentloaded", timeout: 30_000 });
  const search = page.getByRole("button", { name: "Search", exact: true });
  await search.waitFor();
  await page.waitForFunction(() => window.e2eAgentListRequests >= 1);
  await page.evaluate(() => window.e2eRefreshMachines());
  await page.waitForFunction(() => window.e2eAgentListRequests >= 2);
  release.resolve();

  await search.click();
  await page.getByRole("combobox", { name: "Search Pokebots" }).fill("Work Research Agent");
  await page.getByRole("option").filter({ hasText: "Work Research Agent" }).first().waitFor();
  report.searchFound = true;
  await page.screenshot({ path: resolve(out, "search.png") });
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /Work Research Agent/ })
    .first()
    .waitFor();
  report.sidebarFound = true;
  assert.deepEqual(errors, []);
  report.passed = true;
} finally {
  release.resolve();
  if (!report.passed) await page.screenshot({ path: resolve(out, "failure.png") }).catch(() => undefined);
  writeFileSync(resolve(out, "report.json"), JSON.stringify({ ...report, requests, errors }, null, 2));
  await browser.close();
}
