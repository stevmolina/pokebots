// Checks turn scheduling under load: the turns that stay free for people, the share of background
// work, starts in steps, pressure, low memory, a start that hangs, a restart and a provider exit.
// Runs the real agent service, SQLite, mailbox, routine and `send_message` paths on a temporary profile
// with 30 agents, the real `ServerMemory` with given pressure readings, and a scripted Codex client in
// this process. No provider CLI and no network: the stand-in `codex` only answers `--version`.
// `ServerMemory` is loaded without its agent process step, because that step signals and re-prioritises
// the real agent processes of this computer. Its turn limit and memory level are set by the check.
// `bun run test:turn-scheduling`. Writes .openbot-build/turn-scheduling-load-e2e/report.json.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, AGENT_TASK_LIMIT_DEFAULT } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import type { PressureSample } from "../src/main/server-pressure";

const OUT = resolve(import.meta.dirname, "../.openbot-build/turn-scheduling-load-e2e");
const fixtureRoot = process.env.OPENBOT_TURN_SCHEDULING_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "pokebots-turn-scheduling-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup, so the host must start with the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_TURN_SCHEDULING_FIXTURE_ROOT: root },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    process.exitCode = await child.exited;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}
const root = fixtureRoot;
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
mkdirSync(home, { recursive: true });
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
await writeFile(fakeCodex, `#!${process.execPath}\nprocess.stdout.write("codex-cli 0.160.1\\n");\n`, { mode: 0o755 });

const PROCESS_STEP = "yield* this.#agentProcesses.update(this.#bytesToFree(), this.#now())";
plugin({
  name: "turn-scheduling-no-process-signals",
  setup(build) {
    build.onLoad({ filter: /src\/main\/server-memory\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      if (!source.includes(PROCESS_STEP)) throw new Error("The agent process step of ServerMemory moved.");
      return { loader: "ts", contents: source.replace(PROCESS_STEP, "[] as StoppedAgentProcess[]") };
    });
  },
});

const { AgentService } = await import("../src/backend/agent-service");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { providerSync } = await import("../src/backend/provider-client-effects");
type MachineSample = import("../src/main/server-memory").MachineSample;
const { ServerMemory } = await import("../src/main/server-memory");

const AGENTS = 30;
const GIB = 1024 ** 3;
const PERSON_LIMIT_MS = 10_000;
const HOST_TASK_LIMIT = 3;
const RESTART_NOTE = "Pokebots restarted to install an update";

function parseRecord(text: string) {
  const value = JSON.parse(text);
  assert.ok(isDynamicRecord(value), text);
  return value;
}

async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 25_000): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await Bun.sleep(5);
  }
}

// ---------------------------------------------------------------------------------------------------
// The scripted provider. One object holds what a real app-server keeps on disk, so it outlives a
// client that stops or exits.

interface Turn {
  turnId: string;
  threadId: string;
  tags: string[];
  text: string;
  startedAt: number;
  state: "starting" | "active" | "completed" | "interrupted";
  /** The provider answered `turn/start`. Work without that answer starts again after a restart. */
  acknowledged: boolean;
  client: ScriptedCodex;
  respond: (() => void) | null;
  fail: ((error: Error) => void) | null;
}

interface ScriptedProvider {
  turns: Turn[];
  sessions: number;
  startDelayMs: number;
  hangs: Set<string>;
  scripts: Map<string, (turn: Turn) => Promise<void>>;
  onStarting: (turn: Turn) => void;
}

const provider: ScriptedProvider = {
  turns: [],
  sessions: 0,
  /** How long `turn/start` takes for background work. */
  startDelayMs: 40,
  hangs: new Set(),
  /** Calls that a turn makes before it waits, by the tag of its message. */
  scripts: new Map(),
  onStarting: (_turn: Turn) => {},
};

const TAG = /\[\[m:([a-z0-9-]+)\]\]/g;

interface RequestParams {
  threadId?: unknown;
  turnId?: unknown;
  input?: unknown;
}

interface SendMessageArguments {
  recipientAgentIds: string[];
  text: string;
  expectsReply: boolean;
}

interface NotificationParams {
  threadId: string;
  turnId?: string;
  itemId?: string;
  delta?: string;
  turn?: { id: string; status?: string };
  item?: { type: string; id: string; text: string; phase: string };
}

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

