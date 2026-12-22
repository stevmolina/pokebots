// Drags the folders of three machines in the real All machines sidebar with the mouse, in headless Chrome.
// Each machine has its real `SidebarLayoutStore` on a temporary file, so an edit that a server refuses fails.
// Run: `bun scripts/all-machines-folder-order-e2e.ts`.
// Writes .openbot-build/all-machines-folder-order/report.json, screenshots and a video.
import assert from "node:assert/strict";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SidebarLayoutAction, SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import solid from "@solidjs/vite-plugin";
import { Effect } from "effect";
import { chromium, type Locator, type Page } from "playwright-core";
import { build } from "vite";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";

declare global {
  interface Window {
    setOffline: (serverId: string | null) => void;
    refreshLayouts: () => Promise<void>;
    showHelper: () => void;
  }
}

const out = resolve(import.meta.dirname, "../.openbot-build/all-machines-folder-order");
mkdirSync(out, { recursive: true });

const MACHINES = { mac: ["Home", "Writing"], vps: ["Clients", "Research"], old: ["Archive", "Ops"] };
const profile = await mkdtemp(join(tmpdir(), "all-machines-folder-order-"));
const stores = new Map<string, SidebarLayoutStore>();
const agentIds = new Set(Object.values(MACHINES).flatMap((names) => names.map((name) => name.toLowerCase())));
for (const [serverId, names] of Object.entries(MACHINES)) {
  const store = new SidebarLayoutStore(join(profile, serverId, "sidebar-layout.json"));
  await Effect.runPromise(store.initialize());
  for (const name of names) {
    await Effect.runPromise(store.mutate({ type: "create", name, agentId: name.toLowerCase() }, agentIds));
  }
  stores.set(serverId, store);
}

function storeOf(serverId: string): SidebarLayoutStore {
  const store = stores.get(serverId);
  assert.ok(store, `No server ${serverId}`);
  return store;
}

/** The folder names of one server, in the order that its other clients show. */
function serverOrder(serverId: string): string[] {
  const { order, sections } = storeOf(serverId).getSnapshot();
  const names = new Map(sections.map((section) => [section.id, section.name]));
  return order.flatMap((id) => names.get(id) ?? []);
}

const edits: { serverId: string; type: string }[] = [];
async function mutateServer(serverId: string, action: SidebarLayoutAction): Promise<SidebarLayoutSnapshot> {
  edits.push({ serverId, type: action.type });
  return Effect.runPromise(storeOf(serverId).mutate(action, agentIds));
}

const result = await build({
  configFile: false,
  logLevel: "error",
  plugins: [solid({ performanceTracks: false })],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  build: {
    write: false,
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, "all-machines-folder-order-fixture.tsx"),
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
const styles = css.source;
const script = entry.code;

const report: { passed: boolean; steps: { name: string; view: string[]; edits: string[] }[] } = {
  passed: false,
  steps: [],
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  slowMo: Number(process.env.SLOW_MO ?? 0),
});
const size = { width: 375, height: 700 };
const context = await browser.newContext({ viewport: size, recordVideo: { dir: out, size } });
const page = await context.newPage();
page.setDefaultTimeout(10_000);

async function open(first = "Home"): Promise<void> {
  await page.goto("http://fixture.local/");
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ type: "module", content: script });
  await header(first).waitFor();
}

function header(name: string) {
  return page.locator(".sidebar-dock .sidebar-section-toggle").filter({
    has: page.locator(".sidebar-dock-name").getByText(name, { exact: true }),
  });
}

function botIn(folder: string, agentId: string) {
  return page
    .locator(".sidebar-dock [data-section-id]")
    .filter({ has: page.locator("header .sidebar-dock-name").getByText(folder, { exact: true }) })
    .locator(`[data-chat-id$="${agentId}"]`);
}

/** Drags a bot to the heading of a folder. */
async function dragBot(agentId: string, folder: string): Promise<void> {
  const row = page.locator(`.sidebar-dock [data-chat-id$="${agentId}"]`);
  await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const from = await row.boundingBox();
  assert.ok(from);
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 64, from.y + from.height / 2 - 6, { steps: 3 });
  // The list scrolls while the pointer is near its start, so the target is read again for each part.
  for (let part = 1; part <= 40; part += 1) {
    const to = await header(folder).boundingBox();
    assert.ok(to);
    const end = Math.max(70, to.y + to.height / 2);
    const start = from.y + from.height / 2;
    await page.mouse.move(to.x + 60, start + (end - start) * Math.min(1, part / 25));
  }
  await page.mouse.up();
}

