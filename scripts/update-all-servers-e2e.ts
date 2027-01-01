// Run with `bun run test:update-all-servers`. One click on Update all in the real app must reach every server that
// the user administers: one that this session thinks is up to date, one that it knows is out of date, one
// that cannot update, and one that is offline. The offline one gets the update when it is back, also after
// this app restarted into its own update. The button of one server starts the same restart. A retry and the restart of
// this app wait for idle agents, one click restarts a server one time, and the list says why a server is away.
// A host with `host-update-progress-v1` shows its step, percent and time left, also while it is away for the
// restart; an older host shows the phase only. The last part drives the real web client, at 390 px too.
// Writes a report and screenshots to
// `.openbot-build/update-all-servers-e2e/`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import type {
  HostUpdateProgress,
  HostUpdateStatus,
  ServerSummary,
  UpdateRestartRequest,
  UpdateStatus,
} from "@pokebots/contracts/ipc";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Page } from "playwright-core";
import { build } from "vite";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

const root = resolve(import.meta.dirname, "..");
const out = join(root, ".openbot-build/update-all-servers-e2e");
const apps = join(out, "app");
const OLD = "0.80.0";
const NEW = "0.81.0";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

interface Host {
  name: string;
  role: ServerSummary["role"];
  online: boolean;
  connection: number;
  status: HostUpdateStatus;
  /** What a check for a new version finds. */
  released: string;
  calls: string[];
  /** A host with `host-update-progress-v1` answers this; an older one has no progress. */
  progress?: HostUpdateProgress;
  /** The role of the user here no longer allows a start. */
  denies?: boolean;
  /** What the host said about its restart into an update. */
  hostRestart?: ServerSummary["hostRestart"];
}

function host(name: string, status: Partial<HostUpdateStatus>, fields: Partial<Host> = {}): Host {
  return {
    name,
    role: "owner",
    online: true,
    connection: 1,
    released: NEW,
    calls: [],
    status: {
      phase: "up-to-date",
      currentVersion: OLD,
      availableVersion: null,
      progress: null,
      errorCode: null,
      remoteUpdates: "allowed",
      autoDownload: true,
      autoInstall: false,
      restart: null,
      ...status,
    },
    ...fields,
  };
}

const step = (name: HostUpdateProgress["step"], percent: number | null = null): HostUpdateProgress => ({
  step: name,
  percent,
  restartSeconds: 90,
});
function freshHosts(): Record<string, Host> {
  return {
    // The last check of this host was before the release, so this session thinks it is up to date.
    missed: host("Personal", {}, { progress: step("download", 42) }),
    // A host from before `host-update-progress-v1`.
    known: host("Office", { phase: "available", availableVersion: NEW }),
    away: host("Depot", {}, { online: false, progress: step("backup") }),
    // Its release for servers is not out yet at the click.
    late: host("Lab", {}, { released: OLD }),
    blocked: host("Studio", { remoteUpdates: "disabled" }),
    denied: host("Lounge", { phase: "available", availableVersion: NEW }, { denies: true }),
    // The user is a member here, so Update all must not ask it.
    friend: host("Friends", {}, { role: "member" }),
  };
}
let hosts = freshHosts();
const appStatus: UpdateStatus = {
  phase: "ready",
  currentVersion: OLD,
  availableVersion: NEW,
  progress: 100,
  checkedAt: null,
  message: null,
  errorCode: null,
};
const order: string[] = [];

function servers(): ServerSummary[] {
  const base = {
    logoUrl: null,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
  } as const;
  return [
    {
      ...base,
      id: "local",
      name: "This Mac",
      kind: "local",
      state: "online",
      apiUrl: null,
      remoteDesktopAvailable: false,
      role: null,
      active: true,
    },
    ...Object.entries(hosts).map(
      ([id, entry]): ServerSummary => ({
        ...base,
        id,
        name: entry.name,
        kind: "remote",
        state: entry.online ? "online" : "offline",
        apiUrl: `https://${id}.example.com`,
        remoteDesktopAvailable: false,
        role: entry.role,
        active: false,
        connectionSequence: entry.connection,
        hostRestart: entry.hostRestart ?? null,
        compatibility: entry.online
          ? {
              localAppVersion: OLD,
              hostAppVersion: OLD,
              localProtocol: { minimum: 9, maximum: 10 },
              hostProtocol: { minimum: 9, maximum: 10 },
              negotiatedProtocol: 10,
              capabilities: [
                "host-update-v1",
                "host-update-timed-v1",
                ...(entry.progress ? (["host-update-progress-v1"] as const) : []),
              ],
            }
          : null,
      }),
    ),
  ];
}

