/**
 * A restart into an update during a turn with `POKEBOTS_RUNNER=codex` or `claude`: the real agent
 * service in separate host processes (one ends, the next starts), the runner as the app ships it (Bun
 * and the bundled script in `out/main`) and a fake CLI of the provider. The turn must go on in the
 * next host, with no lost text, no second turn, and each tool effect one time. Also the cards that
 * wait for a person, background work, the cases where the next host cannot adopt the turn, and what
 * holds an automatic update while the runner has the turns. Most cases run for both providers.
 * No provider account and no network. Report: `.openbot-build/runner-restart-e2e/report.json`.
 */
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RUNNER_PROTOCOL } from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import {
  alive,
  type Build,
  type Case,
  databaseOwners,
  FAKE_CODEX,
  gaps,
  type Host,
  hostProcess,
  killStarted,
  PROXY_STARTS,
  type Provider,
  providerArgument,
  type State,
  testCase,
  until,
} from "./runner-e2e-harness";
import { FAKE_CLAUDE, run, type Step } from "./runner-fake-claude";
import { FAKE_OPENCODE } from "./runner-fake-opencode";

const OUT = resolve(import.meta.dirname, "../.openbot-build/runner-restart-e2e");
/** Each host loads the whole service, so only some cases run at one time. */
const PARALLEL = 6;

type Result = Record<string, number | string | boolean>;

/** What holds an automatic update now; a restart always counts the turns. */
async function heldBy(host: Host): Promise<string[]> {
  const work = await host.call("work");
  assert.ok(isDynamicRecord(work) && Array.isArray(work.all) && Array.isArray(work.update), JSON.stringify(work));
  assert.ok(work.all.includes("agent-turn"), "A restart sees the turn.");
  return work.update.filter(isString);
}

/** The tokens that the database counts for all turns of the chat of the agent. */
const tokens = async (_test: Case, host: Host, agentId: string) => Number(await host.call("usage", { agentId }));

/** A turn that streams over `restarts` restarts. With none, it is the run to compare with. */
async function stream(test: Case, restarts: number): Promise<Result> {
  const parts = ["Héllo ", "wörld 🌍. ", "Third part. ", "Fourth part."] as const;
  const gates = ["a", "b", "c"];
  // A copy of an earlier build that no runner uses.
  const stale = join(test.folder, "installed", "stale");
  mkdirSync(stale, { recursive: true });
  utimesSync(stale, new Date(0), new Date(0));
  let host = await test.start();
  const agent = await host.create("Stream");
  await host.call("send", {
    agentId: agent,
    text: run(
      ["delta", parts[0]],
      ["gate", "a"],
      ["delta", parts[1]],
      ["gate", "b"],
      ["delta", parts[2]],
      ["gate", "c"],
      ["delta", parts[3]],
      ["gate", "end"],
    ),
  });
  let expected = parts[0];
  await test.answer(host, agent, expected);
  // The runner runs from the copies, so an update can replace the app, and the old copy is gone.
  const running = execFileSync("ps", ["-ww", "-o", "command=", "-p", String(test.runnerPid())]).toString();
  const [bun = "", , , script = ""] = running.trim().split(" ");
  assert.ok(
    [bun, script].every((path) => path.startsWith(join(test.folder, "installed"))),
    running,
  );
  assert.equal(existsSync(stale), false, "The copy that no runner uses is gone.");
  await until("an automatic update that does not wait", async () => (await heldBy(host)).length === 0);
  for (const [index, gate] of gates.entries()) {
    await test.waits(gate);
    if (index < restarts) {
      // The next part comes while no host is there.
      await host.restart(() => {});
      test.open(gate);
      host = await test.start();
    } else test.open(gate);
    expected += parts[index + 1] ?? "";
    await test.answer(host, agent, expected);
  }
  test.open("end");
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), expected);
  assert.equal(test.turns().length, 2, "No second turn/start.");
  // A host that takes a turn over listens for its CLI at once. Without a restart, nothing asks.
  assert.equal(test.output.filter((line) => line === PROXY_STARTS).length, restarts);
  const usage = await tokens(test, host, agent);
  await host.quit();
  assert.ok(usage > 0, "The usage is counted.");
  assertRecordGone(test.folder);
  assert.ok(!test.output.some((line) => line.includes(parts[0]) || line.includes("$map")), "No record in the log.");
  return {
    restarts,
    text: state.text.at(-1) ?? "",
    usage,
    interrupted: test.interrupted(state),
    lostCharacters: expected.length - (state.text.at(-1)?.length ?? 0),
    repeated: test.turns().length - 2,
  };
}

