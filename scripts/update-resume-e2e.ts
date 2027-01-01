// Checks the restart into an update: an install that a person asks for does not wait for agents, an
// automatic one waits for all work, and each turn that the restart stops continues by itself after it.
// Runs the real `RequestedUpdate` with an updater that installs nothing, and the real agent service on a
// temporary profile with a fake Codex app-server and a fake OpenCode. A message with HOLD starts a turn
// that never ends, so only the restart ends it. A turn that gets the restart note ends at once.
// Checks:
//   1. The schedule of a request: the copy runs while agents work, and the restart begins when it ends.
//      A request before the download ends installs when it ends. A file transfer still holds it. A
//      second click and a cancel stay correct. A failed install takes the resume mark back only when it
//      stopped no work.
//   2. The mark: it is used once, and an old or damaged one is not used.
//   3. For each provider: the turn of an own chat, of a side thread and of a channel task that the restart
//      stops continues one time in the same provider session, before a message that waits. The chat shows
//      no line about the restart and no part of the answer that the restart cut.
//   4. A turn that ended while the server stopped does not run again (Codex, whose history tells it).
//   5. Control: a restart with no mark, as after a crash, leaves the turn interrupted.
//   6. The Mac path, with the real update job of the app and the real service: an approved update quits
//      at once during a running turn, a file transfer holds it, an automatic approval waits for all work,
//      a quit that does not start takes the mark back, and the stopped turn continues one time.
//      `custom-auto-update-race-e2e.ts` runs the job script itself.
//   7. The automatic install switch: it starts at night only, once, and waits for agent turns and for
//      background work with no limit. A hosted server installs when idle, at any hour.
//   8. The restart when idle marks before its install or relaunch, so work that started after the last
//      check continues, and a restart that does not happen takes the mark back.
// `bun run test:update-resume`. Writes .openbot-build/update-resume-e2e/report.json.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type UpdateStatus } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AGENT_RESUME_FILE, clearAgentResume, openAgentResume, writeAgentResume } from "../src/main/agent-resume-file";
import { IdleRestart } from "../src/main/idle-restart";
import { createNightWindow, type NightWindow, nightHourFrom } from "../src/main/night-window";
import { createPokebotsUpdateJob } from "../src/main/pokebots-update-job";
import { RequestedUpdate } from "../src/main/requested-update";
import { checkRestartReadiness, installWithResumeMark, quitIntoUpdate } from "../src/main/update-readiness";
import { type InstallPreparation, UpdateOperationFailure } from "../src/main/update-service";

const OUT = resolve(import.meta.dirname, "../.openbot-build/update-resume-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-update-resume-"));
const home = join(root, "home");
const logPath = join(root, "turns.jsonl");
const historyPath = join(root, "history.jsonl");
const fakeCodex = join(root, "codex");
const fakeOpenCode = join(root, "opencode");
const NOTE = "Pokebots restarted to install an update";
/** The first words of an answer that the restart cuts. */
const CUT = "**Read";

// Before the service modules load: the provider processes and the stores read the home folder.
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_OPENCODE_PATH = fakeOpenCode;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

const FAKE_START = `#!/usr/bin/env node
const fs = require("node:fs");
const NL = String.fromCharCode(10);
const NOTE = ${JSON.stringify(NOTE)};
const CUT = ${JSON.stringify(CUT)};
const LOG = ${JSON.stringify(logPath)};
const HISTORY = ${JSON.stringify(historyPath)};
const append = (path, entry) => fs.appendFileSync(path, JSON.stringify(entry) + NL);
const log = (entry) => append(LOG, { pid: process.pid, ...entry });
// The provider can prepend instructions to a title prompt. Its quoted request is not a work turn.
const isTitle = (text) => text.includes("Write a concise 3 to 6 word title summarizing the user's request below.");
const current = (text) => text.split("--- current message ---").at(-1);
/** How a turn ends: with an answer, not at all, or only in the provider history. */
const ending = (text) => isTitle(text) || text.includes(NOTE) ? "answer" : current(text).includes("HOLD") ? "cut" : current(text).includes("SILENT") ? "history" : "answer";
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
process.stdout.on("error", () => process.exit(0));
let turns = 0;
let sessions = 0;
`;

