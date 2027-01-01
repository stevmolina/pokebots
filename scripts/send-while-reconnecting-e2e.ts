// Checks that a message typed while a joined server is slow or gone is accepted, kept, and sent once.
//
// The script starts this worktree's dev stack with `OPENBOT_DEV_CLIENT_TRANSPORT=webrtc`: the test
// client joins the dev host over WebRTC through the local Signal service, as a desktop app joins a VPS.
// With a chat of the dev host open in the client, the script stops the dev host with SIGSTOP (and its
// child processes, by PID). That is a slow host: the process lives, and it answers nothing. When the
// client shows the host as not online, the script:
//   1. checks that the empty box says "Reconnecting to <server>", types a message with real key events,
//      checks that the notice shows and that Send is enabled, and presses Enter;
//   2. checks that the box is empty and the chat shows the message as waiting for the server;
//   3. does the same for a second message;
//   4. continues the host (SIGCONT), waits for the client to be online, and reads the chat on the host.
// It passes when the host stored each message once, in the order typed, and no waiting row is left.
// A SIGCONT always runs, also when a step fails.
//
// Run: bun scripts/send-while-reconnecting-e2e.ts [--chat=Chief] [--label=after] [--timeout=300] [--keep] [--attach]
// `--label` names the report and the screenshots. `--keep` leaves the stack running; stop it with
// `bun run dev:stop`. `--attach` drives a stack of this worktree that already runs (started with
// `OPENBOT_DEV_CLIENT_TRANSPORT=webrtc bun run dev:test-client`), reloads the client window, and leaves
// the stack running. The first start of a stack can take more than 6 minutes on a busy computer. Writes .openbot-build/send-while-reconnecting-e2e/<label>.json and <label>-*.png.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { delimiter, dirname, resolve } from "node:path";
import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";
import { translateFor } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import type { Page } from "playwright-core";
import { argument } from "./channel-e2e-support";
import { type AutomationSession, connectToDevApp } from "./dev-automation/cdp-client";
import { type DevInstanceRecord, readDevInstanceRecords } from "./dev-automation/instance-registry";

// The page functions below run in the app window, where the preload bridge sets this.
declare global {
  interface Window {
    pokebots: PokebotsDesktopApi;
  }
}

const NAME = "send-while-reconnecting-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const logger = createPokebotsLogger(NAME);
const english = translateFor("en");
const chatName = argument("chat") ?? "Chief";
const label = argument("label") ?? "report";
assert.match(label, /^\w[\w.-]*$/, "--label takes a file name, not a path.");
const timeoutSeconds = Number(argument("timeout") ?? "300");
assert.ok(Number.isFinite(timeoutSeconds) && timeoutSeconds > 0, "--timeout takes a number of seconds.");
const attach = process.argv.includes("--attach");
const keep = attach || process.argv.includes("--keep");
// Bounds on failure only: the first start of a dev stack builds the app and seeds a profile.
const STACK_DEADLINE_MS = 12 * 60_000;
const POLL_MS = 250;
/** The client needs this long at most to see that a stopped host is gone. */
const OFFLINE_DEADLINE_MS = 3 * 60_000;
const STAMP = Date.now().toString(36);
const MESSAGES = [`wait-one ${STAMP}`, `wait-two ${STAMP}`] as const;

interface Check {
  name: string;
  passed: boolean;
  detail?: string;
}

interface Report {
  label: string;
  startedAt: string;
  passed: boolean;
  chat: string;
  messages: readonly string[];
  /** Epoch milliseconds of each step. */
  times: {
    hostStopped?: number;
    clientNotOnline?: number;
    firstSent?: number;
    secondSent?: number;
    hostContinued?: number;
    clientOnline?: number;
  };
  /** What the client showed after each Enter. */
  afterEnter: { text: string; sendEnabledBeforeEnter: boolean; composerAfter: string; rows: string[] }[];
  hostMessages?: { text: string; count: number }[];
  checks: Check[];
  screenshots: string[];
  error?: string;
}

const report: Report = {
  label,
  startedAt: new Date().toISOString(),
  passed: false,
  chat: chatName,
  messages: MESSAGES,
  times: {},
  afterEnter: [],
  checks: [],
  screenshots: [],
};

const wait = (milliseconds: number) => new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));

async function until<T>(what: string, deadlineMs: number, read: () => Promise<T | null | undefined>): Promise<T> {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    const value = await read().catch(() => null);
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await wait(POLL_MS);
  }
}

function check(name: string, passed: boolean, detail?: string): void {
  report.checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
}

const ownRecords = () => readDevInstanceRecords().filter((record) => resolve(record.projectRoot) === ROOT);
const ownRecord = (service: DevInstanceRecord["service"]) => ownRecords().find((record) => record.service === service);

function connect(record: DevInstanceRecord): Promise<AutomationSession> {
  return connectToDevApp(record.remoteDebuggingPort, logger, {
    expectedRendererPort: record.rendererPort,
    ownerPid: record.pid,
  });
}

