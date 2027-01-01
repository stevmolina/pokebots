// Checks what a restart into an update does with the work of agents. The real agent service and database
// run on a temporary profile. Claude is the real `ClaudeAgentClient`, which the Claude Agent SDK connects
// to a stand-in `claude` executable. A message with SPAWN starts a background subagent, and HOLD keeps
// its turn open. A restart is what `resumeAgentsAfterRestart` does: snapshot, checkpoint, stop, start.
// Checks:
//   1. A cut turn and a chat with only background work, also in a side thread, continue one time in the
//      same session. The note names the stopped subagents and their ids, the chat shows no new message,
//      and the cards say that the update stopped them.
//      A subagent that the agent then resumes with SendMessage gets a live card that reports its end.
//   2. The checkpoint holds: over two restarts and over a crash before the continuation is queued. A
//      continuation that is queued is not queued again.
//   3. Nothing continues after a Stop, past the attempt limit, without the session, from a damaged file,
//      or after a crash with no checkpoint. A mark of an older app still continues the cut turn.
//      Background work that a crash stopped continues one time from the list of running work.
//   4. A start closes an open question and a running subagent in a chat with no turn, and writes no other.
//   5. The checkpoint of 50 chats is written in less than 5 seconds.
// `bun run test:update-agent-recovery`. Writes .openbot-build/update-agent-recovery-e2e/report.json.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type ConversationMessage, defaultProviderModel } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import {
  AGENT_RESUME_FILE,
  AGENT_RUNNING_FILE,
  openAgentResume,
  openAgentResumeAfterStop,
  RunningWorkFile,
  writeAgentResume,
} from "../src/main/agent-resume-file";

const OUT = resolve(import.meta.dirname, "../.openbot-build/update-agent-recovery-e2e");
const root = await mkdtemp(join(tmpdir(), "pokebots-agent-recovery-"));
const home = join(root, "home");
const userData = join(root, "user-data");
const turnsPath = join(root, "turns.jsonl");
const claudeExecutable = join(root, "claude");
const resumeFile = join(userData, AGENT_RESUME_FILE);
/** While this file exists, a note resumes the subagents that it names, and they run. */
const resumeFlag = join(root, "resume-work");
const MODEL = defaultProviderModel("claude");
const NOTE = "Pokebots restarted to install an update";