class ScriptedCodex extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "codex";
  running = false;
  readonly toolCalls = new Map<RequestId, (result: unknown) => void>();

  start(): void {
    this.running = true;
  }

  stop() {
    return Effect.sync(() => this.lose(new Error("The scripted Codex app-server stopped.")));
  }

  /** The process is gone: its open `turn/start` requests fail, and its turns are interrupted. */
  lose(error: Error): void {
    this.running = false;
    for (const turn of provider.turns) {
      if (turn.client !== this || (turn.state !== "active" && turn.state !== "starting")) continue;
      turn.state = "interrupted";
      turn.fail?.(error);
    }
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    const record = isDynamicRecord(params) ? params : {};
    const answer = (value: unknown) => providerSync(() => decoder(value));
    if (method !== "turn/start") return answer(this.#answer(method, record));
    return Effect.suspend(() =>
      Effect.callback<T, Effect.Error<ReturnType<typeof answer>>>((resume) => {
        const input = Array.isArray(record.input) ? record.input : [];
        const text = input.map((item) => (isDynamicRecord(item) && isString(item.text) ? item.text : "")).join("\n");
        const current = text.split("--- current message ---").at(-1) ?? text;
        const turn: Turn = {
          turnId: `turn-${provider.turns.length + 1}`,
          threadId: String(record.threadId),
          tags: [...new Set([...current.matchAll(TAG)].map((match) => match[1] ?? ""))],
          text,
          startedAt: performance.now(),
          state: "starting",
          acknowledged: false,
          client: this,
          respond: null,
          fail: null,
        };
        // A title request quotes the message and is no work turn.
        if (text.includes("title summarizing the user's request")) turn.tags = [];
        provider.turns.push(turn);
        provider.onStarting(turn);
        turn.fail = (error) =>
          resume(
            providerSync((): T => {
              throw error;
            }),
          );
        turn.respond = () => {
          if (turn.state !== "starting") return;
          turn.state = "active";
          turn.acknowledged = true;
          turn.fail = null;
          resume(answer({ turn: { id: turn.turnId, status: "inProgress", items: [] } }));
          this.#notify("turn/started", { threadId: turn.threadId, turn: { id: turn.turnId } });
          void this.#work(turn);
        };
        if (turn.tags.some((tag) => provider.hangs.has(tag))) return;
        const background = turn.tags.some((tag) => ledger.get(tag)?.kind !== "person");
        if (background && provider.startDelayMs > 0) setTimeout(turn.respond, provider.startDelayMs);
        else queueMicrotask(turn.respond);
      }),
    );
  }

  #answer(method: string, params: RequestParams): unknown {
    switch (method) {
      case "account/read":
        return { account: { type: "chatgpt", email: "codex@example.com" } };
      case "account/rateLimits/read":
        return { rateLimits: null, rateLimitsByLimitId: null };
      case "model/list":
        return { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] };
      case "plugin/list":
        return { marketplaces: [] };
      case "config/read":
        return { config: { mcp_servers: {} }, layers: [] };
      case "thread/start":
        return { thread: { id: `thread-${++provider.sessions}`, turns: [] } };
      case "thread/resume":
      case "thread/read":
        return { thread: { id: params.threadId, turns: [] } };
      case "thread/turns/list":
        return {
          data: provider.turns
            .filter((turn) => turn.threadId === params.threadId)
            .map((turn) => ({
              id: turn.turnId,
              status: turn.state === "completed" ? "completed" : "interrupted",
              items: [],
            }))
            .reverse(),
          nextCursor: null,
        };
      case "thread/items/list":
        return { data: [], nextCursor: null };
      case "turn/interrupt": {
        const turn = provider.turns.find((candidate) => candidate.turnId === params.turnId);
        if (turn) queueMicrotask(() => this.end(turn, "interrupted"));
        return {};
      }
      default:
        return {};
    }
  }

  async #work(turn: Turn): Promise<void> {
    const person = turn.tags.find((tag) => ledger.get(tag)?.kind === "person");
    if (person)
      setTimeout(() => {
        if (turn.state !== "active") return;
        this.#notify("item/agentMessage/delta", {
          threadId: turn.threadId,
          turnId: turn.turnId,
          itemId: `item-${turn.turnId}`,
          delta: `reply:${person}`,
        });
      }, 5);
    for (const tag of turn.tags) {
      const script = provider.scripts.get(tag);
      provider.scripts.delete(tag);
      await script?.(turn);
    }
  }

  call(turn: Turn, tool: string, args: SendMessageArguments): Promise<unknown> {
    const id = `call-${turn.turnId}-${this.toolCalls.size}`;
    return new Promise((done) => {
      this.toolCalls.set(id, done);
      this.emit("request", {
        id,
        method: "item/tool/call",
        params: {
          threadId: turn.threadId,
          turnId: turn.turnId,
          callId: id,
          namespace: "openbot",
          tool: "tool_call",
          arguments: { name: `openbot.${tool}`, arguments: args },
        },
      });
    });
  }

  end(turn: Turn, status: "completed" | "interrupted"): void {
    if (turn.state !== "active") return;
    turn.state = status;
    if (status === "completed")
      this.#notify("item/completed", {
        threadId: turn.threadId,
        turnId: turn.turnId,
        item: { type: "agentMessage", id: `item-${turn.turnId}`, text: "Done.", phase: "final_answer" },
      });
    this.#notify("turn/completed", { threadId: turn.threadId, turn: { id: turn.turnId, status } });
  }

  #notify(method: string, params: NotificationParams): void {
    this.emit("notification", { method, params });
  }

  notify(): void {}

  respond(id: RequestId, result: unknown): void {
    this.toolCalls.get(id)?.(result);
  }

  respondError(id: RequestId, error: unknown): void {
    this.toolCalls.get(id)?.(error);
  }
}

// ---------------------------------------------------------------------------------------------------
// The host.

interface Controls {
  /** The memory of the server. It sets no count of turns. */
  memoryGib: number;
  memoryLow: boolean;
  chosenTurnLimit: number | "unlimited" | null;
  taskLimit: number;
  /** The free places that a resource fake gives, or null for the room of the real memory reading. */
  room: number | null;
  machine: MachineSample;
  pressure: PressureSample | null;
  clockOffset: number;
  limitChanges: Array<number | null>;
}

const NO_MACHINE_READING: MachineSample = { cpuPercent: null, cores: null, diskFreeBytes: null };
/** The owner's total of the scenarios that check the order and the shares of the slots. */
const OWNER_LIMIT = 8;

const controls: Controls = {
  memoryGib: 8,
  memoryLow: false,
  chosenTurnLimit: OWNER_LIMIT,
  taskLimit: HOST_TASK_LIMIT,
  room: null,
  machine: NO_MACHINE_READING,
  pressure: null,
  clockOffset: 0,
  limitChanges: [],
};
const hostErrors: string[] = [];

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

interface Accepted {
  tag: string;
  kind: "person" | "routine" | "teammate";
  agentId: string;
  scenario: string;
  deliveryId: string;
  acceptedAt: number;
  routine?: { routineId: string; runId: string; scheduledFor: string };
}
const ledger = new Map<string, Accepted>();
const firstReplyAt = new Map<string, number>();
const awaitingReply = new Set<string>();

let client: ScriptedCodex;