/** The PIDs below `pid`, found by parent PID. The script names each one: it never matches a process by pattern. */
function descendants(pid: number): number[] {
  let children: number[] = [];
  try {
    children = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" })
      .split("\n")
      .map(Number)
      .filter((value) => Number.isInteger(value) && value > 0);
  } catch {
    // pgrep exits non-zero when the process has no child.
  }
  return [...children, ...children.flatMap(descendants)];
}

/** Sends `signal` to each PID. A process that is gone is not an error. */
function signalAll(pids: readonly number[], signal: "SIGSTOP" | "SIGCONT"): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // The process ended.
    }
  }
}

async function hostState(client: Page, serverId: string): Promise<string | null> {
  const servers = await client.evaluate(() => window.pokebots.servers.list());
  return servers.find((server) => server.id === serverId)?.state ?? null;
}

async function shot(page: Page, name: string): Promise<void> {
  const path = resolve(OUT, `${label}-${name}.png`);
  await page.screenshot({ path });
  report.screenshots.push(path);
}

mkdirSync(OUT, { recursive: true });
if (attach) {
  assert.ok(ownRecord("app") && ownRecord("test-client"), "--attach needs a running dev stack of this worktree.");
  logger.info("Attached to the dev stack of this worktree.");
} else {
  assert.equal(ownRecords().length, 0, "A dev stack of this worktree already runs. Stop it with `bun run dev:stop`.");
  const stackLog = openSync(resolve(OUT, `${label}-stack.log`), "w");
  const stack = spawn(process.execPath, ["scripts/dev-services.ts", "test-client"], {
    cwd: ROOT,
    // The Bun that runs this script goes first on the path: a shell can find another Bun first.
    env: {
      ...process.env,
      PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter),
      OPENBOT_DEV_CLIENT_TRANSPORT: "webrtc",
    },
    stdio: ["ignore", stackLog, stackLog],
    detached: true,
  });
  stack.unref();
  logger.info(`Started the dev stack (supervisor ${stack.pid}). Its output is in ${label}-stack.log.`);
}