/** Opens a menu after the list has scrolled: a scroll closes it. */
async function openMenu(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await target.click({ button: "right" });
}

function viewOrder(from: Page): Promise<string[]> {
  return from.locator(".sidebar-dock [data-section-id] > header .sidebar-dock-name").allTextContents();
}

/** Drags a folder heading to a part of another folder: its heading (0 to 1 of the height), or its bot row. */
async function drag(source: string, target: string, at: { heading: number } | { row: number }, shot?: string) {
  const from = await header(source).boundingBox();
  const element =
    "heading" in at ? header(target) : page.locator(`.sidebar-dock [data-chat-id$="${target.toLowerCase()}"]`);
  const to = await element.boundingBox();
  assert.ok(from && to);
  // The target can be scrolled out: the list scrolls while the pointer is near its start or its end.
  const aim = (box: { y: number; height: number }) =>
    Math.max(54, Math.min(box.y + box.height * ("heading" in at ? at.heading : at.row), size.height - 65));
  const y = aim(to);
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 64, from.y + from.height / 2 + 6, { steps: 3 });
  // `SLOW_MO=40` makes a video that a person can follow.
  for (let part = 1; part <= 25; part += 1) {
    const start = from.y + from.height / 2 + 6;
    await page.mouse.move(to.x + 70, start + ((y - start) * part) / 25);
  }
  // A scroll moves the target, so the pointer follows it until it stays.
  for (let last = Number.NaN, still = 0; still < 5; ) {
    const box = await element.boundingBox();
    assert.ok(box);
    still = box.y === last ? still + 1 : 0;
    last = box.y;
    await page.mouse.move(to.x + 70 + (still % 2), aim(box));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }
  await page.locator(".sidebar-section-drop-before, .sidebar-section-drop-after").first().waitFor();
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  if (shot) await page.screenshot({ path: resolve(out, `${shot}.png`) });
  await page.mouse.up();
}

/** Checks the top of the list with "No folder", Recent and Settled, and the edits that the servers got. */
async function topStep(name: string, run: () => Promise<void>, expected: string[], expectedEdits: string[]) {
  edits.length = 0;
  await run();
  const labels = page.locator(".sidebar-dock > [data-section-id] > :is(header, h2) .sidebar-dock-name");
  let view: string[] = [];
  for (let attempt = 0; attempt < 100 && view.join() !== expected.join(); attempt += 1) {
    await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
    view = await labels.allTextContents();
  }
  const sent = edits.map((edit) => `${edit.serverId}:${edit.type}`);
  report.steps.push({ name, view, edits: sent });
  assert.deepEqual(view, expected, name);
  assert.deepEqual(sent, expectedEdits, name);
  process.stdout.write(`- ${name}\n`);
}

async function step(name: string, run: () => Promise<void>, expected: string[], expectedEdits: string[]) {
  edits.length = 0;
  await run();
  await page
    .waitForFunction(
      (names) =>
        [...document.querySelectorAll(".sidebar-dock [data-section-id] > header .sidebar-dock-name")]
          .map((label) => label.textContent)
          .join() === names,
      expected.join(),
      { timeout: 5_000 },
    )
    .catch(() => undefined);
  const view = await viewOrder(page);
  const sent = edits.map((edit) => `${edit.serverId}:${edit.type}`);
  report.steps.push({ name, view, edits: sent });
  assert.deepEqual(view, expected, name);
  assert.deepEqual(sent, expectedEdits, name);
  process.stdout.write(`- ${name}\n`);
}

