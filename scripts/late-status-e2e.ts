// Checks that one late answer of a joined server does not hold its workspace or turn Send off.
//
// It drives the test client of this worktree's dev stack, which joins the dev host over WebRTC as a
// desktop app joins a VPS. The script changes one module on its way to the client window: for a set time,
// each `agent.getStatus` read of the joined server waits and then fails, as a read that the host answers
// too late does. All other reads go to the real host. The script reloads the window and checks that:
//   1. the agents show and the chat opens while no status came;
//   2. no "could not load" notice shows;
//   3. Send is enabled, and a message that is sent now is stored on the host once;
//   4. the status arrives on its own after the delay, with no user action.
//
// Run: bun scripts/late-status-e2e.ts [--label=after] [--chat=Chief]
// It needs a running stack: `OPENBOT_DEV_CLIENT_TRANSPORT=webrtc bun run dev:test-client`. It leaves the
// stack running and loads the unchanged window again at the end. Writes
// .openbot-build/late-status-e2e/<label>.json and <label>-*.png.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";
import { translateFor } from "@pokebots/i18n";
import { createOpenBotLogger } from "@pokebots/logging";
import { argument } from "./channel-e2e-support";
import { connectToDevApp } from "./dev-automation/cdp-client";
import { readDevInstanceRecords } from "./dev-automation/instance-registry";

// The page functions below run in the app window, where the preload bridge sets this.
declare global {
  interface Window {
    openbot: OpenBotDesktopApi;
    /** The status reads of the joined server, counted by the changed module. */
    lateStatusReads?: { failed: number; answered: number };
  }
}

const NAME = "late-status-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const logger = createOpenBotLogger(NAME);
const english = translateFor("en");
const chatName = argument("chat") ?? "Chief";
const label = argument("label") ?? "report";
assert.match(label, /^\w[\w.-]*$/, "--label takes a file name, not a path.");
/** Each status read fails after this time. The app's own limit is 15 seconds. */
const READ_FAILS_AFTER_MS = 3_000;
/** Status reads fail until this long after the window loads. */
const STATUS_LATE_MS = 20_000;
const TEXT = `late-status ${Date.now().toString(36)}`;

interface Check {
  name: string;
  passed: boolean;
  detail?: string;
}
const checks: Check[] = [];
function check(name: string, passed: boolean, detail?: string): void {
  checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
}

const ownRecord = (service: "app" | "test-client") => {
  const record = readDevInstanceRecords().find(
    (item) => resolve(item.projectRoot) === ROOT && item.service === service,
  );
  assert.ok(record, `No ${service} of this worktree runs. Start it with \`bun run dev:test-client\`.`);
  return record;
};
const connect = (service: "app" | "test-client") => {
  const record = ownRecord(service);
  return connectToDevApp(record.remoteDebuggingPort, logger, {
    expectedRendererPort: record.rendererPort,
    ownerPid: record.pid,
  });
};

