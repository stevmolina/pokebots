// Run with `bun run test:update-all-servers`. One click on Update all in the real app must reach every server that
// the user administers: one that this session thinks is up to date, one that it knows is out of date, one
// that cannot update, and one that is offline. The offline one gets the update when it is back, also after
// this app restarted into its own update. The button of one server starts the same restart. A retry and the restart of
// this app wait for idle agents, one click restarts a server one time, and the list says why a server is away.
// Writes a report and screenshots to
// `.openbot-build/update-all-servers-e2e/`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import type { HostUpdateStatus, ServerSummary, UpdateRestartRequest, UpdateStatus } from "@pokebots/contracts/ipc";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Page } from "playwright-core";
import { build } from "vite";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

const root = resolve(import.meta.dirname, "..");
const out = join(root, ".openbot-build/update-all-servers-e2e");
const app = join(out, "app");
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

const hosts: Record<string, Host> = {
  // The last check of this host was before the release, so this session thinks it is up to date.
  missed: host("Personal", {}),
  known: host("Office", { phase: "available", availableVersion: NEW }),
  away: host("Depot", {}, { online: false }),
  // Its release for servers is not out yet at the click.
  late: host("Lab", {}, { released: OLD }),
  blocked: host("Studio", { remoteUpdates: "disabled" }),
  // The user is a member here, so Update all must not ask it.
  friend: host("Friends", {}, { role: "member" }),
};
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
              capabilities: ["host-update-v1", "host-update-timed-v1"],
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
  if (call === "start")
    entry.status = {
      ...entry.status,
      phase: "ready",
      progress: 100,
      restart: { requestedBy: "Ada", mode: "when-idle", waitingFor: ["agent-turn"] },
    };
  return structuredClone(entry.status);
}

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
      input: join(import.meta.dirname, "update-all-servers-fixture.tsx"),
      output: { entryFileNames: "entry.js", assetFileNames: "assets/[name]-[hash][extname]" },
    },
    manifest: true,
  },
});
const manifest: Record<string, { file: string }> = JSON.parse(await readFile(join(app, ".vite/manifest.json"), "utf8"));
const css = Object.values(manifest).find((entry) => entry.file.endsWith(".css"))?.file;
assert(css, "The build has no stylesheet.");

const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const web = createServer(async (request, response) => {
  const path = normalize(new URL(request.url ?? "/", "http://localhost").pathname);
  const file = join(app, path);
  if (path === "/") {
    response.setHeader("content-type", "text/html");
    response.end(
      `<!doctype html><html lang="en"><head><meta name="color-scheme" content="dark"><link rel="stylesheet" href="/${css}"></head><body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`,
    );
  } else if (existsSync(file)) {
    response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    response.end(await readFile(file));
  } else response.writeHead(404).end();
});
await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
const address = web.address();
assert(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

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
const page = await context.newPage();
page.setDefaultTimeout(20_000);
const pageErrors: string[] = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
await page.exposeFunction("e2eServers", servers);
await page.exposeFunction("e2eHost", callHost);
await page.exposeFunction("e2eAppStatus", () => appStatus);
await page.exposeFunction("e2eAppInstall", () => {
  order.push("app:install");
});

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
const openUpdates = () => page.locator(".sidebar-footer-update").click();
const openDetails = async () => {
  await openUpdates();
  await page.locator(".sidebar-updates-details-toggle").click();
};

try {
  await page.goto(origin);
  await openUpdates();
  const updateAll = page.locator(".sidebar-updates-primary-item");
  await updateAll.waitFor();
  const label = (await updateAll.innerText()).replace(/\s+/gu, " ");
  await shot("1-before");
  check("the button names each server that it asks, and not the server of a friend", () => {
    for (const name of ["Update all", "Personal", "Office", "Depot", "Studio", "Lab"])
      assert(label.includes(name), label);
    assert(!label.includes("Friends"), label);
    return label;
  });

  await updateAll.click();
  for (const [name, state] of [
    ["Personal", "updating"],
    ["Office", "updating"],
    ["Depot", "offline"],
    ["Studio", "failed"],
  ] as const)
    await page.locator(`.sidebar-updates-row[data-state="${state}"]`).filter({ hasText: name }).waitFor();
  await assertInstalled();
  const afterClick = await rows();
  const reason = (await row("Studio").locator(".sidebar-updates-row-status").getAttribute("title")) ?? "";
  await shot("2-after-click");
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
  await page.locator('.sidebar-updates-row[data-state="failed"]').filter({ hasText: "Studio" }).waitFor();
  const afterRestart = await rows();
  await shot("3-app-restarted");
  check("after the app restarts, the offline server still waits and the running ones are followed", () => {
    assert.equal(afterRestart.Depot, "offline");
    // The refusal showed for a moment only before the restart.
    assert.equal(afterRestart.Studio, "failed");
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
  const whileDown = await rows();
  check("a server that restarts keeps its line, also after the user closed its notice", () => {
    for (const name of ["Personal", "Office", "Depot"]) assert.equal(whileDown[name], "updating");
    assert(closed > 0);
    return { whileDown, closed };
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
  web.close();
  rmSync(app, { recursive: true, force: true });
}

async function assertInstalled(): Promise<void> {
  const limit = Date.now() + 15_000;
  while (!order.includes("app:install")) {
    assert(Date.now() < limit, "The app did not install its update.");
    await page.waitForTimeout(100);
  }
}