/** The turn ends while no host is there. */
async function endsInGap(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Gap");
  await host.call("send", { agentId: agent, text: run(["delta", "one "], ["gate", "a"], ["delta", "two"]) });
  await test.answer(host, agent, "one ");
  await test.waits("a");
  await host.restart();
  test.open("a");
  await until(
    "the end of the turn with no host",
    () => test.protocol().filter((entry) => entry.completed).length === 2,
  );
  host = await test.start();
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), "one two");
  assert.equal(test.turns().length, 2);
  const usage = await tokens(test, host, agent);
  await host.quit();
  return { usage, interrupted: test.interrupted(state), lostCharacters: 0, repeated: test.turns().length - 2 };
}

/** A restart while a tool call runs, before or after its effect. */
async function toolCall(test: Case, at: "before" | "after"): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Tool");
  if (at === "after") test.open("before-t");
  await host.call("send", { agentId: agent, text: run(["delta", "start "], ["tool", "t"], ["delta", "end"]) });
  await until("the tool", () => test.toolLog().includes(at === "before" ? "start t" : "effect t"));
  assert.ok((await heldBy(host)).includes("agent-turn"), "A tool call that runs holds an automatic update.");
  // Before the effect, the tool finishes while the old host stops. After it, the old host ends
  // with the call open, so the answer is lost and the next host must not run the tool again.
  await host.restart(() => {
    if (at !== "before") return;
    test.open("before-t");
    test.open("after-t");
  });
  host = await test.start();
  const result = await until("the tool result", () => test.protocol().find((entry) => entry.toolResult === "t"));
  const state = await test.finished(host, agent);
  const effects = test.toolLog().filter((line) => line === "effect t").length;
  assert.equal(effects, 1, "The effect happens one time.");
  assert.equal(test.toolLog().filter((line) => line === "start t").length, 1);
  assert.equal(result.result?.success, at === "before", JSON.stringify(result.result));
  if (at === "after") assert.match(result.result?.contentItems?.[0]?.text ?? "", /result is unknown/u);
  assert.equal(state.text.at(-1), "start end");
  assert.equal(test.turns().length, 2);
  await host.quit();
  const repeated = effects - 1 + (test.turns().length - 2);
  return { effects, interrupted: test.interrupted(state), lostCharacters: 0, repeated };
}

/** A restart while an approval waits for the person. */
async function openApproval(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Approval");
  await host.call("send", { agentId: agent, text: run(["delta", "ask "], ["approval"], ["delta", "done"]) });
  await until("the card", async () => (await host.state(agent)).approvals.length === 1);
  // The card moves to the next app, so it does not hold the update.
  await until("an automatic update that does not wait", async () => (await heldBy(host)).length === 0);
  await host.restart();
  host = await test.start();
  const [requestId] = await until("the card again", async () => {
    const { approvals } = await host.state(agent);
    return approvals.length > 0 && approvals;
  });
  await host.call("approve", { requestId: requestId ?? "" });
  const state = await test.finished(host, agent);
  assert.equal(state.approvals.length, 1, "One card.");
  const decisions = test.protocol().filter((entry) => entry.decision);
  assert.deepEqual(
    decisions.map((entry) => entry.decision),
    ["accept"],
    "One answer.",
  );
  // A tool call ends one message of an ACP agent, so the answer can be in two.
  assert.equal(state.text.slice(test.provider === "opencode" ? -2 : -1).join(""), "ask done");
  await host.quit();
  const repeated = state.approvals.length - 1 + (decisions.length - 1);
  return { cards: state.approvals.length, interrupted: test.interrupted(state), lostCharacters: 0, repeated };
}