// It keeps the state of each turn in a file, as the real one does, so a new process answers for a turn
// of the process before it.
const FAKE_CODEX = `${FAKE_START}
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.160.1" + NL); process.exit(0); }
const write = (message) => process.stdout.write(JSON.stringify(message) + NL);
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
const history = (threadId) => {
  const states = new Map();
  if (fs.existsSync(HISTORY))
    for (const line of fs.readFileSync(HISTORY, "utf8").split(NL).filter(Boolean)) {
      const turn = JSON.parse(line);
      if (turn.threadId === threadId) states.set(turn.id, turn.status);
    }
  return [...states].map(([id, status]) => ({ id, status, items: [] })).reverse();
};
function handle(message) {
  const params = message.params || {};
  if (message.id === undefined || !message.method) return;
  const result = (value) => write({ id: message.id, result: value });
  switch (message.method) {
    case "initialize": return result({});
    case "account/read": return result({ account: { type: "chatgpt", email: "codex@example.com" } });
    case "account/rateLimits/read": return result({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return result({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return result({ marketplaces: [] });
    case "config/read": return result(config);
    case "thread/name/set":
    case "config/batchWrite": return result({});
    case "thread/start": return result({ thread: { id: "thread-" + process.pid + "-" + (++sessions), turns: [] } });
    case "thread/resume":
    case "thread/read": return result({ thread: { id: params.threadId, turns: [] } });
    case "thread/unsubscribe": return result({ status: "Unsubscribed" });
    case "thread/turns/list": return result({ data: history(params.threadId), nextCursor: null });
    case "thread/items/list": return result({ data: [], nextCursor: null });
    case "turn/start": {
      const id = "turn-" + process.pid + "-" + (++turns);
      const threadId = params.threadId;
      const text = (params.input || []).map((item) => item.text || "").join(NL);
      if (!isTitle(text)) log({ sessionId: threadId, text });
      // A turn that a stopped process did not end reads as interrupted.
      append(HISTORY, { threadId, id, status: "interrupted" });
      result({ turn: { id, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId, turn: { id } } });
      const how = ending(text);
      if (how === "cut") return write({ method: "item/agentMessage/delta", params: { threadId, turnId: id, itemId: "message-" + id, delta: CUT } });
      append(HISTORY, { threadId, id, status: "completed" });
      if (how === "history") return;
      setTimeout(() => {
        const item = { type: "agentMessage", id: "message-" + id, text: "Done.", phase: "final_answer" };
        write({ method: "item/completed", params: { threadId, turnId: id, item } });
        write({ method: "turn/completed", params: { threadId, turn: { id, status: "completed" } } });
      }, 20);
      return;
    }
    case "turn/interrupt": {
      result({});
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default: return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
}
`;

const FAKE_OPENCODE = `${FAKE_START}
if (process.argv.includes("--version")) { process.stdout.write("1.19.3" + NL); process.exit(0); }
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const MODEL = "opencode/big-pickle";
const setup = (sessionId) => ({ sessionId, models: { availableModels: [{ modelId: MODEL, name: "Big Pickle" }], currentModelId: MODEL } });
const open = new Map();
function handle(message) {
  const params = message.params || {};
  if (message.method === "session/cancel") {
    const id = open.get(params.sessionId);
    if (id !== undefined) write({ id, result: { stopReason: "cancelled" } });
    return;
  }
  if (message.id === undefined || !message.method) return;
  const result = (value) => write({ id: message.id, result: value });
  switch (message.method) {
    case "initialize": return result({ protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } } });
    case "session/new": return result(setup("ses-" + process.pid + "-" + (++sessions)));
    case "session/resume":
    case "session/load": return result(setup(params.sessionId));
    case "session/list": return result({ sessions: [] });
    case "session/prompt": {
      const text = (params.prompt || []).map((item) => item.text || "").join(NL);
      if (!isTitle(text)) log({ sessionId: params.sessionId, text });
      if (ending(text) === "cut")
        write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: CUT } } } });
      if (ending(text) !== "answer") return open.set(params.sessionId, message.id);
      write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } } } });
      return result({ stopReason: "end_turn" });
    }
    default: return result({});
  }
}
setInterval(() => {}, 1000);
`;

const report: {
  checks: { name: string; detail?: unknown }[];
  passed: boolean;
  totals?: { lostTurns: number; repeatedTurns: number };
  checkedAt?: string;
  error?: string;
} = { checks: [], passed: false };

/** Turns that a restart stopped and that did not continue, and turns that ran more than one time. */
const restarts = { lostTurns: 0, repeatedTurns: 0 };

/** `ran` turns after a restart, where `expected` must run. */
function countRestart(ran: number, expected: number) {
  restarts.lostTurns += Math.max(0, expected - ran);
  restarts.repeatedTurns += Math.max(0, ran - expected);
}

async function check(name: string, run: () => Promise<unknown>) {
  const detail = await run();
  report.checks.push({ name, detail });
}

async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