mkdirSync(OUT, { recursive: true });
const client = await connect("test-client");
const host = await connect("app");
const page = client.page;
const MODULE = /\/src\/features\/servers\/servers-port\.ts/;
let error: string | null = null;
const times: Record<string, number> = {};
try {
  let changed = false;
  await page.route(MODULE, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/export (function serversPort\b|const serversPort\b)/, "$1");
    changed = body !== source;
    await route.fulfill({
      response,
      body: `${body}
const lateStartedAt = Date.now();
window.lateStatusReads = { failed: 0, answered: 0 };
function latePort() {
  const port = serversPort();
  const getStatus = async (serverId) => {
    if (serverId === "local" || Date.now() - lateStartedAt > ${STATUS_LATE_MS}) {
      const status = await port.agent.getStatus(serverId);
      if (serverId !== "local") window.lateStatusReads.answered += 1;
      return status;
    }
    await new Promise((done) => setTimeout(done, ${READ_FAILS_AFTER_MS}));
    window.lateStatusReads.failed += 1;
    throw new Error("The host took too long to answer.");
  };
  return { ...port, agent: { ...port.agent, getStatus } };
}
export { latePort as serversPort };
`,
    });
  });
  const startedAt = Date.now();
  await page.reload();
  const composer = page.locator('[role="textbox"][contenteditable]').first();
  const sendButton = page.getByRole("button", { name: english("composer.send.message") });
  await page
    .getByRole("button", { name: new RegExp(`^${chatName}[.,]`) })
    .first()
    .click({ timeout: 15_000 });
  await composer.waitFor({ timeout: 15_000 });
  assert.ok(changed, "The script did not find the function to change.");
  // Past the first failed read, when the load used to fail.
  await page.waitForFunction(() => (window.lateStatusReads?.failed ?? 0) > 0, undefined, { timeout: 15_000 });
  await composer.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(TEXT);
  times.typedAfterMs = Date.now() - startedAt;
  const reads = await page.evaluate(() => window.lateStatusReads);
  check("no status came yet", reads?.answered === 0 && reads.failed > 0, JSON.stringify(reads));
  const notice = await page.getByText(english("server.connection.failedDescription")).count();
  check("no load failure shows", notice === 0, `${notice} notices`);
  const enabled = await sendButton.isEnabled();
  check("Send is enabled while the status is late", enabled);
  await page.screenshot({ path: resolve(OUT, `${label}-1-late.png`) });
  await page.keyboard.press("Enter");
  const agentId = await host.page.evaluate(
    async (name) => (await window.openbot.agent.listAgents()).find((agent) => agent.name === name)?.id ?? null,
    chatName,
  );
  assert.ok(agentId, `The dev host has no agent named ${chatName}.`);
  const copies = () =>
    host.page.evaluate(
      async ([id, text]) =>
        (await window.openbot.agent.readConversation(id)).messages.filter(
          (message) => message.author === "user" && message.text === text,
        ).length,
      [agentId, TEXT] as const,
    );
  const deadline = startedAt + STATUS_LATE_MS;
  while (Date.now() < deadline && (await copies()) === 0) await new Promise((done) => setTimeout(done, 250));
  const early = await copies();
  if (early > 0) times.storedAfterMs = Date.now() - startedAt;
  const answered = (await page.evaluate(() => window.lateStatusReads))?.answered ?? 0;
  check("the host stored the message before the status came", early === 1 && answered === 0, `${early} copies`);
  // The status read repeats on its own.
  await page
    .waitForFunction(() => (window.lateStatusReads?.answered ?? 0) > 0, undefined, { timeout: 60_000 })
    .catch(() => undefined);
  times.statusAfterMs = Date.now() - startedAt;
  const later = (await page.evaluate(() => window.lateStatusReads))?.answered ?? 0;
  check("the app read the status again on its own", later > 0, `${later} answers`);
  await page
    .getByRole("textbox", { name: english("composer.placeholder.message", { name: chatName }) })
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const last = await copies();
  check("the host has one copy of the message", last === 1, `${last} copies`);
  await page.screenshot({ path: resolve(OUT, `${label}-2-status.png`) });
} catch (caught) {
  error = caught instanceof Error ? caught.message : String(caught);
  await page.screenshot({ path: resolve(OUT, `${label}-error.png`) }).catch(() => undefined);
} finally {
  await page.unroute(MODULE).catch(() => undefined);
  await page.reload().catch(() => undefined);
  await client.close();
  await host.close();
}
const passed = error === null && checks.length > 0 && checks.every((item) => item.passed);
const path = resolve(OUT, `${label}.json`);
writeFileSync(path, `${JSON.stringify({ label, passed, chat: chatName, times, checks, error }, null, 2)}\n`);
for (const item of checks)
  logger.info(`${item.passed ? "ok" : "FAIL"} ${item.name}${item.detail ? ` (${item.detail})` : ""}`);
logger.info(`${passed ? "Passed" : "Failed"}${error ? ` (${error})` : ""}. Wrote ${path}.`);
process.exitCode = passed ? 0 : 1;