async function open(continueTurns: boolean) {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const memory = new ServerMemory({
    hostedPlan: false,
    onError: (message) => hostErrors.push(message),
    onBackgroundTurnLimit: (limit) => controls.limitChanges.push(limit),
    readMemory: () =>
      Effect.sync(() => ({
        total: controls.memoryGib * GIB,
        available: controls.memoryLow ? 700 * 1024 * 1024 : 64 * GIB,
      })),
    readPressure: () => Effect.succeed(controls.pressure),
    readMachine: () => Effect.sync(() => controls.machine),
    now: () => Date.now() + controls.clockOffset,
  });
  const service = new AgentService({
    store,
    mailbox,
    browser,
    // The real reading, unless a scenario sets the places: then each start takes one.
    hostMemory: {
      hostedPlan: false,
      level: () => memory.level(),
      subscribe: (listener) => memory.subscribe(listener),
      backgroundTurnLimit: () => memory.backgroundTurnLimit(),
      startRoom: () => controls.room ?? memory.startRoom(),
      reserveTurn: () => {
        const release = memory.reserveTurn();
        const counted = controls.room !== null;
        if (controls.room !== null) controls.room -= 1;
        return () => {
          if (counted && controls.room !== null) controls.room += 1;
          release();
        };
      },
    },
    hostTurnLimits: { turnLimit: () => controls.chosenTurnLimit, agentTaskLimit: () => controls.taskLimit },
    memoryReviewInterval: () => 0,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((candidate) => candidate !== "codex"),
    clientFactory: () => {
      client = new ScriptedCodex();
      return client;
    },
  });
  service.on("event", (event) => {
    if (awaitingReply.size === 0 || !event.type.includes("conversation")) return;
    const serialized = JSON.stringify(event);
    for (const tag of awaitingReply) {
      if (!serialized.includes(`"reply:${tag}`) && !serialized.includes(`reply:${tag}"`)) continue;
      firstReplyAt.set(tag, performance.now());
      awaitingReply.delete(tag);
    }
  });
  await runCauseEffect(service.initialize({ continueTurns }));
  memory.start();
  return { database, mailbox, service, memory };
}

let host = await open(false);

/** `continueTurns`: the app quits into an update, which continues the open turns after the start. */
async function shutdown(continueTurns = false) {
  host.service.continueTurnsAfterStop(continueTurns);
  await runCauseEffect(host.memory.stop());
  await runCauseEffect(host.service.stop());
  host.database.close();
}

const tick = () => runCauseEffect(host.memory.tick());

// Work.

const agents: string[] = [];
const agent = (index: number) => {
  const id = agents[index];
  assert.ok(id, `No agent ${index}.`);
  return id;
};
let scenario = "setup";
let sequence = 0;
const nextTag = (kind: string) => `${kind}-${++sequence}`;

function accept(entry: Omit<Accepted, "scenario">): string {
  ledger.set(entry.tag, { ...entry, scenario });
  return entry.tag;
}

const routines = new Map<string, string>();

async function routineRun(agentIndex: number, runIn: "chat" | "thread" = "chat", slot = 0): Promise<string> {
  const agentId = agent(agentIndex);
  const key = `${agentId}:${runIn}:${slot}`;
  const tag = nextTag("routine");
  const instruction = `[[m:${tag}]] Do the scheduled work.`;
  let routineId = routines.get(key);
  if (routineId) host.service.updateRoutine({ agentId, routineId, instruction });
  else {
    routineId = host.service.createRoutine({
      agentId,
      name: `Load ${runIn} ${slot}`,
      instruction,
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "03:00" },
      runIn,
    }).id;
    routines.set(key, routineId);
  }
  const acceptedAt = performance.now();
  const run = await runCauseEffect(host.service.testRoutine({ agentId, routineId }));
  assert.ok(run.deliveryId, "A routine run has a delivery.");
  return accept({
    tag,
    kind: "routine",
    agentId,
    deliveryId: run.deliveryId,
    acceptedAt,
    routine: { routineId, runId: run.id, scheduledFor: run.scheduledFor },
  });
}

const OWNER = { id: "load-owner", name: "Owner" };

/** One channel with one agent, and one request in it: from a person, or from a routine of the channel. */
async function channelRequest(agentIndex: number, from: "person" | "routine"): Promise<string> {
  const agentId = agent(agentIndex);
  const channelId = randomUUID();
  const { channels } = host.service;
  await runCauseEffect(
    channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: `Load ${agentIndex}`,
          title: "Checks turn scheduling",
          instructions: "",
          members: [{ agentId }],
          leadAgentId: agentId,
        },
      },
      OWNER,
    ),
  );
  const tag = nextTag(from);
  const text = `[[m:${tag}]] Do the channel work.`;
  accept({ tag, kind: from, agentId, deliveryId: "", acceptedAt: performance.now() });
  const operationId = randomUUID();
  await runCauseEffect(
    channels.command(
      from === "routine"
        ? {
            type: "request",
            operationId,
            channelId,
            text,
            recipientAgentId: agentId,
            requestMessageId: randomUUID(),
            origin: { kind: "routine", routineId: "load-routine", routineName: "Load", runId: randomUUID() },
          }
        : {
            type: "send",
            operationId,
            channelId,
            text,
            recipientAgentId: agentId,
            replyToMessageId: null,
            attachmentDraftIds: [],
          },
      OWNER,
    ),
  );
  const deliveryId = await waitFor(
    `the delivery of ${tag}`,
    () => channels.store.assignments(channelId).find((assignment) => assignment.deliveryId)?.deliveryId,
  );
  const entry = ledger.get(tag);
  assert.ok(entry);
  ledger.set(tag, { ...entry, deliveryId });
  return tag;
}