/** A server with an update ready, whose copy and work the check controls. */
function updateHost(
  options: {
    installFails?: "before-teardown" | "after-teardown";
    night?: NightWindow;
    nightOnly?: boolean;
    clientInUse?: () => boolean;
    phase?: UpdateStatus["phase"];
  } = {},
) {
  let status: UpdateStatus = {
    phase: options.phase ?? "ready",
    currentVersion: "0.74.0",
    availableVersion: "0.75.0",
    progress: null,
    checkedAt: null,
    message: null,
    errorCode: null,
  };
  const marks: boolean[] = [];
  const state = { reasons: ["agent-turn"], copies: 0, copyEnds: () => {}, installs: 0, marks };
  const updater = Object.assign(new EventEmitter(), {
    getStatus: () => status,
    checkForUpdates: () => Effect.succeed(status),
    downloadUpdate: () => Effect.succeed(status),
    prepareInstall: () =>
      Effect.callback<InstallPreparation>((resume) => {
        state.copies += 1;
        state.copyEnds = () => resume(Effect.succeed("ready"));
      }),
    installUpdate: () =>
      Effect.suspend(() => {
        state.installs += 1;
        if (!options.installFails) return Effect.void;
        // As `UpdateService` does: only a failure after the teardown sets the error.
        if (options.installFails === "after-teardown")
          status = { ...status, phase: "error", errorCode: "install_failed" };
        return Effect.fail(new UpdateOperationFailure({ cause: new Error("The installer did not start.") }));
      }),
    setScheduledRestart: () => undefined,
    getAutoDownload: () => true,
    setAutoDownload: () => Effect.void,
  });
  const preference = {
    autoDownload: true,
    allowRemoteUpdates: true,
    autoInstall: options.night !== undefined,
    autoUpdateProviders: false,
    keepAgentsRunning: false,
  };
  const update = new RequestedUpdate({
    updater,
    describeReadiness: () => ({
      safeToRestart: state.reasons.length === 0,
      reasons: state.reasons,
    }),
    preference,
    savePreference: (change) => Effect.succeed({ ...preference, ...change }),
    resumeAgentsAfterRestart: (resume) => state.marks.push(resume),
    log: () => undefined,
    pollMs: 20,
    graceMs: 5,
    ...(options.night ? { night: options.night } : {}),
    ...(options.nightOnly ? { nightOnly: true } : {}),
    ...(options.clientInUse ? { clientInUse: options.clientInUse } : {}),
  });
  const download = (phase: UpdateStatus["phase"]) => {
    status = { ...status, phase };
    updater.emit("status", status);
  };
  return { state, update, updater, download };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** All the work that a person's install does not wait for. */
const ALL_WORK = [
  "agent-turn",
  "queued-delivery",
  "drain-task",
  "routine-run",
  "channel-work",
  "provider-process",
  "browser-control",
  "background-work",
];

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

type Provider = "codex" | "opencode";

function openService(provider: Provider) {
  const userData = join(root, `user-data-${provider}`);
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: provider,
    hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 4 },
    offProviders: AGENT_PROVIDERS.filter((candidate) => candidate !== provider),
  });
  return { database, mailbox, service, resumeFile: join(userData, AGENT_RESUME_FILE) };
}

let current: ReturnType<typeof openService> | null = null;

async function start(provider: Provider) {
  const next = openService(provider);
  current = next;
  await runCauseEffect(next.service.initialize({ continueTurns: openAgentResume(next.resumeFile, () => {}) }));
  return next;
}

async function stop() {
  const last = current;
  current = null;
  if (!last) return;
  await runCauseEffect(last.service.stop());
  last.database.close();
}

interface LoggedTurn {
  sessionId: string;
  text: string;
}