/** A restart while a card waits for the person: one card, one answer, and the tool is not refused. */
async function openCard(test: Case, kind: "question" | "vault" | "takeover"): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Card");
  if (kind === "takeover") {
    const { threadId } = await host.state(agent);
    writeFileSync(
      join(test.folder, "tabs.json"),
      JSON.stringify([{ id: "t", ownerAgentId: agent, ownerThreadId: threadId, url: "https://example.com" }]),
    );
  }
  const step: Step =
    kind === "question"
      ? ["question"]
      : kind === "vault"
        ? ["call", "request_vault_item", { kind: "login", title: "A login" }]
        : ["call", "request_takeover", { tabId: "t" }];
  await host.call("send", { agentId: agent, text: run(["delta", "ask "], step, ["delta", "done"]) });
  const cards = (state: State) =>
    kind === "question" ? state.questions : kind === "vault" ? state.blocks : state.takeovers;
  await until("the card", async () => cards(await host.state(agent)).length === 1);
  await host.restart();
  host = await test.start();
  const [requestId = ""] = await until("the card again", async () => {
    const open = cards(await host.state(agent));
    return open.length > 0 && open;
  });
  if (kind === "takeover") await host.call("takeover", { requestId: String(requestId) });
  else
    await host.call("respond", {
      requestId: String(requestId),
      answers: JSON.stringify(kind === "question" ? { [await questionId(test)]: ["Blue"] } : {}),
    });
  const state = await test.finished(host, agent);
  assert.equal(cards(state).length, 1, "One card.");
  const results = test.protocol().filter((entry) => entry.answered || entry.toolResult);
  assert.equal(results.length, 1, "One answer.");
  if (kind === "question") assert.match(results[0]?.answered ?? "", /Blue/u);
  else assert.equal(results[0]?.result?.success, true, JSON.stringify(results[0]?.result));
  assert.ok(state.text.includes("ask done"), JSON.stringify(state.text));
  await host.quit();
  const repeated = cards(state).length - 1 + (results.length - 1);
  return { cards: cards(state).length, interrupted: test.interrupted(state), lostCharacters: 0, repeated };
}

/** The id of the only question of the fake CLI: Claude's SDK form names it by its text. */
const questionId = async (test: Case) => (test.provider === "claude" ? "question-0" : "color");

/** A tool ends while the old host stops, and the socket loses its answer: the next host has it. */
async function lostAnswer(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Lost");
  await host.call("send", { agentId: agent, text: run(["delta", "start "], ["tool", "t"], ["delta", "end"]) });
  await until("the tool", () => test.toolLog().includes("start t"));
  await host.call("loseAnswers");
  await host.restart(() => {
    test.open("before-t");
    test.open("after-t");
  });
  host = await test.start();
  const result = await until("the tool result", () => test.protocol().find((entry) => entry.toolResult === "t"));
  const state = await test.finished(host, agent);
  const effects = test.toolLog().filter((line) => line === "effect t").length;
  assert.equal(effects, 1);
  assert.equal(result.result?.success, true, JSON.stringify(result.result));
  assert.equal(state.text.at(-1), "start end");
  await host.quit();
  return { effects, interrupted: test.interrupted(state), lostCharacters: 0, repeated: effects - 1 };
}

/** A turn in a channel. */
async function channelTurn(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Member");
  await host.call("channel", {
    agentId: agent,
    channelId: "room",
    text: run(["delta", "in the "], ["gate", "a"], ["delta", "room"]),
  });
  await test.waits("a");
  await host.restart();
  test.open("a");
  host = await test.start();
  const channel = await until("the end of the channel task", async () => {
    const value = await host.call("channelState", { channelId: "room" });
    return isDynamicRecord(value) && Array.isArray(value.tasks) && value.tasks.includes("completed") && value;
  });
  assert.ok(Array.isArray(channel.text) && channel.text.includes("in the room"), JSON.stringify(channel.text));
  assert.equal(test.turns().filter((entry) => entry.text?.includes("run:")).length, 1, "No second turn/start.");
  await host.quit();
  return { interrupted: 0, lostCharacters: 0 };
}