function callHost(call: "status" | "check" | "start", id: string, mode?: UpdateRestartRequest): HostUpdateStatus {
  const entry = hosts[id];
  if (!entry?.online) throw new Error("The server is offline.");
  if (call !== "status") {
    entry.calls.push(mode ? `${call}:${mode}` : call);
    order.push(`${id}:${call}`);
  }
  if (call === "check" && entry.status.phase === "up-to-date" && entry.released !== entry.status.currentVersion)
    entry.status = { ...entry.status, phase: "available", availableVersion: entry.released };
  if (call === "start" && entry.denies) throw new Error("Administrator access is required.");
  if (call === "start")
    entry.status = {
      ...entry.status,
      phase: "ready",
      progress: 100,
      // As `RequestedUpdate`: a timed restart also reads `when-idle`, and only one that is held has a reason.
      restart: { requestedBy: "Ada", mode: "when-idle", waitingFor: mode === "when-idle" ? ["other"] : [] },
    };
  return structuredClone(entry.status);
}

function progressOf(id: string): HostUpdateProgress | null {
  const entry = hosts[id];
  if (!entry?.online) throw new Error("The server is offline.");
  return entry.progress ? { ...entry.progress } : null;
}

/** Builds one fixture page and serves it on a port of this computer. */
async function serve(fixture: string) {
  const app = join(apps, fixture);
  await build({
    configFile: false,
    root,
    logLevel: "error",
    publicDir: false,
    plugins: [
      solidPlugin({ performanceTracks: false }),
      tailwindcss({ optimize: false }),
      tailwindPropertyFallbackRemoval(),
    ],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    build: {
      outDir: app,
      target: "esnext",
      minify: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 10_000,
      cssCodeSplit: false,
      rollupOptions: {
        input: join(import.meta.dirname, fixture),
        output: { entryFileNames: "entry.js", assetFileNames: "assets/[name]-[hash][extname]" },
      },
      manifest: true,
    },
  });
  const manifest: Record<string, { file: string }> = JSON.parse(
    await readFile(join(app, ".vite/manifest.json"), "utf8"),
  );
  const css = Object.values(manifest).find((entry) => entry.file.endsWith(".css"))?.file;
  assert(css, "The build has no stylesheet.");
  const web = createServer(async (request, response) => {
    const path = normalize(new URL(request.url ?? "/", "http://localhost").pathname);
    const file = join(app, path);
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(
        `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/${css}"></head><body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`,
      );
    } else if (existsSync(file)) {
      response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
      response.end(await readFile(file));
    } else response.writeHead(404).end();
  });
  await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
  const address = web.address();
  assert(address && typeof address === "object");
  return { web, origin: `http://127.0.0.1:${address.port}` };
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const desktop = await serve("update-all-servers-fixture.tsx");
const webClient = await serve("update-all-servers-web-fixture.tsx");

const record = process.env.RECORD_VIDEO === "true";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const size = { width: 1280, height: 800 };
const context = await browser.newContext({
  viewport: size,
  colorScheme: "dark",
  ...(record ? { recordVideo: { dir: join(out, "video"), size } } : {}),
});
await context.exposeFunction("e2eServers", servers);
await context.exposeFunction("e2eHost", callHost);
await context.exposeFunction("e2eProgress", progressOf);
await context.exposeFunction("e2eAppStatus", () => appStatus);
await context.exposeFunction("e2eAppInstall", () => {
  order.push("app:install");
});
const page = await context.newPage();
page.setDefaultTimeout(60_000);
const pageErrors: string[] = [];
page.on("pageerror", (error) => pageErrors.push(error.message));

const checks: { name: string; detail: unknown }[] = [];
function check(name: string, run: () => unknown): void {
  const detail = run();
  checks.push({ name, detail });
  process.stdout.write(`ok - ${name}\n`);
}
const push = (target: Page) => target.evaluate("window.e2eServers().then(window.e2ePushServers)");
const row = (name: string) => page.locator(".sidebar-updates-row").filter({ hasText: name });
const rows = () =>
  page
    .locator(".sidebar-updates-row")
    .evaluateAll((items) =>
      Object.fromEntries(
        items.map((item) => [
          item.querySelector(".sidebar-updates-row-name")?.textContent?.trim() ?? "",
          item.getAttribute("data-state"),
        ]),
      ),
    );