/** The sender agent's routine turn calls `send_message` once for each recipient. */
async function teammateMessages(senderIndex: number, recipients: number[]): Promise<string[]> {
  // The script is set first: the sender's turn can start before its run returns.
  const sender = `routine-${sequence + 1}`;
  const tags: string[] = [];
  let sent = false;
  provider.scripts.set(sender, async (turn) => {
    for (const index of recipients) {
      const tag = nextTag("teammate");
      const acceptedAt = performance.now();
      // The kind must be known before the recipient's turn starts.
      accept({ tag, kind: "teammate", agentId: agent(index), deliveryId: "", acceptedAt });
      const response = await turn.client.call(turn, "send_message", {
        recipientAgentIds: [agent(index)],
        text: `[[m:${tag}]] Teammate work.`,
        expectsReply: false,
      });
      const content = isDynamicRecord(response) && Array.isArray(response.contentItems) ? response.contentItems : [];
      const first = content[0];
      assert.ok(isDynamicRecord(first) && isString(first.text), `send_message answered ${JSON.stringify(response)}`);
      const receipt = parseRecord(first.text);
      assert.ok(Array.isArray(receipt.deliveries), first.text);
      const delivery = receipt.deliveries[0];
      assert.ok(isDynamicRecord(delivery), first.text);
      const deliveryId = String(delivery.deliveryId ?? delivery.id);
      assert.ok(host.mailbox.getDelivery(deliveryId), `No delivery for ${first.text}`);
      ledger.set(tag, { tag, kind: "teammate", agentId: agent(index), scenario, deliveryId, acceptedAt });
      tags.push(tag);
    }
    sent = true;
  });
  assert.equal(await routineRun(senderIndex), sender);
  await waitFor("the teammate messages", () => sent);
  return [sender, ...tags];
}