/** A background subagent of Claude runs after its turn, over the restart, and then wakes the agent. */
async function backgroundSubagent(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Background");
  await host.call("send", { agentId: agent, text: run(["background", "sub"], ["delta", "started"]) });
  await test.waits("sub");
  await until("the background work", async () => {
    const value = await host.state(agent);
    return value.activeTurnId === null && value.backgroundWork > 0;
  });
  const cli = test.turns().at(-1)?.pid ?? 0;
  // A restart counts the work with no turn. An automatic update does not, because the runner keeps it.
  const work = await host.call("work");
  assert.ok(isDynamicRecord(work) && Array.isArray(work.all) && Array.isArray(work.update), JSON.stringify(work));
  assert.ok(work.all.includes("background-work"), JSON.stringify(work.all));
  await until("an automatic update that does not wait", async () => {
    const now = await host.call("work");
    return isDynamicRecord(now) && Array.isArray(now.update) && now.update.length === 0;
  });
  await host.restart();
  host = await test.start();
  assert.ok(alive(cli), "The CLI with the subagent stays.");
  await until("the background work again", async () => (await host.state(agent)).backgroundWork > 0);
  test.open("sub");
  const state = await test.answer(host, agent, "the subagent ended");
  await until("no background work", async () => (await host.state(agent)).backgroundWork === 0);
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A turn of the runner that no chat knows is stopped by the next host. */
async function strayTurn(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Stray");
  await host.call("send", {
    agentId: agent,
    text: run(["stray"], ["delta", "mine "], ["gate", "a"], ["delta", "end"]),
  });
  await test.answer(host, agent, "mine ");
  await host.restart();
  host = await test.start();
  await until("the stop of the stray turn", () => test.protocol().some((entry) => entry.interrupted === "stray-turn"));
  test.open("a");
  const state = await test.finished(host, agent);
  assert.equal(state.text.at(-1), "mine end");
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0 };
}

/** A turn that passed the size limit cannot be sent again, so the update resume continues it. */
async function notReplayable(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Large");
  await host.call("send", {
    agentId: agent,
    text: run(["delta", "before "], ["gate", "a"], ["delta", "x".repeat(40_000)], ["delta", "tail"], ["gate", "end"]),
  });
  await test.answer(host, agent, "before ");
  await test.waits("a");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  test.open("a");
  await test.waits("end");
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  await host.quit();
  return { resumed: true, interrupted: test.interrupted(state) };
}

/** A message that waits in the queue, and a steer that the turn did not take yet. */
async function queueAndSteer(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Queue");
  await host.call("send", { agentId: agent, text: run(["delta", "work "], ["gate", "a"], ["steers"]) });
  await test.answer(host, agent, "work ");
  const { activeTurnId } = await host.state(agent);
  await host.call("send", { agentId: agent, text: "go left" });
  const queued = (await host.state(agent)).queue.filter((entry) => entry.status === "queued");
  await host.call("steer", {
    agentId: agent,
    deliveryId: queued[0]?.id ?? "",
    expectedTurnId: activeTurnId ?? "",
  });
  await host.call("send", { agentId: agent, text: run(["delta", "queued answer"]) });
  assert.ok((await heldBy(host)).includes("queued-delivery"), "A queued message holds an automatic update.");
  await host.restart();
  host = await test.start();
  test.open("a");
  const state = await until("both answers", async () => {
    const value = await host.state(agent);
    return value.text.at(-1) === "queued answer" && value.activeTurnId === null && value;
  });
  assert.equal(state.text.at(-2), "work [go left]", JSON.stringify(state.text));
  assert.equal(test.protocol().filter((entry) => entry.steer).length, 1, "One steer.");
  assert.equal(test.turns().length, 3, "The queued message runs one time.");
  const repeated = test.protocol().filter((entry) => entry.steer).length - 1 + (test.turns().length - 3);
  await host.quit();
  return { interrupted: test.interrupted(state), lostCharacters: 0, repeated };
}