const pause = () => (record ? page.waitForTimeout(1500) : Promise.resolve());
const shot = async (name: string) => {
  await page.screenshot({ path: join(out, `${name}.png`) });
  await pause();
};
/** Opens the Updates list with its server lines again, after a resize or a full-window notice. */
async function showList(target: Page): Promise<void> {
  const background = target.getByRole("button", { name: "Continue in background" });
  if (await background.isVisible()) await background.click();
  // Close first, so each width opens the list from the same state.
  const panel = target.locator(".sidebar-updates-panel");
  if (await panel.isVisible()) await target.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  const trigger = target.locator(".sidebar-footer-update").filter({ visible: true });
  // A phone width shows the chat; the footer is on the chat list behind it.
  if (!(await trigger.isVisible())) await target.getByRole("button", { name: /back/iu }).first().click();
  await trigger.click();
  await target.locator(".sidebar-updates-details-toggle").click();
  await target.locator(".sidebar-updates-row").first().waitFor();
}
/** The list at each width that the change must fit, in the dark and the light scheme. */
async function views(target: Page, name: string, widths: readonly number[]): Promise<void> {
  for (const width of widths)
    for (const scheme of ["dark", "light"] as const) {
      await target.setViewportSize({ width, height: width < 500 ? 844 : 800 });
      // The attribute that the app sets for its light palette.
      await target.evaluate(
        (value) => document.documentElement.setAttribute("data-pokebots-color-scheme", value),
        scheme,
      );
      await target.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await showList(target);
      await target.waitForTimeout(400);
      await target.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
    }
  await target.setViewportSize(size);
  await target.evaluate(() => document.documentElement.setAttribute("data-pokebots-color-scheme", "dark"));
  await target.emulateMedia({ colorScheme: "dark", reducedMotion: null });
  await showList(target);
}
const statusOf = (name: string) => row(name).locator(".sidebar-updates-row-status").innerText();
const openUpdates = () => page.locator(".sidebar-footer-update").click();
const openDetails = async () => {
  await openUpdates();
  await page.locator(".sidebar-updates-details-toggle").click();
};

