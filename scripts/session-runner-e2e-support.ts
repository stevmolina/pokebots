// Shared parts of the "Run on" e2e scripts (`session-runner-e2e.ts`, `session-runner-switch-e2e.ts`,
// `session-runner-isolation-e2e.ts`). Import this file first: it points HOME at a temporary folder
// before the service modules load, because the stores and the CLI search read it.
//
// It gives each script:
// - a stand-in `claude` executable. It logs the working folder, the session and the text of every user
//   message. A prompt can ask for a behavior: `[turn:ID]` names the answer ("Done: ID"), `[write:NAME]`
//   writes the file NAME in the working folder, `[spawn]` starts a background subagent "Survey ID" that
//   never ends, and `[wait]` holds the answer until the file `release` exists in the temporary folder.
//   `[auth-failed]` fails with the SDK code `authentication_failed` and a sentence that Pokebots does
//   not know, `[auth-blocked]` sends that code with Cloudflare's block page, and `[mcp401]` fails with
//   the 401 of a tool and no code.
// - `createHome()`: the real `AgentService` on a temporary profile, with `SessionRunnerHost` linked to
//   `SessionRunnerClient`s directly (no HTTP). An event goes to `handleCall` of the client, and a
//   message of the client goes to `setState` or `receive` of the host, as the Team API routes do.
// - small helpers: waits, failure text, the report file.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, defaultProviderModel, type SessionRunnerServer } from "@pokebots/contracts/ipc";
import { SESSION_RUNNER_PAUSE_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-pause-v1";
import {
  SESSION_RUNNER_ROUTES,
  type SessionRunnerCallEvent,
  type SessionRunnerOutMessage,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { Effect } from "effect";
import type { AgentResume } from "../src/backend/agent/restart-checkpoint";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import type { ClaudeCliInfo } from "../src/backend/cli";
import type { HostMemory } from "../src/backend/host-memory";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../src/backend/provider-history";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import type { SessionRunnerClient } from "../src/main/session-runner-client";
import type { SessionRunnerHost } from "../src/main/session-runner-host";

export const MEMBER = "member-1";
export const OTHER_MEMBER = "member-2";
export const SERVER = "server-1";
export const CLAUDE_MODEL = defaultProviderModel("claude");

// The real path: macOS links its temporary folder, and a process reports the folder it really runs in.
export const root = await realpath(await mkdtemp(join(tmpdir(), "openbot-session-runner-")));
export const home = join(root, "home");
export const userData = join(root, "user-data");
export const messageLog = join(root, "claude-messages.jsonl");
export const claudeExecutable = join(root, "claude");
/** The stand-in holds a `[wait]` turn until this file exists. */
export const releaseFile = join(root, "release");

// Before the service modules load: the stores and the CLI search read these.
process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
export const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
export const { SessionRunnerHost: HostClass } = await import("../src/main/session-runner-host");
export const { SessionRunnerClient: ClientClass, serverRunnerId } = await import("../src/main/session-runner-client");
export const { sessionWorkFolder } = await import("../src/main/session-runner-work");
export const { sourceText } = await import("@pokebots/i18n/source");

const STAND_IN_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.302 (Claude Code)\\n");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "claude@example.com" }));
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const resume = option("--resume");
const sessionId = resume ?? option("--session-id") ?? randomUUID();
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const log = (entry) => fs.appendFileSync(${JSON.stringify(messageLog)}, JSON.stringify(entry) + "\\n");
const finish = (tag) => {
  const usage = { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 20 };
  const text = "Done: " + tag;
  write({ type: "assistant", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant",
    model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text }], stop_reason: null, usage },
    parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  write({ type: "result", subtype: "success", is_error: false, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0.01, usage, permission_denials: [] });
};
const fail = (text, error) => {
  const usage = { input_tokens: 1, output_tokens: 0 };
  if (error) write({ type: "assistant", error, message: { id: "msg_" + randomUUID(), type: "message", role: "assistant",
    model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text }], stop_reason: null, usage },
    parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  write({ type: "result", subtype: "success", is_error: true, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, permission_denials: [] });
};
const spawn = (title) => {
  const id = "toolu_" + randomUUID();
  const task = "task-" + randomUUID().slice(0, 8);
  const own = { session_id: sessionId, uuid: randomUUID() };
  write({ ...own, type: "assistant", parent_tool_use_id: null, message: { id: "msg_" + randomUUID(), type: "message",
    role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "tool_use", id, name: "Agent", input: { description: title, prompt: "Look.", run_in_background: true } }] } });
  write({ ...own, type: "user", parent_tool_use_id: null, tool_use_result: { isAsync: true },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Launched." }] } });
  write({ ...own, type: "system", subtype: "task_started", task_id: task, run_id: "run-1", tool_use_id: id,
    description: title, task_type: "local_agent", is_backgrounded: true });
  write({ ...own, type: "system", subtype: "background_tasks_changed",
    tasks: [{ task_id: task, run_id: "run-1", task_type: "local_agent", description: title }] });
};
const turn = (message) => {
  const content = message.message?.content;
  const blocks = typeof content === "string" ? [content]
    : Array.isArray(content) ? content.filter((block) => block.type === "text").map((block) => block.text) : [];
  // The prompt of this turn starts at the last "[turn:" of the last block that has one: a history
  // handoff can put the older prompts in the same block.
  const named = [...blocks].reverse().find((block) => /\\[turn:/.test(block)) ?? "";
  const own = named.slice(Math.max(0, named.lastIndexOf("[turn:")));
  const tag = (/\\[turn:([A-Za-z0-9_-]+)\\]/.exec(own) ?? [])[1] ?? "unnamed";
  log({ event: "turn", pid: process.pid, cwd: process.cwd(), resume, sessionId, tag, blocks });
  const written = /\\[write:([A-Za-z0-9._-]+)\\]/.exec(own);
  if (written) fs.writeFileSync(path.join(process.cwd(), written[1]), "content of " + written[1] + " from " + tag + "\\n");
  if (own.includes("[spawn]")) spawn("Survey " + tag);
  if (own.includes("[auth-failed]")) return fail("The seat key evaporated.", "authentication_failed");
  if (own.includes("[auth-blocked]"))
    return fail("Failed to authenticate. API Error: 403 Attention Required! | Cloudflare", "authentication_failed");
  if (own.includes("[mcp401]")) return fail('MCP server "tracker" failed: HTTP 401 Unauthorized');
  if (!own.includes("[wait]")) return finish(tag);
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(releaseFile)})) return;
    clearInterval(timer);
    finish(tag);
    fs.writeFileSync(path.join(${JSON.stringify(root)}, "finished-" + tag), "");
  }, 50);
};
log({ event: "start", pid: process.pid, cwd: process.cwd(), resume, sessionId });
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf("\\n");
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.type === "control_request")
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { models: [{value: ${JSON.stringify(CLAUDE_MODEL)}, displayName: "Claude"}] } } });
    else if (message.type === "user") turn(message);
  }
});
process.stdin.on("end", () => process.exit(0));
`;

export async function installStandIn(): Promise<void> {
  await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
}

export const claudeCli: ClaudeCliInfo = {
  executable: claudeExecutable,
  version: "2.1.302 (Claude Code)",
  source: "system",
};

export interface TurnLog {
  event: "turn";
  pid: number;
  cwd: string;
  resume: string | null;
  sessionId: string;
  tag: string;
  blocks: string[];
}

interface ProcessLog {
  event: "start" | "turn";
  pid: number;
  cwd: string;
}

/**
 * What the stand-in logged. A call without tools, such as the title of a thread, runs in a temporary
 * `openbot-profile-*` folder and is no session turn, so it is left out.
 */
export function readLog(): Array<ProcessLog | TurnLog> {
  try {
    return readFileSync(messageLog, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line): ProcessLog | TurnLog => JSON.parse(line))
      .filter((entry) => !entry.cwd.includes("openbot-profile-"));
  } catch {
    return [];
  }
}

/** The turns that the stand-in saw, with the folder each one ran in. */
export function turnLog(): TurnLog[] {
  return readLog().filter((entry): entry is TurnLog => entry.event === "turn");
}

/** Every process of the stand-in that started, also one that never got a turn. */
export function startLog(): ProcessLog[] {
  return readLog().filter((entry) => entry.event === "start");
}

export async function waitFor<T>(
  label: string,
  read: () => T | null | undefined | false,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** A short wait for something that must NOT happen. */
export const settle = (ms = 400) => new Promise<void>((done) => setTimeout(done, ms));

/** The messages of an error and of its causes, joined, so a test can match the sentence for the person. */
export function failureText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth++) {
    if (current instanceof Error) {
      parts.push(current.message);
      current = current.cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(" | ");
}

/**
 * Runs an effect that must fail, and returns the text of its failure: the failure itself and, for a
 * typed error that wraps a cause, the cause.
 */
export async function failureOf(operation: Effect.Effect<unknown, unknown>): Promise<string> {
  const result = await Effect.runPromise(Effect.result(operation));
  if (result._tag === "Success") throw new Error("The call succeeded, but it must fail.");
  const failure = result.failure;
  const inner = typeof failure === "object" && failure !== null && "cause" in failure ? failure.cause : undefined;
  return [failureText(failure), inner === undefined ? "" : failureText(inner)].join(" | ");
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ---- the real Claude client behind the stand-in ----

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

/** The real Claude client. Only the account, usage and model reads are answered here. */
export class ClaudeStandIn extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "claude";
  readonly contextCompaction = "native";
  readonly #real: InstanceType<typeof ClaudeAgentClient>;
  readonly readHistory: ReadProviderHistory;

  constructor(cli: ClaudeCliInfo, readHistory?: ReadProviderHistory) {
    super();
    this.#real = new ClaudeAgentClient(cli);
    this.readHistory = readHistory ?? this.#real.readHistory;
    this.#real.on("notification", (notification) => this.emit("notification", notification));
    this.#real.on("request", (request) => this.emit("request", request));
    this.#real.on("diagnostic", (message) => this.emit("diagnostic", message));
    this.#real.on("exit", (error) => this.emit("exit", error));
  }

  get turnContext(): boolean {
    return this.#real.turnContext;
  }

  get running(): boolean {
    return this.#real.running;
  }

  start(): void {
    this.#real.start();
  }

  stop() {
    return this.#real.stop();
  }

  canReleaseProcess = () => this.#real.canReleaseProcess();

  runningBackgroundWork = (externalThreadId: string) => this.#real.runningBackgroundWork(externalThreadId);

  releaseThread(externalThreadId: string, resumes?: boolean) {
    return this.#real.releaseThread(externalThreadId, resumes);
  }

  releaseIdleThreads() {
    return this.#real.releaseIdleThreads();
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    if (!this.#real.running) return this.#real.request(method, params, decoder, timeoutMs);
    switch (method) {
      case "account/read":
        return providerSync(() => decoder({ account: { type: "claude", email: "claude@example.com" } }));
      case "account/rateLimits/read":
        return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
      case "model/list":
        return providerSync(() => decoder({ data: [{ model: CLAUDE_MODEL, displayName: "Claude" }] }));
      default:
        return this.#real.request(method, params, decoder, timeoutMs);
    }
  }

  notify(): void {
    this.#real.notify();
  }

  respond(id: RequestId, result: unknown): void {
    this.#real.respond(id, result);
  }

  respondError(id: RequestId, error: Parameters<AgentClient["respondError"]>[1]): void {
    this.#real.respondError(id, error);
  }
}

/** A new client of the real Claude client class, on the stand-in executable. */
export function newClaudeClient(): AgentClient {
  return new ClaudeStandIn(claudeCli);
}

// ---- the runners ----

/** Readings of a machine with room, so the load of the computer that runs the check holds no turn. */
export const HEALTHY_MACHINE = {
  readMachine: async () => ({
    cpuPercent: 10,
    memoryAvailableBytes: 8 * 1_073_741_824,
    diskFreeBytes: 40 * 1_073_741_824,
  }),
  checkReadiness: async () => ({ claude: true, codex: false, github: true }),
};

/** What the host got from a runner on its `out` route, in order, for a test that reads the raw answers. */
export interface RunnerLink {
  readonly runnerId: string;
  readonly sessionId: string;
  readonly workRoot: string;
  readonly client: SessionRunnerClient;
  /** What the host side saw. */
  readonly out: SessionRunnerOutMessage[];
  /** The state bodies that the runner sent, in order. */
  readonly states: Array<{
    runnerId: string;
    available: boolean;
    machineName: string;
    providers: string[];
    busy?: boolean;
  }>;
  /**
   * `enabled` is the switch of the server on this runner: a test changes it, then calls
   * `client.reconcile()`. `connected` is false while the link sends nothing to the runner.
   */
  readonly flags: { enabled: boolean; connected: boolean };
  /** Counts the provider clients that the runner made. */
  readonly created: { count: number };
}

export interface Home {
  readonly service: InstanceType<typeof AgentService>;
  readonly mailbox: InstanceType<typeof MailboxStore>;
  readonly store: InstanceType<typeof AgentStore>;
  readonly database: InstanceType<typeof PokebotsDatabase>;
  readonly host: SessionRunnerHost;
  /** The agent id of the one agent that `MEMBER` may run on a runner. */
  agentIds: Set<string>;
  addRunner(options: {
    runnerId: string;
    machineName: string;
    workRoot?: string;
    /** Simulates a broken return path while the host still has the session. */
    rejectOut?: (batch: readonly SessionRunnerOutMessage[]) => Promise<void> | null;
    memberId?: string;
    /** The Team API session of the runner. An app that restarted signs in with a new one. */
    sessionId?: string;
    /** Whether the runner knows that this host has `session-runner-pause-v1` (off by default). */
    pause?: boolean;
    /** Whether the host has `session-runner-v2`, whose state changes with each turn (off by default). */
    v2?: boolean;
    /** Whether the provider says that its turn ended a moment after it is told to stop, as an ACP provider does. */
    endsTurnLate?: boolean;
    /** The calls that reach the runner but get no answer, as when it leaves while it works on them. */
    ignores?: (event: SessionRunnerCallEvent) => boolean;
    /** The providers that the runner names, read at each announcement. */
    providers?: () => string[];
    /** Runs in place of a pause that reaches the host, for a host that does not answer it. */
    pauseFails?: boolean;
    readHistory?: ReadProviderHistory;
    /** The clock and the machine readings of the runner, for a check that controls them. */
    now?: () => number;
    metricsDeps?: ConstructorParameters<typeof ClientClass>[0]["metricsDeps"];
    /** Wraps each provider client that the runner makes, for a check that watches or limits its protocol. */
    wrapClient?: (client: AgentClient) => AgentClient;
  }): RunnerLink;
  /** Sends a message and waits for its delivery to end. */
  send(agentId: string, text: string, taskId?: string): Promise<{ status: string; error: string | null }>;
  /** `restarts`: the server stops for an update, in the order of the app, and its runners stay. */
  close(options?: { restarts?: boolean }): Promise<void>;
}

export const browser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: () => Effect.die(new Error("Not used by this check.")),
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: () => Effect.die(new Error("Not used by this check.")),
  resolveUploadTarget: () => Effect.die(new Error("Not used by this check.")),
  handleDynamicTool: () => Effect.die(new Error("Not used by this check.")),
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

/**
 * The real service on the temporary profile, and a host. `agentsOnlyFor(MEMBER)` names the agents in
 * `agentIds`; any other member gets none. Runners are added with `addRunner`.
 */
export async function createHome(
  options: {
    awayMs?: number;
    pairingDir?: string;
    storePath?: string;
    continueTurns?: boolean | AgentResume;
    agentIds?: Set<string>;
    /** The resource guard of the home, for the service and for the host, as a server has one. */
    memory?: HostMemory;
    /** More options of the host, such as what Auto may run on the home. */
    hostOptions?: ConstructorParameters<typeof HostClass>[0];
    /** Options of the service that replace the Claude setup, such as for a check on another provider. */
    serviceOptions?: Partial<ConstructorParameters<typeof AgentService>[0]>;
  } = {},
): Promise<Home> {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: (_provider, cli) => new ClaudeStandIn(cli),
    ...(options.memory ? { hostMemory: options.memory } : {}),
    ...options.serviceOptions,
  });
  const host = new HostClass({
    pairingDir: options.pairingDir ?? null,
    ...(options.storePath ? { storePath: options.storePath } : {}),
    ...(options.awayMs ? { awayMs: options.awayMs } : {}),
    ...(options.memory ? { homeStartRoom: () => options.memory?.startRoom?.() ?? null } : {}),
    ...options.hostOptions,
  });
  // As the app does: the runners are set before the agents start, and the Team API attaches after it.
  service.setSessionRunners(host);
  await runCauseEffect(service.initialize({ continueTurns: options.continueTurns ?? false }));
  const agentIds = options.agentIds ?? new Set<string>();
  const links = new Map<string, RunnerLink>();
  const ignores = new Map<string, (event: SessionRunnerCallEvent) => boolean>();
  host.attach({
    send: (sessionId, event: SessionRunnerCallEvent) => {
      const link = links.get(sessionId);
      if (!link?.flags.connected) return false;
      if (ignores.get(sessionId)?.(event)) return true;
      const serverEvent = event;
      setImmediate(() => link.client.handleCall(SERVER, serverEvent));
      return true;
    },
    agentsOnlyFor: (memberId) => (memberId === MEMBER ? [...agentIds] : []),
  });

  const addRunner: Home["addRunner"] = (options) => {
    const sessionId = options.sessionId ?? `session-${options.runnerId}`;
    const memberId = options.memberId ?? MEMBER;
    const workRoot = options.workRoot ?? join(root, `work-${options.runnerId}`);
    const out: SessionRunnerOutMessage[] = [];
    const states: RunnerLink["states"] = [];
    const created = { count: 0 };
    const flags = { enabled: true, connected: true };
    const servers = (): SessionRunnerServer[] => [
      {
        serverId: SERVER,
        serverName: "Test host",
        enabled: flags.enabled,
        supported: true,
        connected: flags.connected,
        ...(options.pause === undefined ? {} : { pause: options.pause }),
        ...(options.v2 === undefined ? {} : { v2: options.v2 }),
      },
    ];
    const client = new ClientClass({
      servers,
      disable: () =>
        Effect.sync(() => {
          flags.enabled = false;
        }),
      send: (_serverId, path, body) =>
        Effect.suspend(() => {
          if (
            (path === SESSION_RUNNER_ROUTES.state || path === SESSION_RUNNER_V2_ROUTES.desktopState) &&
            "available" in body
          ) {
            states.push(body);
            host.setState(memberId, sessionId, body);
          } else if (path === SESSION_RUNNER_ROUTES.out && "messages" in body) {
            const rejected = options.rejectOut?.(body.messages);
            if (rejected)
              return Effect.promise(() => rejected).pipe(
                Effect.andThen(
                  Effect.fail(new RemoteWorkflowError({ cause: new Error("The return path is offline.") })),
                ),
              );
            out.push(...body.messages);
            host.receive(memberId, sessionId, body.messages);
          } else if (path === SESSION_RUNNER_PAUSE_ROUTES.pause && "runnerId" in body) {
            if (options.pauseFails || !host.pause(memberId, sessionId, body.runnerId))
              return Effect.fail(new RemoteWorkflowError({ cause: new Error("The host refused the pause.") }));
            // The answer takes a moment, so the provider ends its turn between the pause and the quit.
            if (options.endsTurnLate) return Effect.succeed({}).pipe(Effect.delay(300));
          }
          return Effect.succeed({});
        }),
      createClient: () => {
        created.count += 1;
        const made = new ClaudeStandIn(claudeCli, options.readHistory);
        if (options.endsTurnLate) {
          const stop = made.stop.bind(made);
          made.stop = () => {
            setTimeout(() => made.emit("notification", { method: "turn/completed", params: {} }), 50);
            return stop();
          };
        }
        return options.wrapClient ? options.wrapClient(made) : made;
      },
      providers: options.providers ?? (() => ["claude"]),
      machineName: () => options.machineName,
      runnerId: () => options.runnerId,
      workRoot: () => workRoot,
      ...(options.now ? { now: options.now } : {}),
      metricsDeps: options.metricsDeps ?? HEALTHY_MACHINE,
    });
    // The id the host knows: each server gets its own.
    const link: RunnerLink = {
      runnerId: serverRunnerId(options.runnerId, SERVER),
      sessionId,
      workRoot,
      client,
      out,
      states,
      flags,
      created,
    };
    links.set(sessionId, link);
    if (options.ignores) ignores.set(sessionId, options.ignores);
    client.start();
    return link;
  };

  const send: Home["send"] = async (agentId, text, taskId) => {
    const receipt = await runCauseEffect(service.sendMessage({ agentId, text, ...(taskId ? { taskId } : {}) }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, "The message has no delivery.");
    const status = await waitFor(`"${text}" to end`, () => {
      const value = mailbox.getDelivery(deliveryId)?.delivery.status;
      return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
    });
    return { status, error: mailbox.getDelivery(deliveryId)?.delivery.error ?? null };
  };

  return {
    service,
    mailbox,
    store,
    database,
    host,
    agentIds,
    addRunner,
    send,
    close: async ({ restarts = false } = {}) => {
      if (restarts) {
        service.continueTurnsAfterStop(true);
        host.detach();
        for (const link of links.values()) link.flags.connected = false;
        for (const link of links.values()) link.client.reconcile();
        // The app stops other parts before the agents, so a lost runner has time to end a turn.
        await settle(100);
      }
      for (const link of links.values()) await link.client.dispose().catch(() => {});
      host.stop();
      await runCauseEffect(service.stop()).catch(() => {});
      database.close();
    },
  };
}

/** Creates an agent on Claude with Full access (the default) and waits until its first turn ends. */
export async function createAgent(h: Home, name: string): Promise<{ id: string; workspacePath: string }> {
  const agent = await runCauseEffect(
    h.service.createAgent({
      name,
      description: "Checks the Run on placement of sessions.",
      avatarSeed: name.toLowerCase().replace(/[^a-z0-9]+/gu, "-"),
      avatarHue: null,
      initialMessage: "[turn:hello] Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the first turn of the agent", () => turnLog().some((entry) => entry.tag === "hello"));
  await waitFor("the queue to be idle", () =>
    h.service
      .listQueue(agent.id)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );
  const stored = h.store.list().find((candidate) => candidate.id === agent.id);
  assert.ok(stored, "The agent is not in the store.");
  h.agentIds.add(agent.id);
  return { id: agent.id, workspacePath: stored.workspacePath };
}

export const releaseTurn = () => writeFileSync(releaseFile, "go");
/** Turns wait again, until the next `releaseTurn`. */
export const holdTurns = () => rmSync(releaseFile, { force: true });

// ---- the report ----

export const checks: string[] = [];
export const pass = (name: string) => {
  checks.push(name);
  process.stdout.write(`ok - ${name}\n`);
};

/** Writes the report, removes the temporary folder and sets the exit code. Call it once, last. */
export async function finish(name: string, outcome: { passed: boolean; error?: string }): Promise<void> {
  const out = resolve(import.meta.dirname, "../.openbot-build", name);
  mkdirSync(out, { recursive: true });
  const report = {
    passed: outcome.passed,
    checks,
    ...(outcome.error ? { error: outcome.error } : {}),
  };
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${outcome.passed ? "PASS" : "FAIL"} ${checks.length} checks ${join(out, "report.json")}\n`);
  if (outcome.error) process.stdout.write(`${outcome.error}\n`);
  process.exitCode = outcome.passed ? 0 : 1;
  // A stand-in process or a timer must not keep a failed run alive.
  setTimeout(() => process.exit(process.exitCode ?? 1), 200).unref();
}