/** Two agents and one side thread run turns at the same time. */
async function parallelTurns(test: Case): Promise<Result> {
  let host = await test.start();
  const first = await host.create("First");
  const second = await host.create("Second");
  const script = (name: string) =>
    run(["delta", `${name} `], ["gate", "a"], ["delta", `${name} again`], ["gate", "end"]);
  await host.call("send", { agentId: first, text: script("first") });
  await host.call("send", { agentId: second, text: script("second") });
  const task = await host.call("task", { agentId: first, text: script("side") });
  assert.ok(isDynamicRecord(task) && isString(task.threadId), "The side thread.");
  const chats = [
    [first, "", "first"],
    [second, "", "second"],
    [first, task.threadId, "side"],
  ] as const;
  for (const [agent, thread, name] of chats) await test.answer(host, agent, `${name} `, thread);
  await host.restart();
  host = await test.start();
  test.open("a");
  for (const [agent, thread, name] of chats) await test.answer(host, agent, `${name} ${name} again`, thread);
  test.open("end");
  for (const [agent, thread] of chats)
    await until("an idle chat", async () => (await host.state(agent, thread)).activeTurnId === null);
  const states = await Promise.all(chats.map(([agent, thread]) => host.state(agent, thread)));
  // The side thread also asks the provider for its title, in a turn of its own.
  const scripted = test
    .turns()
    .filter((entry) =>
      test.provider === "codex"
        ? entry.text?.startsWith("run:")
        : entry.text?.includes("run:") && !entry.text.startsWith("Write a concise"),
    );
  assert.equal(scripted.length, 3, "No second turn/start.");
  await host.quit();
  return {
    turns: 3,
    interrupted: states.reduce((sum, state) => sum + test.interrupted(state), 0),
    lostCharacters: 0,
    repeated: scripted.length - 3,
  };
}

/** A host that is killed wrote no record: the turn is cut, as today. */
async function killedHost(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Killed");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  const oldRunner = test.runnerPid();
  await host.kill();
  host = await test.start();
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(oldRunner !== null && alive(oldRunner), false, "The old runner ended.");
  assert.ok(test.interrupted(state) > 0, "The turn is interrupted.");
  assert.equal(test.turns().length, 2, "No second turn/start.");
  await host.quit();
  return { stoppedAsToday: true };
}

/** The runner dies between the two hosts: the update resume runs. */
async function killedRunner(test: Case): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Runner");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  const pid = test.runnerPid();
  assert.ok(pid, "The runner stayed.");
  process.kill(pid, "SIGKILL");
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(state.text.at(-1), "ok");
  await host.quit();
  return { resumed: true };
}

/** The next app speaks another protocol: it stops the old runner and the update resume runs. */
async function otherProtocol(test: Case, next: Build): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Protocol");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  const oldRunner = test.runnerPid();
  host = await test.start(next);
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(oldRunner !== null && alive(oldRunner), false, "The old runner ended.");
  assert.equal(state.text.at(-1), "ok");
  assert.ok(
    test.output.some((line) => line.includes("another protocol")),
    "The log says why.",
  );
  await host.quit();
  assertRecordGone(test.folder);
  return { resumed: true };
}

/**
 * A bundle of the same code with the next protocol version that speaks no older one. A host holds no
 * protocol range, and a broker bundle no oldest peer.
 */
function withNextProtocol(source: string, target: string): void {
  const version = RUNNER_PROTOCOL + 1;
  const next = readFileSync(source, "utf8")
    .replace(new RegExp(`^var RUNNER_PROTOCOL = ${RUNNER_PROTOCOL}(?=[,;])`, "mu"), `var RUNNER_PROTOCOL = ${version}`)
    // The host bundle declares it on the same line; the broker does not use it.
    .replace(
      /(?<=^var RUNNER_PROTOCOL = \d+, )RUNNER_PROTOCOL_OLDEST_PEER = \d+/mu,
      `RUNNER_PROTOCOL_OLDEST_PEER = ${version}`,
    )
    .replace(/^var RUNNER_PROTOCOL_RANGE = \[\d+, \d+\]/mu, `var RUNNER_PROTOCOL_RANGE = [${version}, ${version}]`);
  assert.match(next, new RegExp(`^var RUNNER_PROTOCOL = ${version}[,;]`, "mu"), "The protocol constant.");
  writeFileSync(target, next);
}

/** The rows of the record of a restart, in the database of a stopped or running app. */
function handoffRows(folder: string): number {
  const database = new Database(join(folder, "user-data", "openbot.db"));
  try {
    const row = database
      .query(
        `SELECT
           (SELECT count(*) FROM orchestration_events WHERE aggregate_type = 'runner-handoff') +
           (SELECT count(*) FROM orchestration_command_receipts WHERE command_id = 'runner-handoff') AS total`,
      )
      .get();
    return isDynamicRecord(row) && isNumber(row.total) ? row.total : -1;
  } finally {
    database.close();
  }
}