// Before the service modules load: the stores and the CLI search read these.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) { process.stdout.write("2.1.302 (Claude Code)\\n"); process.exit(0); }
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const write = (message) => process.stdout.write(JSON.stringify({ session_id: sessionId, uuid: randomUUID(), ...message }) + "\\n");
const assistant = (content) =>
  write({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_" + randomUUID(), type: "message", role: "assistant",
    model: ${JSON.stringify(MODEL)}, content, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const result = (text) =>
  write({ type: "result", subtype: "success", is_error: false, result: text, duration_ms: 1, duration_api_ms: 1,
    num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [] });
const spawn = (title) => {
  const id = "toolu_" + randomUUID();
  const task = "task-" + randomUUID().slice(0, 8);
  assistant([{ type: "tool_use", id, name: "Agent",
    input: { description: title, prompt: "PROMPT-TEXT", run_in_background: true } }]);
  write({ type: "user", parent_tool_use_id: null, tool_use_result: { isAsync: true },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Launched." }] } });
  runs(task, "run-1", id, title);
};
const runs = (task, run, id, title) => {
  write({ type: "system", subtype: "task_started", task_id: task, run_id: run, tool_use_id: id, description: title,
    task_type: "local_agent", is_backgrounded: true });
  write({ type: "system", subtype: "background_tasks_changed",
    tasks: [{ task_id: task, run_id: run, task_type: "local_agent", description: title }] });
};
// With RESUME_FLAG, a note resumes each subagent that it names, which ends when the check removes the file.
const resume = (text) => {
  const flag = ${JSON.stringify(resumeFlag)};
  if (!fs.existsSync(flag)) return;
  for (const [, title, task] of text.matchAll(/- Subagent "([^"]+)", id (\\S+)/g)) {
    const id = "toolu_" + randomUUID();
    assistant([{ type: "tool_use", id, name: "SendMessage", input: { to: task, summary: "Continue", message: "Continue." } }]);
    runs(task, "run-2", id, title);
    write({ type: "user", parent_tool_use_id: null,
      tool_use_result: { success: true, message: "Resuming agent", resumedAgentId: task },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Resumed." }] } });
    const timer = setInterval(() => {
      if (fs.existsSync(flag)) return;
      clearInterval(timer);
      write({ type: "system", subtype: "task_notification", task_id: task, run_id: "run-2", tool_use_id: id,
        status: "completed", summary: "Survey report.", output_file: "" });
      write({ type: "system", subtype: "background_tasks_changed", tasks: [] });
      assistant([{ type: "text", text: "The survey is complete." }]);
      result("The survey is complete.");
    }, 20);
  }
};
const turn = (text) => {
  fs.appendFileSync(${JSON.stringify(turnsPath)}, JSON.stringify({ sessionId, text }) + "\\n");
  const current = text.split("--- current message ---").at(-1);
  if (!text.includes(${JSON.stringify(NOTE)})) {
    const spawned = /SPAWN (\\S+)/.exec(current);
    if (spawned) spawn("Survey " + spawned[1]);
    if (current.includes("HOLD")) return assistant([{ type: "text", text: "Working." }]);
  } else resume(text);
  assistant([{ type: "text", text: "Done." }]);
  result("Done.");
};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.type === "control_request")
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    else if (message.type === "user") {
      const content = message.message.content;
      turn(typeof content === "string" ? content : content.map((part) => part.text || "").join("\\n"));
    }
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
`;

/** The real client. Only the account, usage and model reads are answered here. */
class StandInClaude extends ClaudeAgentClient {
  constructor(...options: ConstructorParameters<typeof ClaudeAgentClient>) {
    super(...options);
    const real = this.request;
    const answer = <T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) => {
      if (this.running) {
        if (method === "account/read")
          return providerSync(() => decoder({ account: { type: "claude", email: "claude@example.com" } }));
        if (method === "account/rateLimits/read")
          return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
        if (method === "model/list")
          return providerSync(() => decoder({ data: [{ model: MODEL, displayName: "Claude" }] }));
      }
      return real.call(this, method, params, decoder, timeoutMs);
    };
    Object.assign(this, { request: answer });
  }
}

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

function openService(claude: boolean) {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 4 },
    offProviders: AGENT_PROVIDERS.filter((provider) => !claude || provider !== "claude"),
    clientFactory: (_provider, cli) => new StandInClaude(cli),
  });
  return { database, mailbox, service };
}

let app: ReturnType<typeof openService> | null = null;
const current = () => {
  assert.ok(app);
  return app;
};

const logs: string[] = [];
/** `claude: false` is a start whose provider does not come up, so no continuation can be queued. */
async function start(claude = true) {
  app = openService(claude);
  await runCauseEffect(
    app.service.initialize({ continueTurns: openAgentResume(resumeFile, (message) => logs.push(message)) }),
  );
  return app;
}

async function stop() {
  const last = app;
  app = null;
  if (!last) return;
  await runCauseEffect(last.service.stop());
  last.database.close();
}

/** `resumeAgentsAfterRestart(true)` and the quit. */
function prepareUpdate() {
  const { service } = current();
  const checkpoint = () => writeAgentResume(resumeFile, service.restartSnapshot());
  const cancel = checkpoint();
  service.continueTurnsAfterStop(true, checkpoint);
  return cancel;
}

async function quitIntoUpdate() {
  prepareUpdate();
  await stop();
}

const restart = async () => {
  await quitIntoUpdate();
  return start();
};

const turns = (): { sessionId: string; text: string }[] =>
  (existsSync(turnsPath) ? readFileSync(turnsPath, "utf8") : "")
    .split("\n")
    // The last part is empty, or a line that a stand-in still writes.
    .slice(0, -1)
    .map((line) => JSON.parse(line));
const notes = () => turns().filter((turn) => turn.text.includes(NOTE));

const report: { checks: { name: string; detail?: unknown }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};
async function check(name: string, run: () => Promise<unknown>) {
  const detail = await run();
  report.checks.push({ name, detail });
  process.stdout.write(`ok - ${name}\n`);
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
async function waitForAsync<T>(label: string, read: () => Promise<T | undefined>): Promise<T> {
  let value: T | undefined;
  for (let left = 400; left > 0 && value === undefined; left -= 1) {
    value = await read();
    if (value === undefined) await new Promise((done) => setTimeout(done, 50));
  }
  assert.ok(value !== undefined, `Timed out waiting for ${label}.`);
  return value;
}
/** Long enough for a drain that would start a turn. */
const settle = () => new Promise((done) => setTimeout(done, 500));

const busy = (agentId: string) =>
  current()
    .service.listQueue(agentId)
    .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

async function createAgent(name: string) {
  const agent = await runCauseEffect(
    current().service.createAgent({
      name,
      description: "Checks the recovery after an update.",
      avatarSeed: name.toLowerCase().replaceAll(" ", "-"),
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: MODEL,
    }),
  );
  await waitFor(`${name}'s first turn`, () => turns().length > 0 && !busy(agent.id));
  return agent;
}

async function send(agentId: string, text: string): Promise<string> {
  const before = turns().length;
  const receipt = await runCauseEffect(current().service.sendMessage({ agentId, text }));
  const id = receipt.deliveries[0]?.id;
  assert.ok(id);
  await waitFor(`the turn of "${text}"`, () => turns().length > before);
  return id;
}

const status = (id: string) => current().mailbox.getDelivery(id)?.delivery.status;
const chat = async (agentId: string) => (await runCauseEffect(current().service.readConversation(agentId))).messages;
const cards = async (agentId: string) => (await chat(agentId)).flatMap((message) => message.subagents ?? []);
const userMessages = async (agentId: string) => (await chat(agentId)).filter((message) => message.author === "user");

/** A chat whose turn ended while its subagent runs. */
async function background(name: string) {
  const agent = await createAgent(name);
  const id = await send(agent.id, `SPAWN ${name.replaceAll(" ", "-")}`);
  await waitFor(`${name} to have only background work`, () => status(id) === "completed");
  await waitFor(`${name}'s subagent`, () => current().service.hasActiveWork().includes("background-work"));
  return { agent, id, sessionId: turns().at(-1)?.sessionId };
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });

try {
  await start();

  await check("background-only work counts as active work and continues one time", async () => {
    const { agent, id, sessionId } = await background("Background");
    assert.ok(!current().service.hasActiveWork().includes("agent-turn"));
    const [work] = current()
      .service.restartSnapshot()
      .flatMap((thread) => thread.work);
    assert.ok(work);
    const users = (await userMessages(agent.id)).length;
    await quitIntoUpdate();
    assert.equal(statSync(resumeFile).mode & 0o777, 0o600);
    assert.ok(!readFileSync(resumeFile, "utf8").includes("PROMPT-TEXT"), "No prompt in the checkpoint.");
    const before = notes().length;
    await start();
    await waitFor("the continuation", () => notes().length > before && status(id) === "completed");
    await settle();
    const [note, ...more] = notes().slice(before);
    assert.equal(more.length, 0, "One continuation.");
    assert.equal(note?.sessionId, sessionId, "The same session.");
    assert.ok(note);
    assert.ok(note.text.includes("Your last turn had ended"));
    assert.ok(note.text.includes(work.taskId) && note.text.includes(work.title), "The note names the subagent.");
    assert.ok(note.text.includes("cannot confirm"));
    assert.equal((await userMessages(agent.id)).length, users, "No new message of the user.");
    const [card] = await cards(agent.id);
    assert.equal(card?.status, "stopped");
    assert.ok(card?.error?.includes("update"), "The card says that the update stopped it.");
    assert.equal(existsSync(resumeFile), false, "The checkpoint is used.");
    await restart();
    await settle();
    assert.equal(notes().length, before + 1, "A continuation that ran does not run again.");
    return { note: note.text };
  });

  await check("a subagent that the agent resumes gets a live card, which reports its end", async () => {
    const { agent } = await background("Resumed");
    writeFileSync(resumeFlag, "");
    await restart();
    const resumed = await waitForAsync("the live card", async () =>
      (await cards(agent.id)).find((card) => card.status === "running"),
    );
    assert.equal(resumed.title, "Survey Resumed");
    assert.deepEqual(
      (await cards(agent.id)).map((card) => card.status),
      ["stopped", "running"],
      "The old card keeps its end.",
    );
    await waitFor("the resumed work to be background-only", () =>
      current().service.hasActiveWork().includes("background-work"),
    );
    // A second update while the resumed subagent runs records it again, with the same id.
    const [work] = current()
      .service.restartSnapshot()
      .flatMap((thread) => thread.work);
    assert.equal(work?.toolUseId, resumed.id);
    await rm(resumeFlag);
    const done = await waitForAsync("the end of the card", async () =>
      (await cards(agent.id)).find((card) => card.status === "completed"),
    );
    assert.equal(done.id, resumed.id);
    assert.equal(done.steps.at(-1)?.text, "Survey report.");
    await waitFor("no active work", () => !current().service.hasActiveWork().includes("background-work"));
    return (await cards(agent.id)).map(({ title, status: state }) => ({ title, status: state }));
  });

  await check("a cut turn continues and names its subagent", async () => {
    const agent = await createAgent("Cut");
    const id = await send(agent.id, "SPAWN cut HOLD");
    await waitFor("the card", () =>
      current()
        .service.restartSnapshot()
        .some((thread) => thread.work.length > 0),
    );
    const sessionId = turns().at(-1)?.sessionId;
    const before = notes().length;
    await restart();
    await waitFor("the continuation", () => notes().length > before && status(id) === "completed");
    await settle();
    assert.equal(notes().length, before + 1);
    assert.equal(notes().at(-1)?.sessionId, sessionId);
    assert.ok(notes().at(-1)?.text.includes("Survey cut"));
    assert.ok(notes().at(-1)?.text.includes("stopped before it ended"));
    assert.ok((await cards(agent.id))[0]?.error?.includes("update"));
  });

  await check("background work in a side thread continues in its session", async () => {
    const agent = await createAgent("Side");
    const task = await runCauseEffect(current().service.startTask({ agentId: agent.id, text: "SPAWN side" }));
    // A separate title query can see the same prompt. Only the session that owns the subagent counts.
    const sessionId = await waitFor(
      "the side session",
      () =>
        current()
          .service.restartSnapshot()
          .find((thread) => thread.agentId === agent.id && thread.work.some((work) => work.title === "Survey side"))
          ?.sessionId,
    );
    await waitFor(
      "the side turn to end",
      () => !busy(agent.id) && current().service.readTask(agent.id, task.id).activeTurnId === null,
    );
    const before = notes().length;
    await restart();
    await waitFor("the continuation", () => notes().length > before && !busy(agent.id));
    await settle();
    assert.equal(notes().length, before + 1);
    assert.equal(notes().at(-1)?.sessionId, sessionId);
    assert.ok(
      current()
        .service.readTask(agent.id, task.id)
        .messages.some((message) => message.subagents?.[0]?.error),
    );
  });

  await check("a second restart and a crash before the continuation is queued lose nothing", async () => {
    await background("Twice");
    let before = notes().length;
    await quitIntoUpdate();
    await start(false);
    assert.equal(existsSync(resumeFile), true, "The checkpoint stays.");
    await quitIntoUpdate();
    await start();
    await waitFor("the continuation", () => notes().length > before);
    await settle();
    assert.equal(notes().length, before + 1, "Two restarts queue one continuation.");

    await background("Crash");
    before = notes().length;
    await quitIntoUpdate();
    await start(false);
    await stop();
    await start();
    await waitFor("the continuation", () => notes().length > before);
    await settle();
    assert.equal(notes().length, before + 1);
    assert.equal(existsSync(resumeFile), false);
  });

  await check("a queued continuation whose checkpoint stayed is not queued again", async () => {
    const { id } = await background("Stayed");
    const before = notes().length;
    await quitIntoUpdate();
    const kept = readFileSync(resumeFile, "utf8");
    await start();
    await waitFor("the continuation", () => notes().length > before && status(id) === "completed");
    await stop();
    writeFileSync(resumeFile, kept);
    await start();
    await settle();
    assert.equal(notes().length, before + 1);
    assert.equal(existsSync(resumeFile), false);
  });

  await check("a turn that the user stopped does not continue", async () => {
    const agent = await createAgent("Stopped");
    const id = await send(agent.id, "SPAWN stopped HOLD");
    const turnId = await waitFor("the turn", () => current().mailbox.getDelivery(id)?.delivery.turnId);
    const before = notes().length;
    // The Stop is on its way when the restart comes.
    const stopping = runCauseEffect(current().service.interrupt(agent.id, turnId)).catch(() => {});
    await quitIntoUpdate();
    await stopping;
    await start();
    await waitFor("the delivery to end", () => !busy(agent.id));
    await settle();
    assert.equal(notes().length, before);
    return { status: status(id) };
  });

  await check("work past the attempt limit or without its session is shown, not resumed", async () => {
    const limit = await background("Limit");
    let before = notes().length;
    await quitIntoUpdate();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await start(false);
      await stop();
    }
    await start();
    await settle();
    assert.equal(notes().length, before);
    const notResumed = async (agentId: string) =>
      (await chat(agentId)).filter((message) => message.text.includes("did not continue by itself")).length;
    assert.equal(await notResumed(limit.agent.id), 1);
    assert.equal(existsSync(resumeFile), false);

    const gone = await background("Gone");
    before = notes().length;
    await quitIntoUpdate();
    writeFileSync(resumeFile, readFileSync(resumeFile, "utf8").replaceAll(`${gone.sessionId}`, "another-session"));
    await start();
    await settle();
    assert.equal(notes().length, before);
    assert.equal(await notResumed(gone.agent.id), 1);
  });

  await check("a crash with no checkpoint or a damaged file resumes nothing", async () => {
    for (const damaged of [false, true]) {
      const agent = await createAgent(damaged ? "Damaged" : "Plain");
      const id = await send(agent.id, "SPAWN plain HOLD");
      await waitFor("the turn", () => current().mailbox.getDelivery(id)?.delivery.turnId);
      const before = notes().length;
      await stop();
      if (damaged) writeFileSync(resumeFile, "{");
      await start();
      await waitFor("the delivery to end", () => !busy(agent.id));
      await settle();
      assert.equal(notes().length, before);
      assert.equal(existsSync(resumeFile), false);
    }
  });

  await check("background work that a crash stopped continues one time", async () => {
    const { agent, sessionId } = await background("Killed");
    const [work] = current()
      .service.restartSnapshot()
      .flatMap((thread) => thread.work);
    const runningFile = join(userData, AGENT_RUNNING_FILE);
    const log = (message: string) => logs.push(message);
    // What the app wrote while it ran. A crash leaves the file, because only a quit removes it.
    const running = new RunningWorkFile(runningFile, log);
    running.begin();
    running.start(() => current().service.restartSnapshot());
    const written = readFileSync(runningFile, "utf8");
    running.quit();
    await stop();
    assert.equal(existsSync(runningFile), false, "A quit removes the list.");
    assert.ok(!written.includes("PROMPT-TEXT"), "No prompt in the list.");
    writeFileSync(runningFile, written);
    const next = new RunningWorkFile(runningFile, log);
    app = openService(true);
    await runCauseEffect(app.service.initialize({ continueTurns: openAgentResumeAfterStop(resumeFile, next, log) }));
    const crashNotes = () => turns().filter((turn) => turn.text.includes("Pokebots stopped unexpectedly"));
    await waitFor("the continuation", () => crashNotes().length > 0 && !busy(agent.id));
    await settle();
    assert.equal(crashNotes().length, 1);
    assert.equal(crashNotes()[0]?.sessionId, sessionId, "The same session.");
    assert.ok(work && crashNotes()[0]?.text.includes(work.taskId), "The note names the subagent.");
    assert.equal(existsSync(resumeFile), false);
    next.quit();
  });

  await check("a mark of an older app continues the cut turn", async () => {
    const agent = await createAgent("Older");
    const id = await send(agent.id, "HOLD older");
    await waitFor("the turn", () => current().mailbox.getDelivery(id)?.delivery.turnId);
    const before = notes().length;
    current().service.continueTurnsAfterStop(true);
    await stop();
    writeFileSync(resumeFile, JSON.stringify({ version: 1, at: new Date().toISOString() }));
    await start();
    await waitFor("the continuation", () => notes().length > before && status(id) === "completed");
    assert.equal(existsSync(resumeFile), false);
  });

  await check("a cancelled update leaves no checkpoint at shutdown", async () => {
    const cancel = prepareUpdate();
    current().service.continueTurnsAfterStop(false);
    cancel();
    await stop();
    assert.equal(existsSync(resumeFile), false);
    await start();
  });

  await check("background work started after the checkpoint continues once", async () => {
    const before = notes().length;
    prepareUpdate();
    const late = await background("Late work");
    await stop();
    await start();
    await waitFor(
      "the late background continuation",
      () => notes().length > before && status(late.id) === "completed" && !existsSync(resumeFile),
    );
    assert.equal(notes().length, before + 1);
    assert.equal(notes().at(-1)?.sessionId, late.sessionId);
    assert.ok(notes().at(-1)?.text.includes("Survey Late-work"));
  });

  await check("a turn without a delivery after the checkpoint shows that it stopped", async () => {
    const { id: agentId, threadId } = await createAgent("Late turn");
    assert.ok(threadId);
    const before = notes().length;
    await quitIntoUpdate();

    // Record a provider turn that reached SQLite after the checkpoint. It has no mailbox request.
    const database = new PokebotsDatabase(userData);
    try {
      await runCauseEffect(database.initialize());
      const turnId = crypto.randomUUID();
      database.persistConversationChanges({
        agentId,
        threadId,
        activeTurnId: turnId,
        changedMessages: [],
        eventType: "turn.started",
        detail: { turnId },
      });
    } finally {
      database.close();
    }

    await start();
    const notices = await waitForAsync("the stopped turn notice and checkpoint settlement", async () => {
      if (existsSync(resumeFile)) return undefined;
      const notices = (await chat(agentId)).filter((message) => message.text.includes("did not continue by itself"));
      return notices.length > 0 ? notices.length : undefined;
    });
    assert.equal(notices, 1);
    assert.equal(current().database.readConversationRuntime(agentId, threadId).activeTurnId, null);
    assert.equal(busy(agentId), false);
    assert.equal(notes().length, before);
  });

  await check("a start closes what is open in a chat with no turn, and nothing else", async () => {
    const asked = await createAgent("Asked");
    const answered = await createAgent("Answered");
    const helped = await createAgent("Helped");
    const { database } = current();
    const createdAt = new Date().toISOString();
    const add = ({ id: agentId, threadId }: typeof asked, message: Partial<ConversationMessage>) => {
      assert.ok(threadId);
      const id = `${agentId}:open-item`;
      const changed = { id, author: "assistant", text: "Item", createdAt, status: "completed" } as const;
      database.persistConversationChanges({
        agentId,
        threadId,
        activeTurnId: null,
        changedMessages: [{ ...changed, ...message }],
        eventType: "message.updated",
        detail: {},
      });
      return () => current().database.readConversationMessages(agentId, threadId, [id])[0];
    };
    const questionPrompt = { requestId: "open-question", questions: [], resolution: null };
    const question = add(asked, { itemType: "question_prompt", questionPrompt });
    const resolution = { status: "expired" } as const;
    const closed = add(answered, {
      itemType: "question_prompt",
      questionPrompt: { ...questionPrompt, resolution },
    });
    const work = { id: "open-subagent", title: "Survey", agentType: null, prompt: null, steps: [], error: null };
    const helper = add(helped, {
      itemType: "subagents",
      subagents: [{ ...work, status: "running", startedAt: createdAt, endedAt: null, background: true }],
    });
    const settled = [asked, answered, helped].map(({ id, threadId }) => () => {
      return current().database.readConversationRevision(id, threadId);
    });
    assert.deepEqual([...database.readThreadsWithOpenItems()].sort(), [asked.threadId, helped.threadId].sort());
    const revisions = settled.map((read) => read());
    await stop();
    await start();
    assert.deepEqual(question()?.questionPrompt?.resolution, resolution);
    assert.equal(helper()?.subagents?.[0]?.status, "stopped");
    assert.deepEqual(closed()?.questionPrompt?.resolution, resolution);
    assert.deepEqual([...current().database.readThreadsWithOpenItems()], []);
    const written = settled.map((read, index) => read() !== revisions[index]);
    assert.deepEqual(written, [true, false, true], "The chat with nothing open is not written.");
  });

  await check("the checkpoint of 50 chats takes less than 5 seconds", async () => {
    const agent = await createAgent("Fifty");
    // Each thread keeps a running background subagent, so each keeps its session.
    for (let index = 0; index < 50; index += 1) {
      const text = `SPAWN number-${index}.`;
      await runCauseEffect(current().service.startTask({ agentId: agent.id, text }));
      await waitFor(`thread ${index}`, () => turns().some((turn) => turn.text.includes(text)));
      await waitFor(`thread ${index} to end`, () => !busy(agent.id));
    }
    await waitFor(
      "50 chats with work",
      () =>
        current()
          .service.restartSnapshot()
          .filter((thread) => thread.work.length > 0).length >= 50,
    );
    const began = performance.now();
    const threads = current().service.restartSnapshot();
    writeAgentResume(resumeFile, threads);
    const ms = Math.round(performance.now() - began);
    assert.ok(ms < 5_000, `${ms} ms`);
    return { ms, chats: threads.length };
  });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${report.error}\n`);
  process.exitCode = 1;
} finally {
  await stop().catch(() => {});
  mkdirSync(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  await rm(root, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