let clientSession: AutomationSession | null = null;
let hostSession: AutomationSession | null = null;
let stopped: number[] = [];
try {
  const [host, client] = await until("the host and the test client to start", STACK_DEADLINE_MS, async () => {
    const app = ownRecord("app");
    const testClient = ownRecord("test-client");
    return app && testClient ? ([app, testClient] as const) : null;
  });
  clientSession = await until("the test client's window", STACK_DEADLINE_MS, () => connect(client));
  const page = clientSession.page;
  // A window that was open before the script loads the code of this run.
  if (attach) await page.reload();
  const server = await until("the test client to show the host online", STACK_DEADLINE_MS, async () => {
    const servers = await page.evaluate(() => window.pokebots.servers.list());
    return servers.find((item) => item.kind === "remote" && item.state === "online");
  });
  if (!server.active) await page.evaluate((id) => window.pokebots.servers.select(id), server.id);
  logger.info("The test client shows the host online over WebRTC.");

  // 1. Open the chat. It is ready: its composer is named after the agent.
  const chatButton = page.getByRole("button", { name: new RegExp(`^${chatName}[.,]`) }).first();
  await chatButton.waitFor({ timeout: STACK_DEADLINE_MS });
  await chatButton.click();
  const composer = page.getByRole("textbox", { name: english("composer.placeholder.message", { name: chatName }) });
  await composer.waitFor({ timeout: STACK_DEADLINE_MS });
  const sendButton = page.getByRole("button", { name: english("composer.send.message") });
  await until("the composer to accept text (the agent is ready)", STACK_DEADLINE_MS, async () =>
    (await composer.getAttribute("aria-disabled")) === "false" ? true : null,
  );
  // The app keeps an unsent draft, so text from an earlier run can still be in the box.
  await composer.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await until("the composer to be empty", 5_000, async () => ((await composer.textContent()) === "" ? true : null));
  await shot(page, "1-ready");

  // 2. The host stops answering. The test client sees it gone after its link times out.
  stopped = [host.pid, ...descendants(host.pid)];
  signalAll(stopped, "SIGSTOP");
  report.times.hostStopped = Date.now();
  logger.info(`Stopped the dev host and its ${stopped.length - 1} children (SIGSTOP).`);
  await until("the test client to show the host not online", OFFLINE_DEADLINE_MS, async () =>
    (await hostState(page, server.id)) !== "online" ? true : null,
  );
  report.times.clientNotOnline = Date.now();
  logger.info(`The client shows the host as "${await hostState(page, server.id)}".`);

  const reconnecting = english("server.connection.reconnecting", { name: server.name });
  // The empty box names the server that it waits for, not a setup step.
  const shown = ((await page.locator(".composer-editor-placeholder").first().textContent()) ?? "").trim();
  check("the empty box says that the app reconnects", shown === reconnecting, shown);

  // 3. Type two messages. Each must be accepted with Send enabled and Enter.
  for (const [index, text] of MESSAGES.entries()) {
    await composer.click();
    await page.keyboard.type(text);
    if (index === 0) {
      const notice = page.locator(".composer-notice").filter({ hasText: reconnecting });
      await notice.waitFor({ timeout: 10_000 }).catch(() => undefined);
      check("a notice above the text says that the app reconnects", await notice.isVisible());
    }
    const sendEnabled = await sendButton.isEnabled();
    await shot(page, `${index + 2}-typed`);
    await page.keyboard.press("Enter");
    // The box is empty a moment after Enter when the message was accepted. This is a wait for that state.
    await page
      .waitForFunction(
        () => document.querySelector('[role="textbox"][contenteditable]')?.textContent === "",
        undefined,
        {
          timeout: 5_000,
        },
      )
      .catch(() => undefined);
    const composerAfter = ((await composer.textContent()) ?? "").trim();
    const rows = (await page.locator(".pending-send-status").allTextContents()).map((row) => row.trim());
    report.afterEnter.push({ text, sendEnabledBeforeEnter: sendEnabled, composerAfter, rows });
    if (index === 0) report.times.firstSent = Date.now();
    else report.times.secondSent = Date.now();
    check(`Send is enabled with "${text}" typed while the host is not online`, sendEnabled);
    check(`Enter empties the box for "${text}"`, composerAfter === "", `box: "${composerAfter}"`);
    check(
      `the chat shows a waiting row for "${text}"`,
      rows.length === index + 1 && rows.every((row) => row.includes("Waiting")),
      `rows: ${JSON.stringify(rows)}`,
    );
    await shot(page, `${index + 2}-waiting`);
    if (!sendEnabled) break;
  }

  // 4. The host continues. The client connects, the outbox sends each message once, in order.
  signalAll(stopped, "SIGCONT");
  report.times.hostContinued = Date.now();
  stopped = [];
  logger.info("Continued the dev host (SIGCONT).");
  await until("the test client to show the host online again", timeoutSeconds * 1000, async () =>
    (await hostState(page, server.id)) === "online" ? true : null,
  );
  report.times.clientOnline = Date.now();
  const current = ownRecord("app");
  assert.ok(current, "The dev host record is gone.");
  hostSession = await until("the host window", STACK_DEADLINE_MS, () => connect(current));
  const hostPage = hostSession.page;
  const agentId = await hostPage.evaluate(async (name) => {
    const agents = await window.pokebots.agent.listAgents();
    return agents.find((agent) => agent.name === name)?.id ?? null;
  }, chatName);
  assert.ok(agentId, `The dev host has no agent named ${chatName}.`);
  const counts = await until("the host to store both messages", timeoutSeconds * 1000, async () => {
    const conversation = await hostPage.evaluate((id) => window.pokebots.agent.readConversation(id), agentId);
    const user = conversation.messages.filter((message) => message.author === "user").map((message) => message.text);
    const found = MESSAGES.map((text) => ({ text, count: user.filter((item) => item === text).length }));
    return found.every((item) => item.count > 0) ? { found, user } : null;
  }).catch(() => null);
  // A repeat would arrive a moment later than the first copy: look once more after a short settle.
  await wait(3_000);
  const conversation = await hostPage.evaluate((id) => window.pokebots.agent.readConversation(id), agentId);
  const user = conversation.messages.filter((message) => message.author === "user").map((message) => message.text);
  report.hostMessages = MESSAGES.map((text) => ({ text, count: user.filter((item) => item === text).length }));
  check("the host stored both messages", counts !== null);
  check(
    "the host stored each message exactly once",
    report.hostMessages.every((item) => item.count === 1),
    JSON.stringify(report.hostMessages),
  );
  const order = MESSAGES.map((text) => user.indexOf(text));
  check(
    "the host stored the messages in the order typed",
    order[0] !== undefined && order[1] !== undefined && order[0] >= 0 && order[0] < order[1],
    `positions ${order.join(",")}`,
  );
  await page
    .waitForFunction(() => document.querySelectorAll(".pending-send-status").length === 0, undefined, {
      timeout: 60_000,
    })
    .catch(() => undefined);
  const leftRows = await page.locator(".pending-send-status").count();
  check("no waiting row is left in the client", leftRows === 0, `${leftRows} rows`);
  await shot(page, "5-delivered");
  report.passed = report.checks.length > 0 && report.checks.every((item) => item.passed);
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  await clientSession?.page.screenshot({ path: resolve(OUT, `${label}-error.png`) }).catch(() => undefined);
} finally {
  // The host must run again, whatever happened above.
  signalAll(stopped, "SIGCONT");
  await clientSession?.close().catch(() => undefined);
  await hostSession?.close().catch(() => undefined);
  const path = resolve(OUT, `${label}.json`);
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  const failed = report.checks.filter((item) => !item.passed).map((item) => item.name);
  logger.info(
    `${report.passed ? "Passed" : "Failed"}${failed.length ? `: ${failed.join("; ")}` : ""}${report.error ? ` (${report.error})` : ""}. Wrote ${path}.`,
  );
  if (!keep) execFileSync(process.execPath, ["scripts/dev-stack.ts", "stop"], { cwd: ROOT, stdio: "inherit" });
}
process.exitCode = report.passed ? 0 : 1;
