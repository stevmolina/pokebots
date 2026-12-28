// Run with bun scripts/sidebar-machine-switch-e2e.ts. Click the real sidebar with two synthetic hosts.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build } from "vite";

const out = resolve(import.meta.dirname, "../.openbot-build/sidebar-machine-switch");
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
      entry: resolve(import.meta.dirname, "sidebar-machine-switch-fixture.tsx"),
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
const report: { width: number; active: string; failed: string[]; working: string[] }[] = [];
try {
  for (const width of [960, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route("http://fixture.local/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body></body></html>' }),
    );
    await page.goto(width === 390 ? "http://fixture.local/?web" : "http://fixture.local/");
    await page.addStyleTag({ content: css.source });
    await page.addScriptTag({ type: "module", content: entry.code });
    await page.getByRole("button", { name: /Unresolved\. Builder\. Failed/ }).waitFor();
    const projects = page.getByRole("region", { name: "Projects" });
    if (width === 960) {
      await page.getByRole("button", { name: "Finish sidebar load" }).click();
    }
    // A failed run is over, so its chat is in Done with "Failed", read or not.
    const failed = page.getByRole("region", { name: "Done" }).getByRole("button", { name: /\. Failed/ });
    const working = page.getByRole("region", { name: "Working" });
    const names = async () => ({
      failed: await failed.evaluateAll((els) =>
        els.map((el) => (el.getAttribute("aria-label") ?? "").replace(/(\. Failed).*$/, "$1")),
      ),
      working: await working
        .getByRole("button", { name: /Working$/ })
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? "")),
    });
    for (const [index, id] of ["Editor", "Builder", "Editor"].entries()) {
      if (index)
        await page.getByRole("button", { name: id === "Builder" ? /^Build\. Builder/ : /^Review\. Editor/ }).click();
      await page.locator("output").filter({ hasText: id }).waitFor({ state: "attached" });
      await page
        .getByRole("region", { name: "Working" })
        .getByRole("button", { name: /^Review\. Editor/ })
        .waitFor();
      if (width === 960) await projects.getByText("Builder", { exact: true }).waitFor();
      await page.screenshot({
        path: resolve(out, `${width}-${index}.png`),
        clip: { x: 0, y: 0, width: 300, height: 660 },
      });
      report.push({ width, active: id, ...(await names()) });
    }
    const done = page.getByRole("region", { name: "Done" });
    const finished = done.getByRole("button", { name: /^Finished\. Builder/ });
    await finished.hover();
    await page.screenshot({ path: resolve(out, `${width}-done.png`) });
    await done.getByRole("button", { name: "Settle Finished" }).click();
    await page
      .getByRole("region", { name: "Settled" })
      .getByRole("button", { name: /^Finished\. Builder/ })
      .hover();
    await page.getByRole("button", { name: "Unsettle Finished" }).click();
    await finished.waitFor();
    await page
      .getByText("Builder/agent/Finished/settle,Builder/agent/Finished/restore", { exact: true })
      .waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Reopen on Builder" }).click();
    await page.getByRole("button", { name: /Reviewer\. Builder\. Failed/ }).waitFor();
    assert.equal(await failed.count(), 4);
    assert.equal(await working.getByRole("button", { name: /Failed/ }).count(), 0);
    await page.getByRole("button", { name: /^Build\. Builder/ }).click();
    await page.getByRole("button", { name: "Finish review" }).click();
    await working.getByRole("button", { name: /^Review\. Editor/ }).waitFor({ state: "detached" });
    assert.equal(await working.getByRole("button", { name: /^Build\. Builder/ }).count(), 1);
    await page.close();
  }
  for (const rows of report) {
    assert.deepEqual(rows.failed, ["Updates. Editor. Failed", "Unresolved. Builder. Failed"]);
    assert.deepEqual(rows.working, ["Review. Editor. Working", "Build. Builder. Working"]);
  }
} finally {
  writeFileSync(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
// The same CI step runs the check of each server state, and the check that a click keeps each chat in its section.
await import("./sidebar-machine-switch-settle-e2e");
await import("./web-chat-sections-e2e");
