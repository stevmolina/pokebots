// Checks that one late answer of a joined server does not hold its workspace or turn Send off.
//
// It drives the test client of this worktree's dev stack, which joins the dev host over WebRTC as a
// desktop app joins a VPS. The script changes one module on its way to the client window: for a set time,
// each `agent.getStatus` read of the joined server waits and then fails, as a read that the host answers
// too late does. All other reads go to the real host. The script loads the window twice:
//   1. The status events of the host are held back too, so only a repeated read can give the status. The
//      chat opens while no status came, and the app asks again until the host answers.
//   2. A message goes out while no status came. No "could not load" notice shows, Send is enabled, and
//      the host stores the message once. The agent is ready at the end, from a repeated read or from the
//      status event that the host sends with the turn.
//
// Run: bun scripts/late-status-e2e.ts [--label=after] [--chat=Chief]
// It needs a running stack: `OPENBOT_DEV_CLIENT_TRANSPORT=webrtc bun run dev:test-client`. It leaves the
// stack running and loads the unchanged window again at the end. Writes
// .openbot-build/late-status-e2e/<label>.json and <label>-*.png.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";
import { translateFor } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import { argument } from "./channel-e2e-support";
import { connectToDevApp } from "./dev-automation/cdp-client";
import { readDevInstanceRecords } from "./dev-automation/instance-registry";

// The page functions below run in the app window, where the preload bridge sets this.
declare global {
  interface Window {
    pokebots: PokebotsDesktopApi;
    /** The status reads of the joined server, counted by the changed module. */
    lateStatusReads?: { failed: number; answered: number };
  }
}

const NAME = "late-status-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const logger = createPokebotsLogger(NAME);
const english = translateFor("en");
const chatName = argument("chat") ?? "Chief";
const label = argument("label") ?? "report";
assert.match(label, /^\w[\w.-]*$/, "--label takes a file name, not a path.");
/** Each status read fails after this time. The app's own limit is 15 seconds. */
const READ_FAILS_AFTER_MS = 2_000;
/** Status reads fail until this long after the window loads, in the first and in the second load. */
const FIRST_LATE_MS = 4_000;
const SECOND_LATE_MS = 20_000;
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
const EVENTS_MODULE = /\/src\/features\/agents\/agent-event-bridge\.tsx/;
let error: string | null = null;
const times: Record<string, number> = {};
try {
  let changed = false;
  let lateMs = FIRST_LATE_MS;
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
    if (serverId === "local" || Date.now() - lateStartedAt > ${lateMs}) {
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
  let holdEvents = true;
  let eventsChanged = false;
  await page.route(EVENTS_MODULE, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = holdEvents ? source.replace("applyAgentStatus(event.status)", "void event.status") : source;
    if (holdEvents) eventsChanged = body !== source;
    await route.fulfill({ response, body });
  });
  const composer = page.locator('[role="textbox"][contenteditable]').first();
  const sendButton = page.getByRole("button", { name: english("composer.send.message") });
  // The + menu needs a ready agent, so it tells when the app has the status.
  const addButton = page.getByRole("button", { name: english("composer.add.label") });
  const agentReady = () =>
    addButton
      .click({ trial: true, timeout: 40_000 })
      .then(() => true)
      .catch(() => false);
  const openChat = async () => {
    await page.reload();
    await page
      .getByRole("button", { name: new RegExp(`^${chatName}[.,]`) })
      .first()
      .click({ timeout: 15_000 });
    await composer.waitFor({ timeout: 15_000 });
    // Past the first failed read, when the load used to fail.
    await page.waitForFunction(() => (window.lateStatusReads?.failed ?? 0) > 0, undefined, { timeout: 15_000 });
  };

  // 1. Only a repeated read can give the status.
  await openChat();
  assert.ok(changed && eventsChanged, "The script did not find the code to change.");
  check("the chat opens with no status", await addButton.isDisabled());
  await page
    .waitForFunction(() => (window.lateStatusReads?.answered ?? 0) > 0, undefined, { timeout: 30_000 })
    .catch(() => undefined);
  const repeated = await page.evaluate(() => window.lateStatusReads);
  check("the app read the status again on its own", (repeated?.answered ?? 0) > 0, JSON.stringify(repeated));
  check("the agent is ready after the late answer", await agentReady());

  // 2. A message goes out while no status came.
  lateMs = SECOND_LATE_MS;
  holdEvents = false;
  const startedAt = Date.now();
  await openChat();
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
    async (name) => (await window.pokebots.agent.listAgents()).find((agent) => agent.name === name)?.id ?? null,
    chatName,
  );
  assert.ok(agentId, `The dev host has no agent named ${chatName}.`);
  const copies = () =>
    host.page.evaluate(
      async ([id, text]) =>
        (await window.pokebots.agent.readConversation(id)).messages.filter(
          (message) => message.author === "user" && message.text === text,
        ).length,
      [agentId, TEXT] as const,
    );
  const deadline = startedAt + SECOND_LATE_MS;
  while (Date.now() < deadline && (await copies()) === 0) await new Promise((done) => setTimeout(done, 250));
  const early = await copies();
  if (early > 0) times.storedAfterMs = Date.now() - startedAt;
  const answered = (await page.evaluate(() => window.lateStatusReads))?.answered ?? 0;
  check("the host stored the message before the status came", early === 1 && answered === 0, `${early} copies`);
  check("the agent is ready at the end", await agentReady());
  times.readyAfterMs = Date.now() - startedAt;
  const last = await copies();
  check("the host has one copy of the message", last === 1, `${last} copies`);
  await page.screenshot({ path: resolve(OUT, `${label}-2-status.png`) });
} catch (caught) {
  error = caught instanceof Error ? caught.message : String(caught);
  await page.screenshot({ path: resolve(OUT, `${label}-error.png`) }).catch(() => undefined);
} finally {
  await page.unroute(MODULE).catch(() => undefined);
  await page.unroute(EVENTS_MODULE).catch(() => undefined);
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