/** After the app quit: no row, and the text of the record is in no file of its data. */
function assertRecordGone(folder: string): void {
  assert.equal(handoffRows(folder), 0, "No row of the record.");
  const userData = join(folder, "user-data");
  for (const name of readdirSync(userData).filter((file) => file.startsWith("openbot.db")))
    assert.equal(readFileSync(join(userData, name)).includes("$map"), false, `The record stays in ${name}.`);
}

/** Changes a turn in the record, as an app with another shape would have written it. */
function changeRecord(folder: string, change: (turn: DynamicRecord) => void): void {
  const database = new Database(join(folder, "user-data", "openbot.db"));
  try {
    const row = database
      .query("SELECT result_json FROM orchestration_command_receipts WHERE command_id = 'runner-handoff'")
      .get();
    assert.ok(isDynamicRecord(row) && isString(row.result_json), "The record is there.");
    const record = JSON.parse(row.result_json);
    const turns = JSON.parse(record.sessions[0].turns);
    change(turns.running.$map[0][1]);
    record.sessions[0].turns = JSON.stringify(turns);
    database
      .query("UPDATE orchestration_command_receipts SET result_json = ? WHERE command_id = 'runner-handoff'")
      .run(JSON.stringify(record));
  } finally {
    database.close();
  }
}