async function person(agentIndex: number): Promise<string> {
  const agentId = agent(agentIndex);
  const tag = nextTag("person");
  const acceptedAt = performance.now();
  accept({ tag, kind: "person", agentId, deliveryId: "", acceptedAt });
  awaitingReply.add(tag);
  const receipt = await runCauseEffect(host.service.sendMessage({ agentId, text: `[[m:${tag}]] A person asks.` }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId);
  ledger.set(tag, { tag, kind: "person", agentId, scenario, deliveryId, acceptedAt });
  return tag;
}

// Views of the provider and the queue.

const turnOf = (tag: string) => provider.turns.find((turn) => turn.tags.includes(tag));
const status = (tag: string) => host.mailbox.getDelivery(ledger.get(tag)?.deliveryId ?? "")?.delivery.status;
const isWork = (turn: Turn) => turn.tags.length > 0 || turn.text.includes(RESTART_NOTE);
const open_ = () =>
  provider.turns.filter((turn) => isWork(turn) && (turn.state === "active" || turn.state === "starting"));
const isBackground = (turn: Turn) => !turn.tags.some((tag) => ledger.get(tag)?.kind === "person");
const activeBackground = () => open_().filter((turn) => turn.state === "active" && isBackground(turn));

const peak = { turns: 0, background: 0, starting: 0, ofAgent: 0 };
const orderViolations: string[] = [];
let measuredAgent = -1;
provider.onStarting = (turn) => {
  const running = open_();
  peak.turns = Math.max(peak.turns, running.length);
  const background = running.filter(isBackground);
  peak.background = Math.max(peak.background, background.length);
  peak.starting = Math.max(peak.starting, background.filter((other) => other.state === "starting").length);
  if (measuredAgent >= 0)
    peak.ofAgent = Math.max(
      peak.ofAgent,
      background.filter((other) => other.tags.some((tag) => ledger.get(tag)?.agentId === agent(measuredAgent))).length,
    );
  for (const tag of turn.tags) {
    const entry = ledger.get(tag);
    if (!entry || entry.kind === "person" || entry.scenario !== "saturation") continue;
    // The agent with many lanes is left out: its share holds its later lanes back.
    for (const other of ledger.values()) {
      if (other.scenario !== "saturation" || other.kind === "person" || !other.deliveryId) continue;
      if (other.agentId === agent(0)) continue;
      // The queue orders by the stored time, which is later than the request for a run that waits its turn.
      const older = host.mailbox.getDelivery(other.deliveryId)?.delivery;
      const createdAt = host.mailbox.getDelivery(entry.deliveryId)?.delivery.createdAt;
      if (older?.status === "queued" && createdAt !== undefined && older.createdAt < createdAt)
        orderViolations.push(`${tag} started before the older ${other.tag}`);
    }
  }
};
const resetPeak = () => Object.assign(peak, { turns: 0, background: 0, starting: 0, ofAgent: 0 });

const finish = (turn: Turn | undefined) => turn?.client.end(turn, "completed");

/** Ends each turn and lets the queue run until no accepted message waits. */
async function drainAll(): Promise<void> {
  provider.hangs.clear();
  await waitFor("the queue to drain", () => {
    for (const turn of provider.turns) {
      if (turn.state === "starting" && turn.respond) turn.respond();
      if (turn.state === "active") finish(turn);
    }
    return host.mailbox.unresolvedDeliveries().length === 0 && open_().length === 0 && waiting().length === 0;
  });
}
const waiting = () => [...ledger.keys()].filter((tag) => status(tag) === "queued");

async function started(tag: string, timeoutMs = PERSON_LIMIT_MS): Promise<Turn> {
  return waitFor(
    `${tag} to reach turn/start`,
    () => {
      const turn = turnOf(tag);
      return turn && turn.state !== "starting" ? turn : null;
    },
    timeoutMs,
  );
}

const latencies: Array<{ tag: string; scenario: string; startMs: number; replyMs: number }> = [];
/** A person message must reach the provider and show its first reply text within the limit. */
async function measure(tag: string): Promise<number> {
  const entry = ledger.get(tag);
  assert.ok(entry);
  const turn = await started(tag);
  await waitFor(`the first reply of ${tag}`, () => firstReplyAt.has(tag), PERSON_LIMIT_MS);
  const startMs = Math.round(turn.startedAt - entry.acceptedAt);
  const replyMs = Math.round((firstReplyAt.get(tag) ?? 0) - entry.acceptedAt);
  latencies.push({ tag, scenario: entry.scenario, startMs, replyMs });
  assert.ok(startMs < PERSON_LIMIT_MS, `${tag} started after ${startMs} ms.`);
  return startMs;
}

// ---------------------------------------------------------------------------------------------------

const results: Array<{ name: string; passed: boolean; ms: number; detail?: unknown; error?: string }> = [];

async function run(name: string, check: () => Promise<unknown>) {
  scenario = name;
  resetPeak();
  const startedAt = performance.now();
  try {
    const detail = await check();
    results.push({ name, passed: true, ms: Math.round(performance.now() - startedAt), detail });
  } catch (error) {
    results.push({
      name,
      passed: false,
      ms: Math.round(performance.now() - startedAt),
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  } finally {
    Object.assign(controls, {
      memoryGib: 8,
      memoryLow: false,
      chosenTurnLimit: OWNER_LIMIT,
      taskLimit: HOST_TASK_LIMIT,
      room: null,
      machine: NO_MACHINE_READING,
      pressure: null,
    });
    provider.scripts.clear();
    await tick();
    await drainAll().catch((error) =>
      results.push({ name: `${name}: drain`, passed: false, ms: 0, error: String(error) }),
    );
  }
  const result = results.find((candidate) => candidate.name === name);
  process.stdout.write(`${result?.passed ? "ok  " : "FAIL"} ${name} (${result?.ms} ms)\n`);
  if (result?.error) process.stdout.write(`${result.error}\n`);
}

const percentile = (values: number[], share: number) =>
  values.toSorted((left, right) => left - right)[Math.max(0, Math.ceil(values.length * share) - 1)] ?? null;
const summary = (values: number[]) => ({
  count: values.length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  max: percentile(values, 1),
});

const beganAt = performance.now();
let fatal: string | undefined;
let conservation: unknown;
try {
  for (let index = 0; index < AGENTS; index += 1) {
    const created = await runCauseEffect(
      host.service.createAgentProfile({
        name: `Load ${index}`,
        description: "Checks turn scheduling.",
        avatarSeed: `load-${index}`,
        avatarHue: null,
        provider: "codex",
      }),
    );
    agents.push(created.id);
    await runCauseEffect(host.service.updateAgent({ agentId: created.id, backupModels: null }));
  }

  await run("saturation", async () => {
    measuredAgent = 0;
    // Agent 1 sends to agents 15 to 25. Agent 0 has six routine threads. Each other agent has a
    // routine run; the people write to agents 26 to 29, whose own chat stays idle.
    const teammates = teammateMessages(
      1,
      Array.from({ length: 11 }, (_, index) => 15 + index),
    );
    const work: string[] = [];
    for (let slot = 0; slot < 6; slot += 1) work.push(await routineRun(0, "thread", slot));
    for (let index = 2; index < 15; index += 1) work.push(await routineRun(index));
    for (let index = 26; index < 30; index += 1) work.push(await routineRun(index, "thread"));
    work.push(...(await teammates));
    await waitFor("six background turns", () => activeBackground().length === 6);
    assert.equal(open_().length, 6, "No turn beyond the background share runs.");
    const ofFirst = activeBackground().filter((turn) => turn.tags.some((tag) => ledger.get(tag)?.agentId === agent(0)));
    assert.equal(ofFirst.length, HOST_TASK_LIMIT, "The agent with many lanes uses its share and no more.");

    const people = [await person(26), await person(27)];
    const startMs = [];
    for (const tag of people) startMs.push(await measure(tag));
    assert.equal(activeBackground().length, 6, "Background work still runs while the people start.");
    assert.equal(open_().length, 8);

    // Two more people take the next free slots, ahead of all older background work.
    const more = [await person(28), await person(29)];
    const before = provider.turns.length;
    for (const tag of more) assert.equal(status(tag), "queued", "The reserve is full.");
    const [first, second] = activeBackground();
    finish(first);
    await measure(more[0] ?? "");
    finish(second);
    await measure(more[1] ?? "");
    const next = provider.turns.slice(before).filter(isWork);
    assert.deepEqual(
      next.map((turn) => turn.tags[0]),
      more,
      "The people take the next free slots, in order.",
    );

    await drainAll();
    assert.equal(peak.turns, 8, "Never more than 8 turns.");
    assert.ok(peak.background <= 6, `${peak.background} background turns ran.`);
    assert.ok(peak.starting <= 2, `${peak.starting} background starts ran together.`);
    assert.ok(peak.ofAgent <= HOST_TASK_LIMIT, `One agent ran ${peak.ofAgent} background turns.`);
    assert.deepEqual(orderViolations, [], "Background work starts oldest first.");
    measuredAgent = -1;
    return { background: work.length, personStartMs: startMs, peak: { ...peak } };
  });

  await run("small hosts and explicit limits", async () => {
    const cases: Array<{
      memoryGib: number;
      chosen: number | "unlimited" | null;
      background: number;
      reserve: number;
    }> = [
      { memoryGib: 8, chosen: 1, background: 1, reserve: 0 },
      { memoryGib: 4, chosen: 2, background: 1, reserve: 1 },
      { memoryGib: 8, chosen: 4, background: 3, reserve: 1 },
      { memoryGib: 8, chosen: 3, background: 2, reserve: 1 },
      { memoryGib: 8, chosen: "unlimited", background: 10, reserve: 1 },
    ];
    const seen = [];
    for (const limits of cases) {
      controls.memoryGib = limits.memoryGib;
      controls.chosenTurnLimit = limits.chosen;
      await tick();
      resetPeak();
      const work = [];
      for (let index = 0; index < 10; index += 1) work.push(await routineRun(index));
      await waitFor(
        `${limits.background} background turns with ${limits.chosen ?? `${limits.memoryGib} GiB`}`,
        () => activeBackground().length === limits.background,
      );
      const tag = await person(20);
      if (limits.reserve === 0) {
        assert.equal(status(tag), "queued", "A host with one slot has no reserve.");
        const before = provider.turns.length;
        finish(activeBackground()[0]);
        await measure(tag);
        assert.equal(provider.turns.slice(before).filter(isWork)[0]?.tags[0], tag, "The person goes first.");
      } else await measure(tag);
      await drainAll();
      assert.ok(peak.background <= limits.background, `${peak.background} background turns ran.`);
      seen.push({ ...limits, peak: { ...peak } });
    }

    controls.memoryGib = 8;
    controls.chosenTurnLimit = null;
    controls.memoryLow = true;
    await tick();
    const before = provider.turns.length;
    const held = [await routineRun(0), await routineRun(1), await person(21)];
    await tick();
    await Bun.sleep(100);
    assert.equal(provider.turns.length, before, "Low memory holds every turn.");
    for (const tag of held) assert.equal(status(tag), "queued");
    controls.memoryLow = false;
    const recoveredAt = performance.now();
    await tick();
    for (const tag of held) await started(tag);
    awaitingReply.delete(held[2] ?? "");
    return { cases: seen, lowMemoryRecoveryMs: Math.round(performance.now() - recoveredAt) };
  });

  await run("a healthy big server counts no turns", async () => {
    controls.memoryGib = 64;
    controls.chosenTurnLimit = null;
    await tick();
    for (let index = 0; index < 24; index += 1) await routineRun(index);
    await waitFor("24 background turns", () => activeBackground().length === 24);
    await measure(await person(25));
    assert.equal(open_().length, 25);
    await drainAll();

    controls.chosenTurnLimit = 4;
    resetPeak();
    for (let index = 0; index < 10; index += 1) await routineRun(index);
    await waitFor("the share of the owner's total", () => activeBackground().length === 3);
    await measure(await person(25));
    await drainAll();
    assert.equal(peak.turns, 4, "A total that an owner set still holds.");
    return { automaticTurns: 25, ownerLimit: 4 };
  });

  await run("no room holds, and recovery starts at most the room", async () => {
    controls.chosenTurnLimit = null;
    controls.room = 0;
    const before = provider.turns.length;
    const work = [];
    for (let index = 0; index < 8; index += 1) work.push(await routineRun(index));
    const talking = await person(20);
    await tick();
    await Bun.sleep(100);
    assert.equal(provider.turns.length, before, "A machine with no room starts nothing.");
    const reasons = new Set(host.service.listQueueWaits().map((wait) => wait.reason));
    assert.deepEqual([...reasons], ["server-full"]);

    controls.room = 1;
    await tick();
    await measure(talking);
    await Bun.sleep(100);
    assert.equal(open_().length, 1, "One place goes to the person.");
    controls.room = 3;
    await tick();
    await waitFor("two background turns", () => activeBackground().length === 2);
    await Bun.sleep(100);
    assert.equal(activeBackground().length, 2, "Background work leaves the last place of a busy machine.");
    await measure(await person(21));
    assert.equal(controls.room, 0);
    assert.equal(open_().length, 4);
    controls.room = null;
    await tick();
    for (const tag of work) await started(tag);
    return { queuedBehindNoRoom: work.length + 1 };
  });

  await run("CPU and disk hold new turns", async () => {
    controls.chosenTurnLimit = null;
    const reading = { cpuPercent: 99, cores: 8, diskFreeBytes: 100 * GIB };
    const seen: string[] = [];
    const holds = async (machine: MachineSample, label: string) => {
      controls.machine = machine;
      await tick();
      const before = provider.turns.length;
      const tag = await person(20 + seen.length);
      await Bun.sleep(100);
      assert.equal(provider.turns.length, before, label);
      seen.push(tag);
      return tag;
    };
    const resumes = async (machine: MachineSample, tag: string) => {
      controls.machine = machine;
      await tick();
      await measure(tag);
    };
    // The readings of the last minute count, so each part starts after that minute.
    const forget = () => {
      controls.clockOffset += 61_000;
    };
    forget();
    const busy = await holds(reading, "A busy CPU holds a new turn.");
    await resumes({ ...reading, cpuPercent: 20 }, busy);
    const full = await holds({ ...reading, cpuPercent: 20, diskFreeBytes: GIB / 2 }, "A full disk holds a new turn.");
    controls.machine = { ...reading, cpuPercent: 20, diskFreeBytes: GIB + 1024 * 1024 };
    await tick();
    await Bun.sleep(100);
    assert.equal(status(full), "queued", "The disk must pass its margin.");
    await resumes({ ...reading, cpuPercent: 20 }, full);
    return { held: seen.length };
  });

  await run("pressure", async () => {
    const calm: PressureSample = { cpuSome: 0, cpuFull: 0, hostCpuSome: 0, memorySome: 0 };
    const high: PressureSample = { ...calm, cpuSome: 90 };
    const advance = async (ms: number) => {
      controls.clockOffset += ms;
      await tick();
    };
    controls.chosenTurnLimit = null;
    await tick();
    controls.limitChanges.length = 0;
    const work = [];
    for (let index = 0; index < 6; index += 1) work.push(await routineRun(index));
    await waitFor("six background turns", () => activeBackground().length === 6);
    controls.pressure = high;
    await tick();
    await tick();
    assert.equal(host.memory.backgroundTurnLimit(), 3, "The first cut halves the share.");
    await advance(16_000);
    assert.equal(host.memory.backgroundTurnLimit(), 1);
    await advance(16_000);
    assert.equal(host.memory.backgroundTurnLimit(), 1, "Never below one.");
    assert.equal(activeBackground().length, 6, "Running turns are not stopped.");
    for (let index = 6; index < 20; index += 1) work.push(await routineRun(index));
    const tag = await person(25);
    await measure(tag);
    finish(turnOf(tag));

    resetPeak();
    for (const turn of activeBackground()) finish(turn);
    await waitFor("one background turn", () => activeBackground().length === 1);
    await Bun.sleep(100);
    assert.equal(activeBackground().length, 1, "Under pressure one background turn runs.");

    controls.pressure = calm;
    await advance(0);
    for (const expected of [2, 3, 4, 5, null]) {
      await advance(31_000);
      assert.equal(host.memory.backgroundTurnLimit(), expected, "Calm gives one turn back at a time.");
      // With no cut left, nothing counts the turns: all that waited run.
      await waitFor(`${expected ?? 14} background turns`, () => activeBackground().length === (expected ?? 14));
    }
    assert.deepEqual(controls.limitChanges, [3, 1, 2, 3, 4, 5, null]);

    await advance(16_000);
    controls.pressure = high;
    await tick();
    await tick();
    assert.equal(host.memory.backgroundTurnLimit(), 3);
    controls.pressure = null;
    await tick();
    assert.equal(host.memory.backgroundTurnLimit(), null, "No reading gives the normal limits.");

    await drainAll();
    controls.chosenTurnLimit = 8;
    controls.pressure = high;
    await tick();
    await advance(16_000);
    const lowered = host.memory.backgroundTurnLimit();
    assert.ok(lowered !== null, "The host is under pressure.");
    for (let index = 0; index < 10; index += 1) await routineRun(index);
    await waitFor("the full share of an explicit limit", () => activeBackground().length === 6);
    return { limitChanges: [...controls.limitChanges], explicitLimitBackground: activeBackground().length };
  });

  await run("hung provider start", async () => {
    provider.startDelayMs = 0;
    const work = [];
    // The two oldest runs never get an answer to turn/start.
    for (let index = 0; index < 8; index += 1) {
      const hangTag = `routine-${sequence + 1}`;
      if (index < 2) provider.hangs.add(hangTag);
      work.push(await routineRun(index));
    }
    const hungAt = performance.now();
    await waitFor("two hung starts", () => open_().filter((turn) => turn.state === "starting").length === 2);
    const tag = await person(25);
    const personStartMs = await measure(tag);
    assert.equal(activeBackground().length, 0, "No third background start runs beside two that start.");
    await waitFor("background work after the hung starts", () => activeBackground().length === 4, 25_000);
    const resumedAfterMs = Math.round(performance.now() - hungAt);
    assert.ok(
      resumedAfterMs >= 14_000 && resumedAfterMs < 22_000,
      `Background work resumed after ${resumedAfterMs} ms.`,
    );
    assert.equal(open_().filter((turn) => turn.state === "starting").length, 2);
    provider.startDelayMs = 40;
    return { personStartMs, resumedAfterMs };
  });

  await run("restart", async () => {
    controls.chosenTurnLimit = 4;
    await tick();
    const running = [await routineRun(0), await routineRun(1)];
    await waitFor("two running turns", () => activeBackground().length === 2);
    const startingTag = `routine-${sequence + 1}`;
    provider.hangs.add(startingTag);
    await routineRun(2);
    await waitFor("a starting turn", () => turnOf(startingTag)?.state === "starting");
    const queued = [];
    for (let index = 3; index < 9; index += 1) queued.push(await routineRun(index));
    const talking = await person(20);
    await measure(talking);
    const before = Object.fromEntries([...running, startingTag, talking, ...queued].map((tag) => [tag, status(tag)]));
    await shutdown(true);
    provider.hangs.clear();
    const restartedAt = provider.turns.length;
    host = await open(true);
    await drainAll();
    const startsOf = (tag: string) => provider.turns.filter((turn) => turn.tags.includes(tag)).length;
    return {
      before,
      continuationTurns: provider.turns.slice(restartedAt).filter((turn) => turn.text.includes(RESTART_NOTE)).length,
      after: Object.fromEntries(
        Object.keys(before).map((tag) => [
          tag,
          {
            status: status(tag),
            starts: startsOf(tag),
            error: host.mailbox.getDelivery(ledger.get(tag)?.deliveryId ?? "")?.delivery.error,
          },
        ]),
      ),
    };
  });

  await run("provider exit", async () => {
    const work = [];
    for (let index = 0; index < 10; index += 1) work.push(await routineRun(index));
    await waitFor("six background turns", () => activeBackground().length === 6);
    const talking = await person(20);
    await measure(talking);
    const lost = open_()
      .filter((turn) => turn.state === "active")
      .flatMap((turn) => turn.tags);
    const old = client;
    const error = new Error("The scripted Codex app-server exited.");
    old.lose(error);
    old.emit("exit", error);
    await waitFor("a new client", () => client !== old && client.running);
    await drainAll();
    return { lost: Object.fromEntries(lost.map((tag) => [tag, status(tag)])) };
  });

  await run("a person behind background work of the same chat", async () => {
    const work = [];
    for (let index = 0; index < 9; index += 1) work.push(await routineRun(index));
    await waitFor("six background turns", () => activeBackground().length === 6);
    const [older, ahead] = [work[7] ?? "", work[8] ?? ""];
    assert.equal(status(ahead), "queued");
    const tag = await person(8);
    // The queue keeps its order: the run ahead takes a slot of the reserve, then the message starts.
    const run = await started(ahead);
    assert.equal(status(older), "queued", "An older run that no person waits for stays in the queue.");
    finish(run);
    await measure(tag);
    return { startedAhead: ahead };
  });

  await run("channel routines are background work", async () => {
    for (let index = 0; index < 8; index += 1) await channelRequest(index, "routine");
    await waitFor("six background turns", () => activeBackground().length === 6);
    assert.equal(open_().length, 6, "The routines of channels leave the reserve free.");
    // The mailbox names a user as the sender of all channel work, so only the request tells them apart.
    const asked = await started(await channelRequest(20, "person"));
    await measure(await person(21));
    assert.equal(asked.state, "active", "A person who writes in a channel uses the reserve.");
    assert.equal(open_().length, 8);
    return { backgroundPeak: peak.background, startsTogether: peak.starting };
  });

  await run("the share of one agent with no task limit of its own", async () => {
    controls.taskLimit = AGENT_TASK_LIMIT_DEFAULT;
    for (let slot = 0; slot < 8; slot += 1) await routineRun(0, "thread", slot);
    for (let index = 1; index < 6; index += 1) await routineRun(index);
    await waitFor("six background turns", () => activeBackground().length === 6);
    const ofFirst = activeBackground().filter((turn) => turn.tags.some((tag) => ledger.get(tag)?.agentId === agent(0)));
    assert.equal(ofFirst.length, 3, "One agent takes at most half of the background turns.");
    return { backgroundTurnsOfOneAgent: ofFirst.length };
  });

  // The host checks the queue of every chat when a turn slot is free. A large idle agent
  // must not delay the next person who writes to a different agent.
  await run("a message beside 92 idle side threads", async () => {
    const threads = new AgentThreadStore(host.database);
    const idleAgent = agent(0);
    for (let index = 0; index < 92; index += 1) {
      threads.create({ agentId: idleAgent, title: `Idle ${index}`, origin: "agent", titleSource: "agent" });
    }
    controls.chosenTurnLimit = 1;
    await tick();
    const first = await person(28);
    const startMs = await measure(first);
    const next = await person(29);
    assert.equal(status(next), "queued", "A second message waits for the one occupied slot.");
    finish(turnOf(first));
    const nextStartMs = await measure(next);
    return { idleThreads: 92, startMs, nextStartMs };
  });

  await run("conservation", async () => {
    const rows = host.database.connection
      .prepare(
        `SELECT d.delivery_id AS id, d.status AS status, d.error AS error, m.text AS text, d.delivery_json AS delivery,
           m.message_json AS message
         FROM projection_deliveries d JOIN projection_mailbox_messages m ON m.message_id = d.message_id`,
      )
      .all()
      .map((row) => ({
        id: String(row.id),
        status: String(row.status),
        error: row.error === null ? "" : String(row.error),
        text: String(row.text),
        message: String(row.message),
      }));
    const problems: string[] = [];
    const statuses: Record<string, number> = {};
    for (const entry of ledger.values()) {
      const mine = rows.filter((row) => row.text.includes(`[[m:${entry.tag}]]`));
      const [row] = mine;
      if (mine.length !== 1 || !row || row.id !== entry.deliveryId) {
        problems.push(`${entry.tag}: ${mine.length} deliveries`);
        continue;
      }
      statuses[row.status] = (statuses[row.status] ?? 0) + 1;
      const starts = provider.turns.filter((turn) => turn.tags.includes(entry.tag));
      // A restart into an update continues a stopped turn once, with a note.
      const repeats = starts.filter((turn) => turn.acknowledged && !turn.text.includes(RESTART_NOTE));
      if (!["completed", "failed", "interrupted", "cancelled"].includes(row.status))
        problems.push(`${entry.tag}: ${row.status}`);
      // Only the lost provider process ends work early, and the chat then shows the turn as stopped.
      if (row.status !== "completed" && entry.scenario !== "provider exit")
        problems.push(`${entry.tag} (${entry.scenario}): ${row.status} ${row.error}`);
      if (row.status === "completed" && starts.length === 0) problems.push(`${entry.tag}: completed with no turn`);
      if (repeats.length > 1)
        problems.push(`${entry.tag} (${entry.scenario}): ${repeats.length} turn/start, ${row.status}`);
      if (entry.routine) {
        if (!row.message.includes(entry.routine.scheduledFor)) problems.push(`${entry.tag}: scheduledFor changed`);
        const stored = host.service
          .listRoutines(entry.agentId)
          .some((routine) => routine.id === entry.routine?.routineId);
        if (!stored) problems.push(`${entry.tag}: its routine is gone`);
      }
    }
    if (rows.length !== ledger.size) problems.push(`${rows.length} deliveries for ${ledger.size} accepted messages`);
    conservation = { accepted: ledger.size, deliveries: rows.length, statuses, problems };
    assert.deepEqual(problems, []);
    return conservation;
  });
} catch (error) {
  fatal = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await shutdown().catch(() => {});
  const passed = !fatal && results.length > 0 && results.every((result) => result.passed);
  const measured = latencies;
  const report = {
    passed,
    checkedAt: new Date().toISOString(),
    totalMs: Math.round(performance.now() - beganAt),
    agents: AGENTS,
    counts: {
      accepted: ledger.size,
      person: [...ledger.values()].filter((entry) => entry.kind === "person").length,
      routine: [...ledger.values()].filter((entry) => entry.kind === "routine").length,
      teammate: [...ledger.values()].filter((entry) => entry.kind === "teammate").length,
      providerTurns: provider.turns.filter(isWork).length,
    },
    personLatencyMs: {
      acceptedToTurnStart: summary(measured.map((latency) => latency.startMs)),
      acceptedToFirstReplyText: summary(measured.map((latency) => latency.replyMs)),
      messages: measured,
    },
    scenarios: results,
    conservation,
    hostErrors,
    ...(fatal ? { error: fatal } : {}),
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  process.stdout.write(
    `${JSON.stringify({ ...report.counts, start: report.personLatencyMs.acceptedToTurnStart, firstReply: report.personLatencyMs.acceptedToFirstReplyText })}\n`,
  );
  if (fatal) process.stdout.write(`${fatal}\n`);
  process.exitCode = passed ? 0 : 1;
}
process.exit();
