// Checks the agent search entry points after the shared-matcher fix, with synthetic agents on two
// servers. It drives the real shared search palette in new-session mode (Command-Shift-O on desktop and web) in
// headless Chrome, the real global-search model, the real merged "All machines" target resolution,
// and the real native search model plus the shared mention ranker that native Home `@` now uses.
// It does not drive the installed app, the deployed web client, or a phone.
//
// Run: `bun scripts/agent-search-entry-e2e.ts`
// Writes .openbot-build/agent-search-entry/report.json.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solidPlugin from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build } from "vite";

const NAME = "agent-search-entry";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
mkdirSync(OUT, { recursive: true });

// --- Native model (plain search and the ranker behind Home `@`), in its own Bun run ---
const nativeRun = Bun.spawnSync(["bun", resolve(import.meta.dirname, "agent-search-entry-native.mts")], {
  stdout: "pipe",
  stderr: "pipe",
});
assert.equal(nativeRun.exitCode, 0, nativeRun.stderr.toString());

// --- Shared picker in headless Chrome ---
const result = await build({
  configFile: false,
  logLevel: "error",
  plugins: [solidPlugin({ performanceTracks: false })],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  build: {
    write: false,
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, "agent-search-entry-fixture.tsx"),
      name: "PickerFixture",
      formats: ["es"],
    },
  },
});
const outputs = Array.isArray(result) ? result : [result];
const entry = outputs
  .flatMap((output) => ("output" in output ? output.output : []))
  .find((file) => file.type === "chunk" && file.isEntry);
assert(entry?.type === "chunk");

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
try {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.stack ?? error.message));
  await page.route("http://search-fixture.local/**", (route) =>
    route.request().url().endsWith("/picker.js")
      ? route.fulfill({ contentType: "application/javascript", body: entry.code })
      : route.fulfill({
          contentType: "text/html",
          body: "<html><body><script type=module src='/picker.js'></script></body></html>",
        }),
  );
  await page.goto("http://search-fixture.local/");
  const picker = page.getByRole("dialog", { name: "New session" });
  const input = picker.getByRole("textbox");
  async function labelsFor(query: string) {
    await input.fill(query);
    return picker.locator(".global-search-result").allTextContents();
  }
  const target = "Tools & Workflows Mapper";
  async function globalNames(query: string): Promise<string[]> {
    const text = await page.locator(`#global-${query.replaceAll(" ", "-")}`).innerText();
    return text ? text.split("|") : [];
  }
  const global = { tool: await globalNames("tool"), cafe: await globalNames("cafe") };

  const emptyLabels = await labelsFor("");
  assert.ok(emptyLabels[0]?.includes("Resorsi Lab"), "empty query keeps the input order");

  const toolResults = await labelsFor("tool");
  assert.equal(toolResults.findIndex((label) => label.includes(target)) + 1, 1);
  assert.equal(global.tool?.[0], target);
  assert.equal((await labelsFor("tools and workflows")).length, 1);
  assert.equal((await labelsFor("tools workflows")).length, 1);
  assert.equal((await labelsFor("tools & workflows")).length, 1);
  assert.equal((await labelsFor("cafe"))[0]?.includes("Café Planner"), true);
  assert.deepEqual(global.cafe, ["Café Planner"]);

  await labelsFor("tool");
  await input.press("Enter");
  assert.equal(await page.locator("#picked").innerText(), "local:mapper");

  // Same agent id on the other server: the pick carries that server and that agent.
  await page.goto("http://search-fixture.local/");
  assert.equal((await labelsFor("overseas agent")).length, 1);
  await input.press("Enter");
  assert.equal(await page.locator("#picked").innerText(), "remote:mapper");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://search-fixture.local/");
  assert.equal((await labelsFor("tool")).findIndex((label) => label.includes(target)) + 1, 1);

  // Up from the first row wraps to the last row, and that row is in view when Return acts on it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("http://search-fixture.local/?view=long");
  await input.fill("helper");
  await input.press("ArrowUp");
  const keyboardScroll = await picker.locator(".global-search-result[data-highlighted]").evaluate((row) => {
    const box = row.getBoundingClientRect();
    const listBox = (row.parentElement ?? row).getBoundingClientRect();
    return { label: row.textContent ?? "", visible: box.top >= listBox.top && box.bottom <= listBox.bottom };
  });
  assert.equal(keyboardScroll.visible, true);
  await input.press("Enter");
  assert.equal(await page.locator("#picked").innerText(), "helper-13");

  const report = {
    fixture:
      "Real shared search palette (new-session mode) in headless Chrome, real global-search model, real merged All Machines target resolution, and real native search model; synthetic agents on two servers. Not the installed app, deployed web client, or a device.",
    picker: { toolTargetPosition: 1, enterPicked: "local:mapper", crossServerPicked: "remote:mapper" },
    global: { toolFirst: global.tool?.[0], cafe: global.cafe },
    normalizedQueries: ["tools workflows", "tools and workflows", "tools & workflows", "cafe"],
    keyboardScroll: { ...keyboardScroll, enterPicked: "helper-13" },
    native: { plain: ["mapper", "notes"], mentionWorkflows: ["mapper"] },
    pageErrors,
    passed: pageErrors.length === 0,
  };
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await browser.close();
}
