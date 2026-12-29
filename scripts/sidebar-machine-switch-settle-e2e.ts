// Run with bun scripts/sidebar-machine-switch-settle-e2e.ts. Every row in Done has Settle, whatever the state of
// its host. A settle that the host could not take goes to it when it answers again, also after a restart.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium, type Page } from "playwright-core";
import { build } from "vite";

const out = resolve(import.meta.dirname, "../.openbot-build/sidebar-machine-switch/settle");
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
      entry: resolve(import.meta.dirname, "sidebar-machine-switch-settle-fixture.tsx"),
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
const { code } = entry;
const { source: style } = css;

const hosts = ["Open", "Online", "Reconnecting", "Offline", "Unanswered", "Busy", "Older"];
const chats = ["Finished", "New answer", "Stopped", "Read failure", "New failure"];
const all = hosts.flatMap((host) => chats.map((chat) => `${host} / ${chat}`)).sort();
const report: { width: number; open: string; noSettle: string[]; lost: string[]; notUndone: string[] }[] = [];

const now = Date.now();
async function load(page: Page, query: string): Promise<void> {
  await page.goto(`http://fixture.local/?now=${now}&${query}`);
  await page.addStyleTag({ content: style });
  await page.addScriptTag({ type: "module", content: code });
  await page.locator(".sidebar-work-card").first().waitFor();
}
/** The chats of one section, as `host / chat`. `action` keeps the rows that have this action. */
function rows(page: Page, section: string, action = ""): Promise<string[]> {
  return page.locator(`section[aria-label="${section}"] .sidebar-work-card`).evaluateAll(
    (cards, name) =>
      cards
        .filter((card) => !name || card.querySelector(`button[aria-label^="${name} "]`))
        .map((card) =>
          [".sidebar-work-meta", ".sidebar-work-title"]
            .map((part) => card.querySelector(part)?.textContent?.trim())
            .join(" / "),
        )
        .sort(),
    action,
  );
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.env.CI ? chromium.executablePath() : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
});
try {
  // The open host can be in each state too: the user can stay on a host that goes away.
  const run = async (width: number, open: string): Promise<void> => {
    const context = await browser.newContext({ viewport: { width, height: 1900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => process.stderr.write(`${error}\n`));
    await page.route("http://fixture.local/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body></body></html>' }),
    );
    await load(page, `open=${open}`);
    assert.deepEqual(await rows(page, "Done"), all, "Each finished chat starts in Done.");
    const can = new Set(await rows(page, "Done", "Settle"));
    const noSettle = all.filter((row) => !can.has(row));
    await page.locator(".sidebar-work-card").filter({ hasText: "Reconnecting" }).first().hover();
    await page.screenshot({
      path: resolve(out, `${width}-${open}-done.png`),
      clip: { x: 0, y: 0, width: 375, height: 1900 },
    });
    if (noSettle.length > 0) {
      report.push({ width, open, noSettle, lost: [], notUndone: [] });
      await context.close();
      return;
    }
    // Settle all takes the whole section in one click, and its Undo brings each chat back.
    const doneCards = (count: number) =>
      page.waitForFunction(
        (left) => document.querySelectorAll('section[aria-label="Done"] .sidebar-work-card').length === left,
        count,
      );
    await page.getByRole("button", { name: "Settle all", exact: true }).click();
    await doneCards(0);
    await page.screenshot({
      path: resolve(out, `${width}-${open}-settled-all.png`),
      clip: { x: 0, y: 0, width: 375, height: 1900 },
    });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await doneCards(all.length);
    assert.deepEqual(await rows(page, "Done"), all, "Undo brings back each chat that Settle all settled.");
    const settleOne = page.locator('section[aria-label="Done"] button[aria-label^="Settle "]');
    for (let left = all.length; left > 0; left -= 1) {
      await settleOne.first().dispatchEvent("click");
      await page.waitForFunction(
        (count) => document.querySelectorAll('section[aria-label="Done"] .sidebar-work-card').length === count,
        left - 1,
      );
    }
    assert.deepEqual(
      await rows(page, "Settled", "Unsettle"),
      await rows(page, "Settled"),
      "Each settled chat can come back.",
    );
    // The busy host stays connected and gets the settles when it has time again.
    await page.evaluate(() => sessionStorage.setItem("busy-ended", "true"));
    const settledOn = (names: string[]) =>
      names.every(
        (name) => JSON.parse(sessionStorage.getItem(`host:${name}`) ?? '{"threads":[]}').threads.length === 5,
      );
    await page.waitForFunction(
      settledOn,
      ["Open", "Online", "Busy"].filter((host) => host !== open),
      { timeout: 15_000 },
    );
    // The app closes and opens again, and each host answers.
    await load(page, `open=${open}&back`);
    await page
      .waitForFunction(
        settledOn,
        hosts.filter((host) => host !== "Older"),
      )
      .catch(() => undefined);
    const lost = await rows(page, "Done");
    // The reverse action goes to the host too.
    await page.locator('section[aria-label="Settled"] button[aria-label^="Unsettle "]').first().dispatchEvent("click");
    await page.locator('section[aria-label="Done"] .sidebar-work-card').first().waitFor();
    const [reopened] = await rows(page, "Done");
    await load(page, `open=${open}&back`);
    await page
      .waitForFunction(() => document.querySelectorAll('section[aria-label="Done"] .sidebar-work-card').length === 1)
      .catch(() => undefined);
    const after = await rows(page, "Done");
    report.push({ width, open, noSettle, lost, notUndone: after.length === 1 && after[0] === reopened ? [] : after });
    await context.close();
  };
  await Promise.all([run(960, "Open"), run(960, "Reconnecting"), run(960, "Unanswered"), run(390, "Open")]);
} finally {
  writeFileSync(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
for (const run of report) {
  const where = `at ${run.width} px with ${run.open} open`;
  assert.deepEqual(run.noSettle, [], `A row in Done has no Settle ${where}.`);
  assert.deepEqual(run.lost, [], `A settle did not reach its host ${where}.`);
  assert.deepEqual(run.notUndone, [], `An unsettle did not stay ${where}.`);
}
process.stdout.write(
  `${report.length} runs: each of the ${all.length} rows in Done can be settled and brought back.\n`,
);