try {
  await page.goto(desktop.origin);
  await openUpdates();
  const updateAll = page.locator(".sidebar-updates-primary-item");
  await updateAll.waitFor();
  const label = (await updateAll.innerText()).replace(/\s+/gu, " ");
  await shot("1-before");
  await views(page, "desktop-before", [960, 1440]);
  // Update all is on the first view of the list.
  await page.locator(".sidebar-updates-back").click();
  check("the button names each server that it asks, and not the server of a friend", () => {
    for (const name of ["Update all", "Personal", "Office", "Depot", "Studio", "Lab", "Lounge"])
      assert(label.includes(name), label);
    assert(!label.includes("Friends"), label);
    return label;
  });

  await updateAll.click();
  for (const [name, state] of [
    ["Personal", "updating"],
    ["Office", "updating"],
    ["Depot", "offline"],
    ["Studio", "refused"],
    ["Lounge", "denied"],
  ] as const)
    await page.locator(`.sidebar-updates-row[data-state="${state}"]`).filter({ hasText: name }).waitFor();
  await assertInstalled();
  const afterClick = await rows();
  const reason = (await row("Studio").locator(".sidebar-updates-row-status").getAttribute("title")) ?? "";
  await shot("2-after-click");
  await page.getByText("Downloading 42%").first().waitFor();
  await views(page, "desktop-during", [960, 1440]);
  const phaseOnly = await statusOf("Office");
  const downloading = await statusOf("Personal");
  const refusals = [await statusOf("Studio"), await statusOf("Lounge")];
  assert(hosts.missed);
  hosts.missed.progress = step("backup");
  await row("Personal").getByText("Backing up").waitFor();
  check("a host with the capability shows its step and percent, an older one the phase only", () => {
    assert.match(downloading, /Downloading 42%/u);
    assert.equal(phaseOnly, "Updating");
    assert.deepEqual(refusals, ["Cannot update", "No permission"]);
    return { downloading, later: "Backing up", phaseOnly, refusals };
  });
  check("the server that this session thought up to date is checked and starts with the timed restart", () => {
    assert.deepEqual(hosts.missed?.calls, ["check", "start:timed"]);
    assert.deepEqual(hosts.known?.calls, ["start:timed"]);
    return { missed: hosts.missed?.calls, known: hosts.known?.calls };
  });
  check("each server has a line with its result, and a refusal says why", () => {
    assert(reason.length > 0);
    return { afterClick, reason };
  });
  check("the server of a friend and the server that refuses get no start", () => {
    assert.deepEqual(hosts.friend?.calls, []);
    assert.deepEqual(hosts.blocked?.calls, []);
    return null;
  });
  check("the app installs its own update after the servers got the request", () => {
    const install = order.indexOf("app:install");
    assert(install > order.indexOf("missed:start") && install > order.indexOf("known:start"), order.join(", "));
    return order.slice();
  });

  // The app restarted into its new version while Depot was still offline.
  appStatus.phase = "up-to-date";
  appStatus.currentVersion = NEW;
  appStatus.availableVersion = null;
  await page.reload();
  await openDetails();
  await page.locator('.sidebar-updates-row[data-state="offline"]').filter({ hasText: "Depot" }).waitFor();
  await page.locator('.sidebar-updates-row[data-state="refused"]').filter({ hasText: "Studio" }).waitFor();
  const afterRestart = await rows();
  await shot("3-app-restarted");
  check("after the app restarts, the offline server still waits and the running ones are followed", () => {
    assert.equal(afterRestart.Depot, "offline");
    // The refusal showed for a moment only before the restart.
    assert.equal(afterRestart.Studio, "refused");
    assert.equal(afterRestart.Personal, "updating");
    assert.equal(afterRestart.Office, "updating");
    assert.deepEqual(hosts.away?.calls, []);
    return afterRestart;
  });

  // The host of Depot said that it restarts into an update, and then it cannot be reached.
  assert(hosts.away);
  hosts.away.hostRestart = { state: "restarting", version: NEW };
  await push(page);
  await page.waitForTimeout(500);
  await shot("3b-server-restarting");
  await page.locator('.sidebar-updates-row[data-state="restarting"]').filter({ hasText: "Depot" }).waitFor();
  const restartingText = await row("Depot").locator(".sidebar-updates-row-status").innerText();
  delete hosts.away.hostRestart;
  await push(page);
  await page.locator('.sidebar-updates-row[data-state="offline"]').filter({ hasText: "Depot" }).waitFor();
  const offlineText = await row("Depot").locator(".sidebar-updates-row-status").innerText();
  check("an away server says whether it restarts into an update or cannot be reached", () => {
    assert.match(restartingText, /Restarting to update/u);
    assert.match(offlineText, /reach it now/u);
    return { restartingText, offlineText };
  });

  assert(hosts.late);
  const lateCalls = hosts.late.calls.length;
  assert(!hosts.late.calls.some((call) => call.startsWith("start")));
  // Another path, such as the night install, updated Lab, and a newer release is out again.
  hosts.late.status = { ...hosts.late.status, phase: "available", currentVersion: NEW, availableVersion: "0.82.0" };
  hosts.late.connection += 1;
  hosts.away.online = true;
  hosts.away.connection += 1;
  await push(page);
  await page.locator('.sidebar-updates-row[data-state="updating"]').filter({ hasText: "Depot" }).waitFor();
  await shot("4-server-back");
  await page.waitForFunction(
    () => !(window.localStorage.getItem("pokebots:pending-server-updates:v1") ?? "").includes('"late"'),
  );
  check("one click restarts a server one time: a server that updated since gets no second restart", () => {
    assert.equal(hosts.late?.calls.length, lateCalls);
    return hosts.late?.calls;
  });
  check("the server gets the update when it is back, with no click, and waits for idle agents", () => {
    assert.deepEqual(hosts.away?.calls, ["check", "start:when-idle"]);
    assert.deepEqual(hosts.missed?.calls, ["check", "start:timed"]);
    return hosts.away?.calls;
  });

  // Closing the notices must not stop the list from following the updates.
  const notices = page.locator("[data-sonner-toast]");
  await notices.first().waitFor();
  const closed = await notices.count();
  for (let left = closed; left > 0; left = await notices.count()) {
    await notices.last().locator("[data-close-button]").dispatchEvent("click");
    await page.waitForFunction((count) => document.querySelectorAll("[data-sonner-toast]").length < count, left);
  }

  // The three servers restart into the new version.
  for (const id of ["missed", "known", "away"]) {
    const entry = hosts[id];
    assert(entry);
    entry.online = false;
  }
  await push(page);
  await pause();
  await page.locator('.sidebar-updates-row[data-state="restarting"]').filter({ hasText: "Office" }).waitFor();
  const whileDown = await rows();
  const downText = { Personal: await statusOf("Personal"), Office: await statusOf("Office") };
  await views(page, "desktop-restarting", [960, 1440]);
  check("a server that restarts keeps its line, also after the user closed its notice", () => {
    for (const name of ["Personal", "Office", "Depot"]) assert.equal(whileDown[name], "restarting");
    assert(closed > 0);
    return { whileDown, closed };
  });
  check("an away server keeps the time left that its host gave", () => {
    assert.match(downText.Personal, /Restarting, about \d+ s left/u);
    assert.match(downText.Office, /Restarting to update/u);
    return downText;
  });
  for (const id of ["missed", "known", "away"]) {
    const entry = hosts[id];
    assert(entry);
    entry.online = true;
    entry.connection += 1;
    entry.status = { ...entry.status, phase: "up-to-date", currentVersion: NEW, availableVersion: null, restart: null };
  }
  await push(page);
  for (const name of ["Personal", "Office", "Depot"])
    await page.locator('.sidebar-updates-row[data-state="updated"]').filter({ hasText: name }).waitFor();
  await shot("5-updated");
  await views(page, "desktop-updated", [960, 1440]);
  const stored = await page.evaluate(() => window.localStorage.getItem("pokebots:pending-server-updates:v1"));
  check("each server shows that it updated, and no request is left", () => {
    assert.equal(stored, "{}");
    return stored;
  });
  // The next version: the button of one server, not Update all.
  assert(hosts.known);
  hosts.known.calls = [];
  hosts.known.status = { ...hosts.known.status, phase: "available", availableVersion: "0.82.0" };
  await page.reload();
  await openDetails();
  await page.locator('.sidebar-updates-row[data-state="available"]').filter({ hasText: "Office" }).waitFor();
  await row("Office").getByRole("button").click();
  await page.locator('.sidebar-updates-row[data-state="updating"]').filter({ hasText: "Office" }).waitFor();
  const questions = await page.locator('[role="alertdialog"]').count();
  await shot("6-one-server");
  check("the button of one server starts the timed restart with no question", () => {
    assert.deepEqual(hosts.known?.calls, ["start:timed"]);
    assert.equal(questions, 0);
    return hosts.known?.calls;
  });
  // The user restarts this app into its own update, with no click on a server.
  assert(hosts.missed);
  hosts.missed.calls = [];
  hosts.missed.released = "0.82.0";
  hosts.missed.progress = step(null);
  appStatus.phase = "ready";
  appStatus.availableVersion = "0.82.0";
  order.length = 0;
  await page.reload();
  await openDetails();
  await page.locator(".sidebar-updates-row").filter({ hasText: "Pokebots" }).getByRole("button").click();
  await assertInstalled();
  check("the restart of this app asks a server to update when its agents are idle", () => {
    assert.deepEqual(hosts.missed?.calls, ["check", "start:when-idle"]);
    return hosts.missed?.calls;
  });
  // The host holds that update for a quiet time. Nothing runs, so the list must not say "Updating".
  await page.locator('.sidebar-updates-row[data-state="scheduled"]').filter({ hasText: "Personal" }).waitFor();
  const held = await statusOf("Personal");
  const spinning = await row("Personal")
    .locator(".sidebar-updates-row-end svg, .sidebar-updates-row-end [aria-hidden]")
    .count();
  await shot("7-scheduled");
  await views(page, "desktop-scheduled", [960, 1440]);
  await row("Personal")
    .getByRole("button", { name: /update/iu })
    .click();
  await page.locator('.sidebar-updates-row[data-state="updating"]').filter({ hasText: "Personal" }).waitFor();
  await shot("8-started-now");
  check("a server that only waits says so, with no spinner, and its button starts the update now", () => {
    assert.equal(held, "Waiting to install");
    assert.equal(spinning, 0);
    assert.deepEqual(hosts.missed?.calls, ["check", "start:when-idle", "start:timed"]);
    return { held, calls: hosts.missed?.calls };
  });
  await webClientChecks();
  check("the page has no error", () => {
    assert.deepEqual(pageErrors, []);
    return null;
  });
} catch (error) {
  await page.screenshot({ path: join(out, "failure.png") }).catch(() => undefined);
  process.stderr.write(`${JSON.stringify({ order, pageErrors, rows: await rows().catch(() => null) })}\n`);
  throw error;
} finally {
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ checks, order }, null, 2)}\n`);
  await context.close();
  await browser.close();
  desktop.web.close();
  webClient.web.close();
  rmSync(apps, { recursive: true, force: true });
}

/**
 * The web client with the same servers: Personal is the opened one. It asks a server that it did not know to
 * be out of date, follows the servers that it did not open, and keeps the time left while one is away.
 */
async function webClientChecks(): Promise<void> {
  hosts = freshHosts();
  const web = await context.newPage();
  web.setDefaultTimeout(60_000);
  web.on("pageerror", (error) => pageErrors.push(error.message));
  await web.setViewportSize(size);
  await web.goto(webClient.origin);
  const line = (name: string) => web.locator(".sidebar-updates-row").filter({ hasText: name });
  const state = (name: string, value: string) =>
    web.locator(`.sidebar-updates-row[data-state="${value}"]`).filter({ hasText: name }).waitFor();
  const text = (name: string) => line(name).locator(".sidebar-updates-row-status").innerText();
  try {
    await web.locator(".sidebar-footer-update").filter({ visible: true }).click();
    await web.locator(".sidebar-updates-primary-item").waitFor();
    await showList(web);
    await views(web, "web-before", [390, 960]);
    await web.locator(".sidebar-updates-back").click();
    await web.locator(".sidebar-updates-primary-item").click();
    for (const [name, value] of [
      ["Personal", "updating"],
      ["Office", "updating"],
      ["Depot", "offline"],
      ["Studio", "refused"],
      ["Lounge", "denied"],
    ] as const)
      await state(name, value);
    await line("Personal").getByText("Downloading 42%").waitFor();
    const during = { Personal: await text("Personal"), Office: await text("Office") };
    await views(web, "web-during", [390, 960]);
    check("web: Update all asks each server, also one whose update was not known", () => {
      assert.deepEqual(hosts.missed?.calls, ["check", "start:timed"]);
      assert.deepEqual(hosts.known?.calls, ["start:timed"]);
      assert.deepEqual(hosts.friend?.calls, []);
      assert.equal(during.Office, "Updating");
      return during;
    });

    // Office, which this tab did not open, goes away for its restart. Personal, with a time, does too.
    for (const id of ["missed", "known"]) {
      const entry = hosts[id];
      assert(entry);
      entry.online = false;
    }
    await web.evaluate("window.e2ePushHosts()");
    await state("Office", "restarting");
    await state("Personal", "restarting");
    const down = { Personal: await text("Personal"), Office: await text("Office") };
    await views(web, "web-restarting", [390, 960]);
    check("web: an away server says that it restarts, with the time left when its host gave one", () => {
      assert.match(down.Personal, /Restarting, about \d+ s left/u);
      assert.match(down.Office, /Restarting to update/u);
      return down;
    });
    for (const id of ["missed", "known"]) {
      const entry = hosts[id];
      assert(entry);
      entry.online = true;
      entry.status = {
        ...entry.status,
        phase: "up-to-date",
        currentVersion: NEW,
        availableVersion: null,
        restart: null,
      };
    }
    await web.evaluate("window.e2ePushHosts()");
    await state("Office", "updated");
    await state("Personal", "updated");
    await views(web, "web-updated", [390, 960]);
    check("web: each server shows that it updated", () => ({ Personal: "updated", Office: "updated" }));

    // Another client asked Office for the next version, and its host holds it for a quiet time.
    assert(hosts.known);
    hosts.known.calls = [];
    hosts.known.status = {
      ...hosts.known.status,
      phase: "ready",
      availableVersion: "0.82.0",
      restart: { requestedBy: "Ada", mode: "when-idle", waitingFor: ["other"] },
    };
    await web.reload();
    await web.locator(".sidebar-footer-update").filter({ visible: true }).click();
    await showList(web);
    await state("Office", "scheduled");
    const held = await text("Office");
    await views(web, "web-scheduled", [390, 960]);
    await line("Office").getByRole("button").click();
    await state("Office", "updating");
    check("web: a server that only waits says so, and its button starts the update now", () => {
      assert.equal(held, "Waiting to install");
      assert.deepEqual(hosts.known?.calls, ["start:timed"]);
      return { held, calls: hosts.known?.calls };
    });
  } catch (error) {
    await web.screenshot({ path: join(out, "web-failure.png") }).catch(() => undefined);
    throw error;
  }
}

async function assertInstalled(): Promise<void> {
  const limit = Date.now() + 15_000;
  while (!order.includes("app:install")) {
    assert(Date.now() < limit, "The app did not install its update.");
    await page.waitForTimeout(100);
  }
}