/** A record that does not fit is refused: the CLI ends, then the update resume continues the turn. */
async function refusedRecord(test: Case, change: (turn: DynamicRecord) => void): Promise<Result> {
  let host = await test.start();
  const agent = await host.create("Refused");
  await host.call("send", { agentId: agent, text: run(["delta", "before "], ["gate", "a"], ["delta", "after"]) });
  await test.answer(host, agent, "before ");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  changeRecord(test.folder, change);
  host = await test.start();
  await until("the continuation turn", () => test.turns().length === 3);
  const state = await test.finished(host, agent);
  await until("the end of the old CLI", () => !alive(cli));
  assert.equal(state.text.at(-1), "ok");
  await host.quit();
  assertRecordGone(test.folder);
  return { refused: true };
}

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pokebots-runner-restart-"));
  const clis = { codex: join(root, "codex"), claude: join(root, "claude"), opencode: join(root, "opencode") };
  const script = resolve(import.meta.dirname, "../out/main/pokebots-runner.js");
  const started = performance.now();
  // One bundle for all hosts: each would else compile the whole service again at its start.
  const host = join(OUT, "host.js");
  const report: {
    cases: Record<string, Result | string>;
    seconds?: number;
    gapMs?: number[];
    totals?: Result;
    databaseOwners?: number[];
    runnerBytes?: number;
  } = { cases: {} };
  const cases: Case[] = [];
  try {
    await writeFile(clis.codex, FAKE_CODEX);
    await writeFile(clis.claude, FAKE_CLAUDE);
    await writeFile(clis.opencode, FAKE_OPENCODE);
    for (const cli of Object.values(clis)) await chmod(cli, 0o755);
    execFileSync(process.execPath, ["run", "build:pokebots-runner"], {
      cwd: resolve(import.meta.dirname, ".."),
      stdio: "pipe",
    });
    report.runnerBytes = statSync(script).size;
    execFileSync(process.execPath, ["build", import.meta.filename, "--target=bun", "--outfile", host], {
      stdio: "pipe",
    });
    const next: Build = { host: join(OUT, "host-next.js"), script: join(root, "pokebots-runner-next.js") };
    withNextProtocol(host, next.host);
    withNextProtocol(script, next.script);
    const both: Record<string, (test: Case) => Promise<Result>> = {
      "stream with no restart": (test) => stream(test, 0),
      "stream over one restart": (test) => stream(test, 1),
      "stream over three restarts": (test) => stream(test, 3),
      "turn that ends with no host": endsInGap,
      "tool call before its effect": (test) => toolCall(test, "before"),
      "tool call after its effect": (test) => toolCall(test, "after"),
      "answer that the socket loses": lostAnswer,
      "open question": (test) => openCard(test, "question"),
      "open vault request": (test) => openCard(test, "vault"),
      "open browser takeover": (test) => openCard(test, "takeover"),
      "queued message and steer": queueAndSteer,
      "two turns and a side thread": parallelTurns,
      "channel turn": channelTurn,
      "killed host": killedHost,
      "killed runner": killedRunner,
      "turn that cannot be sent again": notReplayable,
      "next app with another protocol": (test) => otherProtocol(test, next),
    };
    const scenarios: [string, Provider, (test: Case) => Promise<Result>][] = [
      ...(["codex", "claude", "opencode"] as const).flatMap((provider) =>
        Object.entries(both).map(([name, scenario]): [string, Provider, typeof scenario] => [
          `${provider}: ${name}`,
          provider,
          scenario,
        ]),
      ),
      ["codex: open approval", "codex", openApproval],
      ["opencode: open approval", "opencode", openApproval],
      ["codex: turn that no chat knows", "codex", strayTurn],
      [
        "codex: record with a missing field",
        "codex",
        (test) => refusedRecord(test, (turn) => Reflect.deleteProperty(turn, "unprompted")),
      ],
      [
        "codex: record with an extra field",
        "codex",
        (test) => refusedRecord(test, (turn) => Object.assign(turn, { extra: true })),
      ],
      [
        "codex: record with a wrong type",
        "codex",
        (test) => refusedRecord(test, (turn) => Object.assign(turn, { startedAt: "now" })),
      ],
      ["claude: background subagent", "claude", backgroundSubagent],
    ];
    const only = process.argv[2];
    const waiting = scenarios.filter(([name]) => !only || name.includes(only));
    const work = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [name, provider, scenario] = next;
        // A loaded machine can start the next host later than the runner holds a tool call.
        const flags = name.endsWith("cannot be sent again") ? "--turn-limit-bytes=20000" : "--tool-hold-ms=60000";
        const folder = name.replaceAll(/[: ]+/gu, "-");
        const test = await testCase(root, { host, script }, clis, folder, provider, flags);
        cases.push(test);
        try {
          report.cases[name] = await scenario(test);
        } catch (error) {
          report.cases[name] = `FAILED: ${String(error instanceof Error ? error.stack : error)}`;
          writeFileSync(
            join(OUT, `${name.replaceAll(/[: ]+/gu, "-")}.log`),
            [...test.output, ...test.protocol().map((entry) => JSON.stringify(entry))].join("\n"),
          );
          process.stderr.write(
            `--- ${name}\n${report.cases[name]}\n${test.output.slice(-25).join("\n")}\n${JSON.stringify(test.protocol().slice(-8))}`,
          );
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    const results = Object.values(report.cases);
    assert.ok(!results.some((result) => typeof result === "string"), "A case failed.");
    assert.ok(results.length > 0, "No case has this name.");
    for (const provider of ["codex", "claude", "opencode"]) {
      const names = ["no restart", "one restart", "three restarts"].map((end) =>
        Object.keys(report.cases).find((name) => name.startsWith(`${provider}: stream `) && name.endsWith(end)),
      );
      // A filter for one case leaves the others out; CI runs all cases of one provider (`codex:`).
      const [plain, ...restarted] = names.map((name) => (name ? report.cases[name] : undefined));
      if (!only || only === `${provider}:`)
        assert.ok(isDynamicRecord(plain) && restarted.every(isDynamicRecord), "Each stream case ran.");
      if (!isDynamicRecord(plain)) continue;
      for (const result of restarted) {
        if (!isDynamicRecord(result)) continue;
        assert.equal(result.text, plain.text, "The text is the same as with no restart.");
        assert.equal(result.usage, plain.usage, "The usage counts one time.");
      }
    }
    const sum = (key: string) =>
      results.reduce<number>((total, result) => total + (isDynamicRecord(result) ? Number(result[key] ?? 0) : 0), 0);
    report.totals = {
      interrupted: sum("interrupted"),
      lostCharacters: sum("lostCharacters"),
      repeated: sum("repeated"),
    };
    assert.deepEqual(report.totals, { interrupted: 0, lostCharacters: 0, repeated: 0 });
  } finally {
    report.seconds = Math.round((performance.now() - started) / 100) / 10;
    report.gapMs = gaps;
    report.databaseOwners = databaseOwners;
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    // Only the processes that this test started: its hosts, and the runners and CLIs of its folders.
    killStarted(cases);
    await rm(root, { recursive: true, force: true });
    await rm(host, { force: true });
    await rm(join(OUT, "host-next.js"), { force: true });
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[2] === "host")
  await hostProcess(process.argv[3] ?? "", process.argv[4] ?? "", providerArgument(process.argv[5]));
else {
  await main();
  process.exit(0);
}