const loggedTurns = (about: string): LoggedTurn[] =>
  (existsSync(logPath) ? readFileSync(logPath, "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((line): LoggedTurn => JSON.parse(line))
    .filter((turn) => turn.text.includes(about));

const allTurns = () => loggedTurns("");
const noteTurns = () => loggedTurns(NOTE);
const isDone = (status: string | undefined) =>
  status === "completed" || status === "failed" || status === "interrupted" || status === "cancelled";

async function createAgent(name: string) {
  assert.ok(current);
  const { service } = current;
  const agent = await runCauseEffect(
    service.createAgent({
      name,
      description: "Checks the restart into an update.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor(`${name}'s first turn`, () => {
    const { deliveries } = service.listQueue(agent.id);
    return deliveries.length > 0 && deliveries.every((delivery) => isDone(delivery.status));
  });
  await runCauseEffect(service.updateAgent({ agentId: agent.id, backupModels: null }));
  return agent;
}

async function send(agentId: string, text: string): Promise<string> {
  assert.ok(current);
  const receipt = await runCauseEffect(current.service.sendMessage({ agentId, text }));
  const id = receipt.deliveries[0]?.id;
  assert.ok(id);
  return id;
}

const settled = (id: string) =>
  waitFor(`delivery ${id} to end`, () => {
    const status = current?.mailbox.getDelivery(id)?.delivery.status;
    return isDone(status) ? status : null;
  });

/** What a chat shows of the restart: a line about it, or the first words of the cut answer. */
const restartTraces = (
  messages: readonly { id: string; text: string; author: string; itemType?: string | undefined }[],
) =>
  messages
    .filter((message) => message.author !== "user" && message.itemType !== "commentary")
    .filter((message) => message.author === "system" || message.text.includes(CUT))
    .map((message) => message.text);

async function checkProvider(provider: Provider) {
  const first = await start(provider);
  const chat = await createAgent("Chat");
  const threads = await createAgent("Threads");
  const lead = await createAgent("Lead");
  const ended = provider === "codex" ? await createAgent("Ended") : null;

  await check(`${provider}: the turns that the restart stops continue one time`, async () => {
    // Start each task after the provider accepts the previous one. All stay active until restart.
    const waitForWork = (name: string) =>
      waitFor(`${provider} to start ${name}`, () => loggedTurns(`HOLD ${name} work ${provider}`).length > 0);
    const work = await send(chat.id, `HOLD own chat work ${provider}`);
    await waitForWork("own chat");
    const task = await runCauseEffect(
      first.service.startTask({ agentId: threads.id, text: `HOLD side thread work ${provider}` }),
    );
    await waitForWork("side thread");
    const channelId = crypto.randomUUID();
    const person = { id: "local", name: "Ada" };
    await runCauseEffect(
      first.service.channels.command(
        {
          type: "save",
          operationId: crypto.randomUUID(),
          channelId,
          draft: {
            name: "Release",
            title: "",
            instructions: "",
            members: [{ agentId: lead.id }],
            leadAgentId: lead.id,
          },
        },
        person,
      ),
    );
    await runCauseEffect(
      first.service.channels.command(
        {
          type: "send",
          operationId: crypto.randomUUID(),
          channelId,
          text: `HOLD channel work ${provider}`,
          recipientAgentId: lead.id,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        person,
      ),
    );
    await waitForWork("channel");
    const silent = ended ? await send(ended.id, "SILENT work that ends in the history") : null;
    if (silent)
      await waitFor("the history turn to start", () => loggedTurns("SILENT work that ends in the history").length > 0);
    await waitFor("the own chat turn to be running", () => {
      const delivery = first.mailbox.getDelivery(work)?.delivery;
      return delivery?.status === "running" && delivery.turnId;
    });
    for (const name of ["own chat", "side thread", "channel"]) {
      assert.equal(loggedTurns(`HOLD ${name} work ${provider}`).length, 1, `One ${name} turn before restart.`);
    }
    await waitFor("the side thread to show the cut answer", () =>
      first.service.readTask(threads.id, task.id).messages.some((message) => message.text.includes(CUT)),
    );
    // The channel copies an answer of OpenCode only when a step of it ends.
    if (provider === "codex")
      await waitFor("the channel to show the cut answer", () =>
        first.service.channels.page(channelId).messages.some((entry) => entry.message.text.includes(CUT)),
      );
    const waiting = await send(chat.id, `Second message ${provider}`);
    const mark = allTurns().length;

    writeAgentResume(first.resumeFile);
    first.service.continueTurnsAfterStop(true);
    await stop();
    const next = await start(provider);

    assert.equal(await settled(work), "completed");
    assert.equal(await settled(waiting), "completed");
    await waitFor("the side thread to end", () =>
      next.service.readTask(threads.id, task.id).messages.some((message) => message.text === "Done."),
    );
    const page = await waitFor("the channel task to end", () => {
      const value = next.service.channels.page(channelId);
      return value.tasks.at(-1)?.state === "completed" && value;
    });
    if (silent) assert.equal(await settled(silent), "completed");

    const after = allTurns().slice(mark);
    const notes = after.filter((turn) => turn.text.includes(NOTE));
    countRestart(notes.length, 3);
    countRestart(after.length - notes.length, 1);
    assert.equal(notes.length, 3, "Each stopped turn continues one time.");
    assert.equal(after.length, 4, "Only the stopped turns and the waiting message run.");
    const [stopped] = loggedTurns(`HOLD own chat work ${provider}`);
    const own = after.filter((turn) => turn.sessionId === stopped?.sessionId);
    assert.equal(own.length, 2, "The own chat keeps its provider session.");
    assert.ok(own[0]?.text.includes(NOTE) && own[1]?.text.includes(`Second message ${provider}`), "In this order.");
    const side = loggedTurns(`HOLD side thread work ${provider}`)[0]?.sessionId;
    assert.ok(
      notes.some((turn) => turn.sessionId === side),
      "The side thread keeps its provider session.",
    );
    assert.ok(
      notes.some((turn) => turn.text.includes(`HOLD channel work ${provider}`)),
      "The channel turn gets its request again.",
    );

    const messages = (await runCauseEffect(next.service.readConversation(chat.id))).messages;
    assert.deepEqual(restartTraces(messages), [], "The chat shows nothing of the restart.");
    assert.ok(
      messages.some((message) => message.text === "Done."),
      "The chat shows the full answer.",
    );
    assert.equal(messages.filter((message) => message.id === work).length, 1, "The request shows one time.");
    assert.deepEqual(restartTraces(next.service.readTask(threads.id, task.id).messages), []);
    assert.deepEqual(restartTraces(page.messages.map((entry) => entry.message)), [], "Nor does the channel.");
    assert.equal(page.tasks.length, 1, "The channel keeps one task.");
    assert.equal(existsSync(next.resumeFile), false, "The mark is used.");
    return { turnsAfterRestart: after.length, notes: notes.length };
  });

  await check(`${provider}: a restart with no mark leaves the turn interrupted`, async () => {
    const work = await send(chat.id, `HOLD crash work ${provider}`);
    await waitFor("the turn to run", () => current?.mailbox.getDelivery(work)?.delivery.turnId);
    const mark = noteTurns().length;
    await stop();
    await start(provider);
    const status = await settled(work);
    // OpenCode reports the end of its connection, so its turn failed.
    assert.equal(status, provider === "codex" ? "interrupted" : "failed");
    assert.equal(noteTurns().length, mark, "No turn continues.");
    return { status };
  });
  await stop();
}

/** The request that the update script writes when it holds the lock. The script itself has its own test. */
function installRequest(directory: string, commit: string, command: "probe" | "quit") {
  const lock = join(directory, "lock");
  const token = `${process.pid} ${process.pid} ${commit}`;
  writeFileSync(join(lock, "install-request"), `${command} ${token}`);
  rmSync(join(lock, "idle"), { force: true });
  rmSync(join(lock, "busy"), { force: true });
  return { idle: () => existsSync(join(lock, "idle")), busy: () => existsSync(join(lock, "busy")) };
}

async function checkNight() {
  await check("night: one window each night, not on the night of the start", async () => {
    let clock = new Date(2026, 11, 22, 18, 0).getTime();
    const at = (day: number, hour: number, minute = 0) => {
      clock = new Date(2026, 11, day, hour, minute).getTime();
    };
    const night = createNightWindow({ now: () => clock });
    assert.equal(night.isOpen(), false);
    assert.equal(night.msUntilNext(), 10 * 3_600_000);
    at(23, 4);
    assert.equal(night.isOpen(), true);
    assert.equal(createNightWindow({ now: () => clock }).isOpen(), false, "An app that started tonight waits a day.");
    at(23, 5, 59);
    assert.equal(night.isOpen(), true);
    at(23, 6);
    assert.equal(night.isOpen(), false);
    at(22, 18);
    const late = createNightWindow({ now: () => clock, hour: 23 });
    at(23, 0, 30);
    assert.equal(late.isOpen(), true, "A night goes on after midnight.");
    assert.deepEqual(["7", "0", "23", "24", "x", undefined].map(nightHourFrom), [7, 0, 23, 4, 4, 4]);
  });

  await check("night: a ready update waits for the night, then for all work with no limit", async () => {
    let open = false;
    const { state, update } = updateHost({ night: { isOpen: () => open, msUntilNext: () => 50 } });
    await runCauseEffect(update.setPreference({ autoInstall: true }));
    await pause(200);
    assert.equal(update.snapshot().restart, null, "Nothing is scheduled in the day.");
    open = true;
    await waitFor("the copy to wait for the agent", () => update.snapshot().restart?.waitingFor[0] === "agent-turn");
    state.reasons = ["background-work"];
    await waitFor("background work to hold it", () => update.snapshot().restart?.waitingFor[0] === "background-work");
    state.reasons = ["file-transfer"];
    await waitFor("a transfer to hold it", () => update.snapshot().restart?.waitingFor[0] === "file-transfer");
    assert.equal(state.copies, 0);
    assert.deepEqual(state.marks, []);
    // The night ends while it waits: the restart stays, and runs at the first moment with no work.
    open = false;
    state.reasons = [];
    await waitFor("the copy", () => state.copies === 1);
    state.copyEnds();
    await waitFor("the restart", () => state.installs === 1);
    await runCauseEffect(update.dispose());
  });

  await check("night: a server that is busy all night waits for the next night, and a person does not", async () => {
    let open = true;
    const { state, update } = updateHost({
      night: { isOpen: () => open, msUntilNext: () => (open ? 60_000 : 200) },
      nightOnly: true,
    });
    await runCauseEffect(update.setPreference({ autoInstall: true }));
    await waitFor("the install to wait", () => update.snapshot().restart?.waitingFor[0] === "agent-turn");
    open = false;
    await waitFor("the end of the night", () => update.snapshot().restart === null);
    state.reasons = [];
    await pause(300);
    assert.equal(state.copies, 0, "An idle server installs nothing in the day.");
    open = true;
    await waitFor("the next night", () => state.copies === 1);
    // The night ends during the preparation: the server still does not restart in the day.
    open = false;
    state.copyEnds();
    await waitFor("the withdrawal", () => update.snapshot().restart === null);
    assert.equal(state.installs, 0);
    await runCauseEffect(update.start({ id: "member", name: "Member" }, "now"));
    await waitFor("the copy for a person", () => state.copies === 2);
    state.copyEnds();
    await waitFor("the restart that a person asked for in the day", () => state.installs === 1);
    await runCauseEffect(update.dispose());
    return { copies: state.copies, installs: state.installs };
  });

  await check("night: a hosted server installs in the day, when idle", async () => {
    const { state, update } = updateHost({
      night: { isOpen: () => false, msUntilNext: () => 60_000 },
      clientInUse: () => false,
    });
    await runCauseEffect(update.setPreference({ autoInstall: true }));
    await pause(150);
    assert.equal(state.copies, 0, "A busy server waits with no limit.");
    state.reasons = [];
    await waitFor("the copy", () => state.copies === 1);
    state.copyEnds();
    await waitFor("the restart", () => state.installs === 1);
    await runCauseEffect(update.dispose());
  });
}

async function checkMacUpdate() {
  const first = await start("codex");
  const chat = await createAgent("Mac");
  const directory = join(root, "mac-update");
  mkdirSync(join(directory, "lock"), { recursive: true });
  const commit = "a".repeat(40);
  writeFileSync(join(directory, "lock", "pid"), String(process.pid));
  for (const name of ["built-commit", "staged-commit"]) writeFileSync(join(directory, name), commit);
  const contents = join(directory, "offer", "Pokebots.app", "Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(join(contents, "Info.plist"), "<plist/>");
  writeFileSync(join(contents, "MacOS", "Pokebots"), "#!/bin/sh\n", { mode: 0o755 });
  const job = createPokebotsUpdateJob({
    label: "app.pokebots.update-resume-e2e",
    stateDirectory: directory,
    plist: join(directory, "none.plist"),
  });
  let extra: string[] | null = null;
  let inUse = false;
  const readiness = () =>
    checkRestartReadiness({
      agentWork: extra ?? first.service.hasActiveWork(),
      hostBlockers: [],
      activeBrowserControls: 0,
      activeFileTransfers: false,
      updaterBusy: false,
      initializationPending: false,
    });
  const resumeAgentsAfterRestart = (resume: boolean) => {
    first.service.continueTurnsAfterStop(resume);
    if (resume) writeAgentResume(first.resumeFile);
    else clearAgentResume(first.resumeFile);
  };
  const work = await send(chat.id, "HOLD Mac work");
  await waitFor("the turn to run", () => current?.mailbox.getDelivery(work)?.delivery.turnId);
  const ask = (command: "probe" | "quit") => {
    const reply = installRequest(directory, commit, command);
    const quit = job.shouldQuitForInstall(readiness, () => inUse);
    return { quit, idle: reply.idle(), busy: reply.busy() };
  };
  const quits = { quit: true, idle: false, busy: false };
  const held = { quit: false, idle: false, busy: true };
  const ready = { quit: false, idle: true, busy: false };

  await check("Mac: a running turn does not delay an update that the user approved", async () => {
    await job.approve();
    assert.equal(readiness().safeToRestart, false, "The real service reports its turn.");
    assert.deepEqual(ask("probe"), ready, "The copy starts while the agent works.");
    assert.deepEqual(ask("quit"), quits);
    extra = ["agent-turn", "file-transfer"];
    assert.deepEqual(ask("quit"), held, "A file transfer holds the quit.");
    extra = null;
  });

  await check("Mac: an automatic approval waits for all work and for nobody at the Mac", async () => {
    await job.approve({ automatic: true });
    assert.deepEqual(ask("probe"), held, "The agent turn holds it.");
    assert.deepEqual(ask("quit"), held);
    extra = ["background-work"];
    assert.deepEqual(ask("quit"), held, "Background work alone holds it.");
    extra = ["agent-turn", "file-transfer"];
    assert.deepEqual(ask("quit"), held, "A file transfer holds it.");
    extra = [];
    inUse = true;
    assert.deepEqual(ask("quit"), held, "A person at the Mac holds it.");
    inUse = false;
    assert.deepEqual(ask("probe"), ready);
    assert.deepEqual(ask("quit"), quits);
    extra = null;
    await job.approve();
    assert.deepEqual(ask("quit"), quits, "A later approval of the user replaces the automatic one.");
  });

  await check("Mac: a quit that does not start takes the mark back", async () => {
    const seen: boolean[] = [];
    const options = {
      resumeAgentsAfterRestart,
      quit: () => void seen.push(existsSync(first.resumeFile)),
      quitStarted: () => false,
    };
    assert.equal(quitIntoUpdate(options), false);
    assert.deepEqual(seen, [true], "The mark is there before the quit.");
    assert.equal(existsSync(first.resumeFile), false);
  });

  await check("Mac: the turn that the quit stops continues one time", async () => {
    let quitting: Promise<void> | null = null;
    const started = quitIntoUpdate({
      resumeAgentsAfterRestart,
      quit: () => {
        quitting = stop();
      },
      quitStarted: () => quitting !== null,
    });
    assert.equal(started, true);
    await quitting;
    const mark = allTurns().length;
    const next = await start("codex");
    assert.equal(await settled(work), "completed");
    const after = allTurns().slice(mark);
    countRestart(after.length, 1);
    assert.equal(after.length, 1, "One turn runs after the restart.");
    assert.ok(after[0]?.text.includes(NOTE));
    assert.equal(after[0]?.sessionId, loggedTurns("HOLD Mac work")[0]?.sessionId, "In the same provider session.");
    assert.equal(existsSync(next.resumeFile), false, "The mark is used.");
  });
  await stop();
}

/**
 * The restart when idle: a turn that starts after the last readiness check continues after it. The
 * mark is there at the restart, and a restart that does not happen takes it back.
 */
async function checkIdleRestart() {
  const first = await start("codex");
  const chat = await createAgent("Idle");
  const resumeAgentsAfterRestart = (resume: boolean) => {
    first.service.continueTurnsAfterStop(resume);
    if (resume) writeAgentResume(first.resumeFile, first.service.restartSnapshot());
    else clearAgentResume(first.resumeFile);
  };
  const work = await send(chat.id, "HOLD idle work");
  await waitFor("the turn to run", () => current?.mailbox.getDelivery(work)?.delivery.turnId);
  let phase: UpdateStatus["phase"] = "ready";
  const marked: boolean[] = [];
  const mark = () => void marked.push(readFileSync(first.resumeFile, "utf8").includes(work));
  let refuses = true;
  let restart: () => void = () => {
    mark();
    throw new Error("The relaunch did not start.");
  };
  let waits: string | null | undefined;
  const idle = new IdleRestart({
    updater: {
      getStatus: () => ({
        phase,
        currentVersion: "0.74.0",
        availableVersion: "0.75.0",
        progress: null,
        checkedAt: null,
        message: null,
        errorCode: null,
      }),
      installUpdate: () =>
        Effect.suspend(() => {
          mark();
          if (refuses) return Effect.fail(new UpdateOperationFailure({ cause: new Error("Refused.") }));
          phase = "installing";
          return Effect.void;
        }),
      setIdleRestart: (status) => {
        waits = status?.error;
      },
    },
    // What the last check saw, before the turn started.
    describeReadiness: () => ({ safeToRestart: true, reasons: [] }),
    holdRoutines: () => {},
    releaseRoutines: () => {},
    recordHold: () => {},
    resumeAgentsAfterRestart,
    relaunch: () => restart(),
    log: () => {},
  });

  await check("idle restart: a restart that does not happen takes the mark back", async () => {
    for (const target of ["relaunch", "update"] as const) {
      waits = null;
      idle.request(target);
      await waitFor(`the failed ${target}`, () => waits);
      assert.equal(existsSync(first.resumeFile), false, target);
    }
    assert.deepEqual(marked, [true, true], "The mark, with the running turn, is there at each restart.");
  });

  await check("idle restart: work that starts before the quit continues one time", async () => {
    let quitting: Promise<void> | null = null;
    restart = () => {
      mark();
      quitting = stop();
    };
    idle.request("relaunch");
    await waitFor("the relaunch", () => quitting);
    await quitting;
    assert.equal(marked.at(-1), true, "The mark is there before the quit.");
    const before = allTurns().length;
    const next = await start("codex");
    assert.equal(await settled(work), "completed");
    const after = allTurns().slice(before);
    countRestart(after.length, 1);
    assert.equal(after.length, 1, "One turn runs after the restart.");
    assert.ok(after[0]?.text.includes(NOTE));
    assert.equal(existsSync(next.resumeFile), false, "The mark is used.");
  });

  await check("idle restart: the install of a downloaded update keeps the mark", async () => {
    refuses = false;
    const later = new IdleRestart({
      updater: {
        getStatus: () => ({
          phase,
          currentVersion: "0.74.0",
          availableVersion: "0.75.0",
          progress: null,
          checkedAt: null,
          message: null,
          errorCode: null,
        }),
        installUpdate: () =>
          Effect.sync(() => {
            phase = "installing";
          }),
        setIdleRestart: () => {},
      },
      describeReadiness: () => ({ safeToRestart: true, reasons: [] }),
      holdRoutines: () => {},
      releaseRoutines: () => {},
      recordHold: () => {},
      resumeAgentsAfterRestart: (resume) => (resume ? writeAgentResume(path) : clearAgentResume(path)),
      relaunch: () => {},
      log: () => {},
    });
    const path = join(root, "idle-mark.json");
    phase = "ready";
    later.request("update");
    await waitFor("the install", () => phase === "installing");
    assert.equal(existsSync(path), true);
    later.dispose();
    idle.dispose();
  });
  await stop();
}

try {
  await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
  await writeFile(fakeOpenCode, FAKE_OPENCODE, { mode: 0o755 });
  const member = { id: "owner", name: "Owner" };

  await check("a manual restart begins when the copy ends, while agents work", async () => {
    const stagedToRestartMs: Record<string, number> = {};
    for (const mode of ["timed", "now"] as const) {
      const { state, update } = updateHost();
      state.reasons = [...ALL_WORK];
      await runCauseEffect(update.start(member, mode));
      await waitFor("the copy to start", () => state.copies === 1);
      assert.equal(state.installs, 0);
      const staged = Date.now();
      state.copyEnds();
      await waitFor("the restart", () => state.installs === 1, 2_000);
      stagedToRestartMs[mode] = Date.now() - staged;
      assert.deepEqual(state.marks, [true], "The next start continues the stopped turns.");
      assert.equal(state.copies, 1, "The copy runs one time.");
      await runCauseEffect(update.dispose());
    }
    return stagedToRestartMs;
  });

  await check("a request before the download ends installs when it ends", async () => {
    const { state, update, download } = updateHost({ phase: "downloading" });
    await runCauseEffect(update.start(member, "timed"));
    await pause(100);
    assert.equal(state.copies, 0);
    download("ready");
    await waitFor("the copy to start", () => state.copies === 1, 2_000);
    state.copyEnds();
    await waitFor("the restart", () => state.installs === 1, 2_000);
    await runCauseEffect(update.dispose());
  });

  await check("a file transfer holds a manual restart, and it is all that shows", async () => {
    const early = updateHost();
    early.state.reasons = ["agent-turn", "file-transfer"];
    await runCauseEffect(early.update.start(member, "timed"));
    assert.deepEqual(early.update.snapshot().restart?.waitingFor, ["file-transfer"]);
    assert.equal(early.update.snapshot().restart?.mode, "when-idle", "Released clients know this mode.");
    await pause(100);
    assert.equal(early.state.copies, 0);
    await runCauseEffect(early.update.dispose());
    // A transfer that starts during the copy.
    const { state, update } = updateHost();
    await runCauseEffect(update.start(member, "timed"));
    await waitFor("the copy to start", () => state.copies === 1);
    state.reasons = ["agent-turn", "file-transfer"];
    state.copyEnds();
    await pause(100);
    assert.equal(state.installs, 0);
    assert.deepEqual(update.snapshot().restart?.waitingFor, ["file-transfer"]);
    state.reasons = ["agent-turn"];
    await waitFor("the restart", () => {
      state.copyEnds();
      return state.installs === 1;
    });
    await runCauseEffect(update.dispose());
  });

  await check("a second click restarts one time, and a cancel during the copy stops it", async () => {
    const twice = updateHost();
    await runCauseEffect(twice.update.start(member, "timed"));
    await runCauseEffect(twice.update.start(member, "timed"));
    await waitFor("the copy to start", () => twice.state.copies === 1);
    twice.state.copyEnds();
    await waitFor("the restart", () => twice.state.installs === 1);
    await pause(100);
    assert.deepEqual([twice.state.copies, twice.state.installs], [1, 1]);
    const cancelled = updateHost();
    await runCauseEffect(cancelled.update.start(member, "timed"));
    await waitFor("the copy to start", () => cancelled.state.copies === 1);
    cancelled.update.cancel();
    cancelled.state.copyEnds();
    await pause(100);
    assert.equal(cancelled.state.installs, 0);
    assert.deepEqual(cancelled.state.marks, []);
  });

  await check("a failed install takes the mark back only when it stopped no work", async () => {
    const marks: Record<string, boolean[]> = {};
    for (const installFails of ["before-teardown", "after-teardown"] as const) {
      // A member's request, and the install button of this computer.
      const { state, update } = updateHost({ installFails });
      await runCauseEffect(update.start(member, "timed"));
      await waitFor("the copy to start", () => state.copies === 1);
      state.copyEnds();
      await waitFor("the failed install", () => update.snapshot().errorCode === "install_failed");
      marks[`request ${installFails}`] = state.marks;
      const local = updateHost({ installFails });
      await assert.rejects(
        runCauseEffect(installWithResumeMark(local.updater, (resume) => local.state.marks.push(resume))),
      );
      marks[`button ${installFails}`] = local.state.marks;
    }
    assert.deepEqual(marks, {
      "request before-teardown": [true, false],
      "button before-teardown": [true, false],
      "request after-teardown": [true],
      "button after-teardown": [true],
    });
    return marks;
  });

  await check("an old or damaged mark is not used", async () => {
    const path = join(root, "mark.json");
    writeAgentResume(path, [], new Date(Date.now() - 25 * 60 * 60_000));
    assert.equal(
      openAgentResume(path, () => {}),
      false,
      "An old mark.",
    );
    writeFileSync(path, "{");
    assert.equal(
      openAgentResume(path, () => {}),
      false,
      "A damaged mark.",
    );
    assert.equal(existsSync(path), false);
  });

  await checkProvider("codex");
  await checkProvider("opencode");
  await checkMacUpdate();
  await checkIdleRestart();
  await checkNight();
  report.passed = true;
  // Only a full run has the totals: the update budgets refuse a report without them.
  report.totals = restarts;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stop().catch(() => {});
  report.checkedAt = new Date().toISOString();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of report.checks) process.stdout.write(`PASS ${entry.name} ${JSON.stringify(entry.detail ?? {})}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
  process.exit();
}