try {
  await page.route("http://fixture.local/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body></body></html>' }),
  );
  await page.exposeFunction("readLayouts", () =>
    Object.fromEntries([...stores].map(([serverId, store]) => [serverId, store.getSnapshot()])),
  );
  await page.exposeFunction("mutateServer", mutateServer);
  await step("the first list has the machines one after the other", () => open(), Object.values(MACHINES).flat(), []);
  await page.screenshot({ path: resolve(out, "before.png") });
  await step(
    "a folder goes between two folders of another machine",
    () => drag("Research", "Home", { heading: 0.9 }, "during"),
    ["Home", "Research", "Writing", "Clients", "Archive", "Ops"],
    // Research now shows before Clients, so its own machine gets that order too.
    ["vps:nest"],
  );
  assert.deepEqual(serverOrder("vps"), ["Research", "Clients"]);
  await step(
    "a folder dropped on the bots of another folder goes beside it",
    () => drag("Clients", "Home", { row: 0.8 }),
    ["Home", "Clients", "Research", "Writing", "Archive", "Ops"],
    ["vps:nest"],
  );
  await step(
    "a move that keeps the order of its own machine sends nothing",
    () => drag("Writing", "Ops", { row: 0.8 }),
    ["Home", "Clients", "Research", "Archive", "Ops", "Writing"],
    [],
  );
  await step(
    "a folder of a machine with flat folders moves to the top",
    () => drag("Ops", "Home", { heading: 0.1 }),
    ["Ops", "Home", "Clients", "Research", "Archive", "Writing"],
    ["old:move"],
  );
  assert.deepEqual(serverOrder("old"), ["Ops", "Archive"]);
  await page.screenshot({ path: resolve(out, "after.png") });
  await step(
    "the order stays after a reload",
    () => open(),
    ["Ops", "Home", "Clients", "Research", "Archive", "Writing"],
    [],
  );
  await step(
    "Move down in the menu steps over a folder of another machine",
    async () => {
      await openMenu(header("Ops"));
      await page.getByRole("menuitem", { name: "Move down" }).click();
    },
    ["Home", "Ops", "Clients", "Research", "Archive", "Writing"],
    [],
  );
  await step(
    "a drag while a machine is offline",
    async () => {
      await page.evaluate(() => window.setOffline("vps"));
      await header("Clients").waitFor({ state: "detached" });
      await drag("Writing", "Home", { heading: 0.1 });
    },
    ["Writing", "Home", "Ops", "Archive"],
    ["mac:nest"],
  );
  await step(
    "the folders of that machine come back to their place",
    () => page.evaluate(() => window.setOffline(null)),
    ["Writing", "Home", "Ops", "Clients", "Research", "Archive"],
    [],
  );
  await step(
    "a new order and a new folder from another device show here",
    async () => {
      const { sections } = storeOf("vps").getSnapshot();
      const id = (name: string) => sections.find((section) => section.name === name)?.id ?? "";
      const move: SidebarLayoutAction = {
        type: "nest",
        sectionId: id("Research"),
        parentId: null,
        beforeSectionId: id("Clients"),
      };
      await Effect.runPromise(storeOf("vps").mutate(move, agentIds));
      await Effect.runPromise(storeOf("vps").mutate({ type: "create", name: "Travel" }, agentIds));
      await page.evaluate(() => window.refreshLayouts());
    },
    ["Writing", "Home", "Ops", "Research", "Clients", "Travel", "Archive"],
    [],
  );
  await step(
    "a folder with the name of a folder on another machine shows as one",
    async () => {
      const create: SidebarLayoutAction = { type: "create", name: "home", agentId: "research" };
      await Effect.runPromise(storeOf("vps").mutate(create, agentIds));
      await page.evaluate(() => window.refreshLayouts());
      await botIn("Home", "research").waitFor();
    },
    ["Writing", "Home", "Ops", "Research", "Clients", "Travel", "Archive"],
    [],
  );
  assert.equal(await botIn("Home", "home").count(), 1);
  await page.screenshot({ path: resolve(out, "merged.png") });
  await step(
    "Rename changes the folder on both machines",
    async () => {
      await openMenu(header("Home"));
      await page.getByRole("menuitem", { name: "Rename" }).click();
      await page.locator(".sidebar-dock input").fill("Personal");
      await page.keyboard.press("Enter");
    },
    ["Writing", "Personal", "Ops", "Research", "Clients", "Travel", "Archive"],
    ["mac:rename", "vps:rename"],
  );
  await step(
    "a bot dropped in the folder stays on its machine, which gets the folder",
    async () => {
      await dragBot("archive", "Personal");
      await botIn("Personal", "archive").waitFor();
    },
    ["Writing", "Personal", "Ops", "Research", "Clients", "Travel", "Archive"],
    ["old:create"],
  );
  assert.ok(serverOrder("old").includes("Personal"));
  await step(
    "Move to does the same from the menu",
    async () => {
      await openMenu(page.locator('.sidebar-dock [data-chat-id$="home"]'));
      await page.getByRole("menuitem", { name: "Move to" }).hover();
      await page.getByRole("menuitem", { name: "Travel" }).click();
      await botIn("Travel", "home").waitFor();
    },
    ["Writing", "Personal", "Ops", "Research", "Clients", "Travel", "Archive"],
    ["mac:create"],
  );
  await step(
    "a drag moves the shared folder as one",
    async () => {
      await header("Personal").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await drag("Personal", "Travel", { heading: 0.9 });
    },
    ["Writing", "Ops", "Research", "Clients", "Travel", "Personal", "Archive"],
    // The folder is last on the VPS already, so the VPS gets nothing.
    ["mac:nest", "old:move"],
  );
  await step(
    "the shared folder keeps its place while its first machine is offline",
    () => page.evaluate(() => window.setOffline("mac")),
    ["Ops", "Research", "Clients", "Travel", "Personal", "Archive"],
    [],
  );
  await step(
    "and when that machine is back",
    () => page.evaluate(() => window.setOffline(null)),
    ["Writing", "Ops", "Research", "Clients", "Travel", "Personal", "Archive"],
    [],
  );
  await step(
    "Delete removes the folder on each machine",
    async () => {
      await openMenu(header("Personal"));
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("button", { name: "Delete" }).last().click();
    },
    ["Writing", "Ops", "Research", "Clients", "Travel", "Archive"],
    ["mac:delete", "vps:delete", "old:delete"],
  );
  await topStep(
    "No folder, Recent and Settled start after the folders",
    () => page.evaluate(() => window.showHelper()),
    ["Writing", "Ops", "Research", "Clients", "Travel", "Archive", "No folder", "Recent", "Settled"],
    [],
  );
  await topStep(
    "Recent goes to the top, and no server gets an edit",
    async () => {
      await header("Recent").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await drag("Recent", "Writing", { heading: 0.2 }, "recent-during");
    },
    ["Recent", "Writing", "Ops", "Research", "Clients", "Travel", "Archive", "No folder", "Settled"],
    [],
  );
  await page.screenshot({ path: resolve(out, "recent-top.png") });
  await topStep(
    "No folder goes between two folders",
    async () => {
      await header("No folder").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await drag("No folder", "Ops", { heading: 0.8 });
    },
    ["Recent", "Writing", "Ops", "No folder", "Research", "Clients", "Travel", "Archive", "Settled"],
    [],
  );
  await topStep(
    "a folder dropped on Recent goes over it, and its server gets the new order",
    async () => {
      await header("Clients").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await drag("Clients", "Recent", { heading: 0.2 });
    },
    ["Clients", "Recent", "Writing", "Ops", "No folder", "Research", "Travel", "Archive", "Settled"],
    ["vps:nest"],
  );
  await topStep(
    "a folder steps over a section that is no folder without an edit",
    async () => {
      await openMenu(header("Ops"));
      await page.getByRole("menuitem", { name: "Move down" }).click();
    },
    ["Clients", "Recent", "Writing", "No folder", "Ops", "Research", "Travel", "Archive", "Settled"],
    [],
  );
  await topStep(
    "Move up moves Settled",
    async () => {
      await openMenu(header("Settled"));
      await page.getByRole("menuitem", { name: "Move up" }).click();
    },
    ["Clients", "Recent", "Writing", "No folder", "Ops", "Research", "Travel", "Settled", "Archive"],
    [],
  );
  await topStep(
    "a bot dropped on No folder leaves its folder",
    async () => {
      await dragBot("clients", "No folder");
      await botIn("No folder", "clients").waitFor();
    },
    ["Clients", "Recent", "Writing", "No folder", "Ops", "Research", "Travel", "Settled", "Archive"],
    ["vps:move-agent"],
  );
  await topStep(
    "the whole order stays after a reload",
    () => open("Recent"),
    ["Clients", "Recent", "Writing", "No folder", "Ops", "Research", "Travel", "Settled", "Archive"],
    [],
  );
  await page.screenshot({ path: resolve(out, "sections-after.png") });
  report.passed = true;
} finally {
  await context.close();
  const video = await page.video()?.path();
  if (video) renameSync(video, resolve(out, "drag.webm"));
  await browser.close();
  await rm(profile, { recursive: true, force: true });
  writeFileSync(resolve(out, "report.json"), JSON.stringify(report, null, 2));
}
