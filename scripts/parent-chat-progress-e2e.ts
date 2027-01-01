// Measures how the work that one agent gives to another shows up for a person: rows, unread marks,
// notifications, the state of the parent chat, event latency and snapshot cost.
//
// The real host, Team API, phone notification service and desktop forwarder run on a temporary profile.
// A Codex app-server fixture calls the tools and holds turns. The answers of the host go through the
// real client functions of the sidebar, the Chats tab, the search palette and the phone.
//
// Run: bun scripts/parent-chat-progress-e2e.ts            measure and report, exit 0
//      bun scripts/parent-chat-progress-e2e.ts --expect   also check the new behavior (see `expectations`)
//      bun scripts/parent-chat-progress-e2e.ts --quick    no load: five children at most, no stored messages
//      bun scripts/parent-chat-progress-e2e.ts --ownership   only which threads are chats of their own (see `ownership`)
// Writes .openbot-build/parent-chat-progress-e2e/report.json and report.md (`session-ownership-e2e` with --ownership).

import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { openSync, readSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { cpus, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AGENT_PROVIDERS,
  type AgentApproval,
  type AgentEvent,
  type AgentSummary,
  type AgentTask,
  type AgentTasksSnapshot,
  isAgentTask,
  LOCAL_SERVER_ID,
  type QueueDelivery,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol";
import {
  AGENT_TASKS_SUMMARY_ROUTES,
  isAgentTasksSummary,
  mergeAgentTasksSummary,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_PURPOSE_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { createFormat, translateFor } from "@pokebots/i18n";
import { chatLineage, ownChats, shownChatKey } from "@pokebots/team-client/chat-lineage";
import { DynamicIslandCoordinator } from "@pokebots/team-client/dynamic-island-coordinator";
import { type PushNotificationContent, pushNotificationKeys } from "@pokebots/team-client/push-notification-seal";
import { readAgentThreadPurposes } from "@pokebots/team-client/team-api-requests";
import {
  groupSidebarChats,
  type SidebarChatGroup,
  type SidebarChatSource,
} from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import type { SidebarThreadActivity } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { plugin } from "bun";
import { Effect } from "effect";
import { z } from "zod";
import { openSealedLiveActivity } from "../apps/mobile/src/features/live-activity/model/live-activity-open";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { NotificationRelayRequest } from "../src/main/push-notifications";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const EXPECT = process.argv.includes("--expect");
const QUICK = process.argv.includes("--quick");
const OWNERSHIP_ONLY = process.argv.includes("--ownership");
const OUT = resolve(
  import.meta.dirname,
  `../.openbot-build/${OWNERSHIP_ONLY ? "session-ownership-e2e" : "parent-chat-progress-e2e"}`,
);
const HOST_VERSION = "0.0.0-e2e";
const PHONE_SESSION = "phone-session";
const MAILBOX_MESSAGES = 5_000;
const PROGRESS_LINES = 10;

// ---- Isolation: a child process with its own home, because Bun reads the home folder at start. ----
const fixtureRoot = process.env.POKEBOTS_PARENT_PROGRESS_ROOT;
if (!fixtureRoot) {
  const created = await mkdtemp(join(tmpdir(), "pokebots-parent-progress-"));
  const childHome = join(created, "home");
  try {
    await mkdir(childHome);
    const child = Bun.spawn([process.execPath, import.meta.path, ...process.argv.slice(2)], {
      env: { ...process.env, HOME: childHome, USERPROFILE: childHome, POKEBOTS_PARENT_PROGRESS_ROOT: created },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    process.exitCode = await child.exited;
  } finally {
    await rm(created, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}
const root = fixtureRoot;
const home = join(root, "home");
const userData = join(root, "user-data");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
// This fixture has no windows. Keep its temporary agents out of the server's display pool.
process.env.OPENBOT_AGENT_SCREEN_BIN = "";

// ---- The provider fixture. A message carries `<<DO:base64 json>>`: the steps of its turn. ----
type Step =
  | { gate: string }
  | { progress: number }
  | { approval: string }
  | { tool: string; args: ToolArguments; tag: string }
  | { fail: true };
interface ToolArguments {
  title?: string;
  brief?: string;
  agentId?: string;
  threadId?: string;
  recipientAgentIds?: string[];
  text?: string;
  newThread?: boolean;
  taskId?: string;
  expectsReply?: boolean;
  /** An open provider session can still send what the tool no longer names. */
  independent?: boolean;
  note?: string;
  routineId?: string;
}
const work = (tag: string, steps: Step[] = []) =>
  `Check the portfolio ${tag}\n<<DO:${Buffer.from(JSON.stringify({ tag, steps })).toString("base64")}>>`;

await writeFile(
  fakeCodex,
  `#!/usr/bin/env node
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.160.1\\n"); process.exit(0); }
const root = ${JSON.stringify(root)};
const clock = () => performance.timeOrigin + performance.now();
const log = (entry) => appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({ at: clock(), ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const replies = new Map();
const live = new Set();
let threads = 0, turns = 0, calls = 0;
const ask = (id, method, params) => new Promise((done) => { replies.set(id, done); write({ id, method, params }); });
const finish = (threadId, turnId, text, status = "completed") => {
  if (!live.delete(turnId)) return;
  if (text) write({ method: "item/completed", params: { threadId, turnId,
    item: { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" } } });
  log({ kind: "ended", threadId, turnId, status });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
async function run(threadId, turnId, { tag, steps }) {
  for (const step of steps) {
    if (!live.has(turnId)) return;
    if (step.gate) while (live.has(turnId) && !existsSync(join(root, "gate-" + step.gate))) await sleep(15);
    else if (step.fail) return finish(threadId, turnId, null, "failed");
    else if (step.approval) await ask("approval-" + turnId, "item/commandExecution/requestApproval",
      { threadId, turnId, itemId: "approval-item-" + turnId, command: step.approval, cwd: root, reason: null });
    else if (step.tool) {
      const id = "tool-" + turnId + "-" + (++calls);
      const result = await ask(id, "item/tool/call", { threadId, turnId, callId: id, namespace: "openbot",
        tool: "tool_call", arguments: { name: "openbot." + step.tool, arguments: step.args } });
      log({ kind: "tool", tag: step.tag, threadId, turnId, result });
    } else for (let line = 0; line < step.progress && live.has(turnId); line += 1) {
      const description = "Check " + tag + " part " + line;
      const item = { type: "commandExecution", id: "step-" + turnId + "-" + line, command: "true", description, status: "inProgress" };
      log({ kind: "progress", tag, threadId, turnId, text: description });
      write({ method: "item/started", params: { threadId, turnId, item } });
      await sleep(40);
      write({ method: "item/completed", params: { threadId, turnId, item: { ...item, status: "completed", exitCode: 0 } } });
    }
  }
  finish(threadId, turnId, "RESULT " + tag);
}
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": case "config/batchWrite": case "thread/name/set": case "thread/archive": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({ config: { mcp_servers: {} }, layers: [] });
    case "hooks/list": return respond({ data: [] });
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "thread/unsubscribe":
      respond({ status: "unsubscribed" });
      return write({ method: "thread/closed", params: { threadId: params.threadId } });
    case "thread/turns/list": case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "thread/resume": case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n").split("\\n--- current message ---\\n").at(-1);
      const found = [...text.matchAll(/<<DO:([A-Za-z0-9+/=]+)>>/g)].at(-1);
      // The request for a title quotes the first message. It can come before the turn of that message.
      const titleRequest = text.startsWith("Write a concise 3 to 6 word title");
      let job = found && !titleRequest && JSON.parse(Buffer.from(found[1], "base64").toString());
      // One message runs once. A later prompt that quotes it gets a plain answer.
      if (job) try { writeFileSync(join(root, "seen-" + job.tag), "", { flag: "wx" }); } catch { job = undefined; }
      live.add(turnId);
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      log({ kind: "started", tag: job ? job.tag : "", threadId, turnId });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      return void (job ? run(threadId, turnId, job) : sleep(5).then(() => finish(threadId, turnId, "Ready.")));
    }
    case "turn/interrupt":
      respond({});
      return finish(params.threadId, params.turnId, null, "interrupted");
    default: {
      const reply = replies.get(message.id);
      if (reply) { replies.delete(message.id); reply(message.result); }
      else if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: "Method not found" } });
    }
  }
});
`,
  { mode: 0o755 },
);

const logEntry = z.object({
  at: z.number(),
  kind: z.enum(["started", "ended", "progress", "tool"]),
  turnId: z.string(),
  tag: z.string().optional(),
  text: z.string().optional(),
  result: z.object({ success: z.boolean(), contentItems: z.array(z.object({ text: z.string() })) }).optional(),
});
const logged: z.infer<typeof logEntry>[] = [];
await writeFile(fakeLog, "");
const logFile = openSync(fakeLog, "r");
let unfinishedLine = "";
/** Reads only what is new, so the waits of this script add little work to the process of the host. */
function providerLog() {
  const chunk = Buffer.alloc(1024 * 1024);
  for (let size = readSync(logFile, chunk); size > 0; size = readSync(logFile, chunk)) {
    const lines = (unfinishedLine + chunk.toString("utf8", 0, size)).split("\n");
    unfinishedLine = lines.pop() ?? "";
    for (const line of lines) logged.push(logEntry.parse(JSON.parse(line)));
  }
  return logged;
}
const openGate = (name: string) => writeFile(join(root, `gate-${name}`), "");

async function until<T>(name: string, read: () => T | undefined | Promise<T | undefined>, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
    await Bun.sleep(20);
  }
}
const ready = (condition: boolean) => (condition ? true : undefined);

// ---- Electron: the window is open and has no focus, so each due notification shows. ----
let shownNotifications = 0;
plugin({
  name: "parent-chat-progress-electron-boundary",
  setup(build) {
    class Inert {}
    class CountingNotification {
      static isSupported() {
        return true;
      }
      on() {
        return this;
      }
      show() {
        shownNotifications += 1;
      }
      close() {}
    }
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => HOST_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: class UnfocusedWindow {
          static getAllWindows() {
            return [];
          }
          readonly webContents = {
            isDestroyed: () => false,
            isLoadingMainFrame: () => false,
            getURL: () => "http://localhost/",
            mainFrame: { isDestroyed: () => false, detached: false },
            send: () => undefined,
          };
          isDestroyed() {
            return false;
          }
          isFocused() {
            return false;
          }
        },
        MessageChannelMain: class extends Inert {},
        Notification: CountingNotification,
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: { getAllDisplays: () => [] },
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { PushNotificationService } = await import("../src/main/push-notifications");
const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { createRendererForwarders } = await import("../src/main/renderer-forwarders");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentTasks } = await import("../src/backend/agent-tasks/agent-tasks");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { BrowserWindow } = await import("electron");

// ---- The client functions. They load at runtime, so the JSX and the path aliases of the files that
// they name stay out of the Node type checker. Each type holds only what this script gives and reads. ----
type Coordinator = InstanceType<typeof DynamicIslandCoordinator>;
type LiveState = NonNullable<ReturnType<Coordinator["serverState"]>>;
type WaitReason = "approval" | "question" | "takeover";
interface Waits {
  approvals: AgentApproval[];
  prompts: never[];
  takeovers: never[];
}
interface ThreadRow {
  id: string;
  kind: string;
  unread?: number;
}
interface PhoneChat {
  id: string;
  agent: { id: string };
  place: string;
  phase: string;
}
interface StripRow {
  title: string;
  state: "running" | "completed" | "failed" | "stopped";
}
interface ClientFunctions {
  machineAgentActivity(input: {
    agents: readonly AgentSummary[];
    activity: LiveState | null;
    unreadReplies: Record<string, number>;
    lists: { snapshots: Record<string, AgentTasksSnapshot>; unread: Record<string, Record<string, number>> };
    serverId: string;
  }): {
    sideThreads: Map<string, { id: string; activity: SidebarThreadActivity }[]>;
  };
  rememberMainMessageTimes(serverId: string, messages: readonly { agentId: string; createdAt: string }[]): void;
  mainMessageTime(serverId: string, agentId: string): string | undefined;
  agentThreadAttention(input: {
    agents: readonly AgentSummary[];
    pendingPrompts: Record<string, never>;
    approvals: readonly AgentApproval[];
  }): {
    pendingPrompts: Record<string, never>;
    pendingApprovals: Record<string, AgentApproval | undefined>;
  };
  computeSidebarAgentStates(input: {
    agentIds: readonly string[];
    activeTurns: LiveState["activeTurns"];
    queues: LiveState["mainQueues"];
    failedTurns: LiveState["failedTurns"];
    unreadReplies: Record<string, number>;
    recentReplies: Record<string, boolean>;
    pendingPrompts: Record<string, never>;
    pendingApprovals: Record<string, AgentApproval | undefined>;
  }): Record<string, { kind: string }>;
  sidebarMainThreadActivity(input: {
    state: { kind: string } | undefined;
    updatedAt: string | null | undefined;
    workId: string | undefined;
    failed: boolean;
    lastMessageAt: string | undefined;
    messages: readonly never[];
    userAuthor: "user";
    queue: readonly QueueDelivery[];
    unread: boolean;
    backgroundWorkSince: number | undefined;
  }): SidebarThreadActivity;
  withRaisedWait(state: { kind: string } | undefined, reason: WaitReason | undefined): { kind: string } | undefined;
  raisedTaskWaits(snapshots: readonly AgentTasksSnapshot[], waits: Waits): ReadonlyMap<string, WaitReason>;
  taskWaitsFor(task: AgentTask, waits: Waits): WaitReason | undefined;
  threadLists(input: {
    main: { title: string; updatedAt: string; phase: string | undefined; unread: number };
    tasks: readonly AgentTask[];
    activeId: string;
    draft: boolean;
    draftTitle: string;
    hidden: ReadonlySet<string>;
    waitsFor: (task: AgentTask) => WaitReason | undefined;
    unread: (task: AgentTask) => number;
  }): { sessions: ThreadRow[]; archived: ThreadRow[] };
  sessionChats(
    lists: { sessions: ThreadRow[]; archived: ThreadRow[] },
    now: number,
  ): Record<"working" | "done" | "settled", { session: ThreadRow }[]>;
  paletteSessions(input: {
    agents: readonly AgentSummary[];
    tasks: { snapshot: (agentId: string) => AgentTasksSnapshot | undefined; conversation: () => undefined };
    hidden: ReadonlySet<string>;
    mainTitle: string;
  }): { id: string; agentId: string }[];
  agentChats(agents: readonly (AgentSummary & { serverId: string })[], facts: PhoneFacts): PhoneChat[];
  visitedChats(chats: PhoneChat[], visits: ReadonlyMap<string, never>, now: number): PhoneChat[];
  workingChats(chats: PhoneChat[]): PhoneChat[];
  mainMessageTimes(messages: readonly { agentId: string; createdAt: string }[]): Record<string, number>;
  conversationLineage(input: {
    agent: () => AgentSummary;
    agents: () => readonly AgentSummary[];
    tasks: {
      snapshot: (agentId: string) => AgentTasksSnapshot | undefined;
      conversation: () => undefined;
      loadTasks: () => Promise<void>;
    };
    tabs: { hidden: () => ReadonlySet<string>; open: () => void; restore: () => Promise<void> };
    selectAgent: () => void;
    waits: () => Waits;
    offline: () => boolean;
  }): object;
  backgroundWorkerItems(input: {
    agent: AgentSummary;
    messages: readonly { author: "you" | "agent"; createdAt: string }[];
    taskId: string | null;
    lineage: object;
    onOpenSubagent: () => void;
  }): StripRow[];
}
interface PhoneFacts {
  live: () => boolean;
  tasks: (agent: { id: string }) => readonly AgentTask[];
  activity: (agent: { id: string }) => { working: boolean; wait: WaitReason | undefined } | undefined;
  purposed: () => boolean;
  taskWait: (agent: { id: string }, task: AgentTask) => WaitReason | undefined;
  background: (agent: { id: string }, chatId: string) => boolean;
  unread: (agent: { id: string }, chatId: string) => boolean;
  settledBy: () => undefined;
  reopenedAt: () => undefined;
  snoozedUntil: () => undefined;
  mainMessageAt: (agent: { id: string }) => number | undefined;
}
const load = (path: string) => import(pathToFileURL(resolve(import.meta.dirname, "..", path)).href);
const renderer = "src/renderer/src/features";
const client: ClientFunctions = Object.assign(
  {},
  await load(`${renderer}/servers/all-machines-sidebar.ts`),
  await load(`${renderer}/sidebar/main-message-times.ts`),
  await load(`${renderer}/sidebar/sidebar-active-threads.ts`),
  await load(`${renderer}/agents/agent-thread-attention.ts`),
  await load(`${renderer}/agent-threads/conversation-threads.ts`),
  await load(`${renderer}/search/search-palette-sessions.ts`),
  await load(`${renderer}/conversation/conversation-lineage.ts`),
  await load(`${renderer}/conversation/background-worker-items.ts`),
  await load("packages/ui/src/features/sidebar/sidebar-agent-states.ts"),
  await load("packages/ui/src/features/conversation/threads/thread-items.ts"),
  await load("packages/ui/src/features/conversation/threads/session-chats.ts"),
  await load("apps/mobile/src/features/workspace/model/chats.ts"),
);

// ---- Cost of `AgentTasks.snapshot`, measured around the real method. ----
const cost = { calls: 0, cpuMs: 0, wallMs: 0 };
const realSnapshot = AgentTasks.prototype.snapshot;
AgentTasks.prototype.snapshot = function measured(agentId) {
  const cpu = process.cpuUsage();
  const wall = performance.now();
  const result = realSnapshot.call(this, agentId);
  const used = process.cpuUsage(cpu);
  cost.calls += 1;
  cost.cpuMs += (used.user + used.system) / 1_000;
  cost.wallMs += performance.now() - wall;
  return result;
};

const unused = () => Effect.die(new Error("Not used by this check."));
const agentBrowser: AgentBrowserHost = {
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
const teamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unused,
  activate: unused,
  navigate: unused,
  reload: unused,
  stop: unused,
  setColorScheme: unused,
  takeUserControl: unused,
  startTeach: unused,
  stopTeach: () => [],
  releaseUserControl: () => {},
  releaseUserControlHeldBy: () => {},
  releaseUserControlRefused: () => {},
  close: unused,
  capturePreview: unused,
  setVisible: unused,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unused,
  isPrivate: () => false,
  startView: unused,
  dispatchViewInput: unused,
  copyViewSelection: unused,
  importSignIn: unused,
};

// ---- One start of the host on the stored profile, with one desktop window and one phone that is away. ----
const credentials = { username: "test-owner", password: "e2e-owner-password" };
interface Notice {
  surface: "phone" | "desktop";
  agentId: string;
  threadId: string | null;
}
interface TaskEvent {
  at: number;
  snapshot: AgentTasksSnapshot;
}
let boots = 0;

async function startHost() {
  boots += 1;
  const serverId = `host-${boots}`;
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const team = new TeamStore(join(userData, "team.json"));
  const agents = new AgentService({
    store,
    mailbox,
    browser: agentBrowser,
    sidebarLayout,
    preferredProvider: "codex",
    requestTimeoutMs: 10_000,
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    memoryReviewInterval: () => 0,
    hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 64 },
  });
  const server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: teamBrowser,
    sidebarLayout,
    appVersion: HOST_VERSION,
    hiddenAgents: agents,
    agentTasks: agents,
    channels: agents.channels,
  });
  const cipher = {
    encrypt: (value: string) => Buffer.from(value, "utf8"),
    decrypt: (value: Buffer) => value.toString("utf8"),
  };
  const manager = new RemoteServerManager(
    join(userData, "remote-servers.json"),
    cipher,
    { createTeamAuthTicket: unused, getEmail: () => "e2e@example.invalid" },
    { appVersion: HOST_VERSION },
  );
  const notices: Notice[] = [];
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const encoded = Buffer.from(secret).toString("base64url");
  const keys = pushNotificationKeys(secret);
  const received = (request: NotificationRelayRequest) => {
    assert.ok(request.platform === "android");
    const text = openSealedLiveActivity(
      request.push.sealed,
      Buffer.from(keys.seal).toString("base64url"),
      Buffer.from(keys.tag).toString("base64url"),
    );
    assert.ok(text, "The phone cannot open the notification.");
    const content: PushNotificationContent = JSON.parse(text);
    notices.push({ surface: "phone", agentId: content.agentId, threadId: content.threadId });
    return "sent" as const;
  };
  const phone = new PushNotificationService({
    agents,
    store: { list: () => [], replace: () => Effect.void },
    send: (request) => Effect.sync(() => received(request)),
    hiddenAgentIds: () => new Set(),
    memberActive: () => true,
    lastUseElsewhere: () => null,
    atHostComputer: () => false,
    liveActivityShows: () => false,
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
  });
  const mainWindow = new BrowserWindow();
  const forwarders = createRendererForwarders({
    getMainWindow: () => mainWindow,
    getChatWindows: () => [],
    getAgentService: () => agents,
    getHostService: () => null,
    getHostAnalytics: () => null,
    getRemoteServerManager: () => manager,
    showMainWindow: () => undefined,
    getTranslate: () => translateFor("en"),
    getFormat: () => createFormat("en"),
    desktopNotificationsEnabled: () => true,
    notificationPreviewEnabled: () => false,
    ownAgentNotificationLevels: () => new Map(),
  });

  // The window: it follows the events of the host, as the renderer does, and never reads the state again.
  const window = new DynamicIslandCoordinator(() => {
    throw new Error("The island is not shown.");
  });
  const lists: Record<string, AgentTasksSnapshot> = {};
  const taskEvents: TaskEvent[] = [];
  const approvals: AgentApproval[] = [];
  const onSnapshot = (messages: readonly { agentId: string; createdAt: string }[]) => {
    client.rememberMainMessageTimes(serverId, messages);
  };
  const windowEvents = new Set<AgentEvent["type"]>([
    "runtime-snapshot",
    "conversation",
    "queue-changed",
    "turn-started",
    "turn-progress",
    "turn-completed",
    "approval",
    "agent-input-resolved",
  ]);
  agents.on("event", (event) => {
    if (event.type === "agent-tasks-changed") {
      taskEvents.push({ at: performance.timeOrigin + performance.now(), snapshot: event.snapshot });
      lists[event.snapshot.agentId] = event.snapshot;
      return;
    }
    if (event.type === "approval") approvals.push(event.approval);
    if (event.type === "runtime-snapshot") onSnapshot(event.snapshot.latestMessages);
    // The window gets a copy over IPC, so a later change in the host does not reach it.
    if (windowEvents.has(event.type)) window.applyEvent({ serverId, event: structuredClone(event) }, serverId);
    // For the local server, the forwarder decides and shows before it returns.
    const before = shownNotifications;
    forwarders.forwardAgentEvent(LOCAL_SERVER_ID, event);
    if (shownNotifications === before) return;
    const source =
      event.type === "approval" ? event.approval : event.type === "thread-turn-completed" ? event.turn : event;
    notices.push({
      surface: "desktop",
      agentId: "agentId" in source && isString(source.agentId) ? source.agentId : "",
      threadId: "threadId" in source && isString(source.threadId) ? source.threadId : null,
    });
  });

  await runCauseEffect(team.initialize());
  if (boots === 1) await runCauseEffect(team.configure("Progress E2E", credentials.username, credentials.password));
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(manager.initialize());
  await runCauseEffect(agents.initialize());
  phone.start();
  const owner = team.getOwnerMemberId();
  assert.ok(owner);
  phone.register(
    PHONE_SESSION,
    {
      memberId: owner,
      protocol: TEAM_PROTOCOL_V10,
      capabilities: new Set(teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
    },
    {
      platform: "android",
      value: {
        serverId: "phone-server",
        token: "e2e-token-".padEnd(40, "x"),
        secret: encoded,
        locale: "en",
        away: true,
        level: "all",
        mutedUntil: null,
        preview: false,
        sound: "default",
      },
    },
  );
  const port = await runCauseEffect(server.start());
  let token = "";
  const api = async (path: string, body: Record<string, string | string[]>) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: {
        [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
        [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
        ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.ok(response.ok, `${path} returned ${response.status}: ${text}`);
    return JSON.parse(text || "null");
  };
  const session = await api(TEAM_API_ROUTES.auth.login, credentials);
  assert.ok(isDynamicRecord(session) && isString(session.sessionToken));
  token = session.sessionToken;
  const first = agents.getRuntimeSnapshot();
  onSnapshot(first.latestMessages);
  window.applyEvent({ serverId, event: { type: "runtime-snapshot", snapshot: structuredClone(first) } }, serverId);
  for (const agent of agents.listAgents()) lists[agent.id] = agents.listTasks(agent.id);

  return {
    agents,
    api,
    approvals,
    database,
    lists,
    notices,
    owner,
    serverId,
    taskEvents,
    window,
    async stop() {
      await runCauseEffect(phone.dispose());
      await runCauseEffect(server.stop());
      await runCauseEffect(agents.stop());
      database.close();
    },
  };
}
type Host = Awaited<ReturnType<typeof startHost>>;
let host: Host;

// ---- What a person sees of the agents of one scenario. ----
const PATHS = ["start_agent_task", "send_message new thread", "send_message own chat", "start_task"] as const;
type Path = (typeof PATHS)[number];
type Group = SidebarChatGroup | "none";
interface Cell {
  path: Path;
  tag: string;
  chief: string;
  workers: string[];
  /** The rows that were there before the work was given. */
  before: Record<Surface, Set<string>>;
  noticesFrom: number;
}
const SURFACES = ["sidebar", "chatsTab", "search", "phone"] as const;
type Surface = (typeof SURFACES)[number];
interface Measure {
  path: Path;
  scenario: string;
  note?: string;
  rows: Record<Surface, number>;
  /** The sidebar groups of the rows that the work made. */
  groups: Partial<Record<Group, number>>;
  unread: { chats: number; messages: number };
  /** Notifications since the last step of this scenario, for the delegated chats and for the parent chat. */
  notified: { phone: number; desktop: number; parentPhone: number; parentDesktop: number };
  parent: { sidebar: Group; phone: string; unread: boolean; turnRuns: boolean };
  /** Whether delegated work still ran or waited at this step, from the host. */
  childWorks: boolean;
  strip: Partial<Record<StripRow["state"], number>>;
}
const measures: Measure[] = [];

/** The sidebar row of an agent's own chat on the open server, as `WorkspaceSidebar` makes it. */
function mainActivity(
  agents: readonly AgentSummary[],
  agent: AgentSummary,
  activity: LiveState,
  unread: Record<string, number>,
  raised: ReadonlyMap<string, WaitReason>,
): SidebarThreadActivity {
  const states = client.computeSidebarAgentStates({
    agentIds: [agent.id],
    activeTurns: activity.activeTurns,
    queues: activity.mainQueues,
    failedTurns: activity.failedTurns,
    unreadReplies: unread,
    recentReplies: {},
    ...client.agentThreadAttention({
      agents,
      pendingPrompts: {},
      approvals: Object.values(activity.pendingApprovals).flatMap((item) => (item ? [item] : [])),
    }),
  });
  return client.sidebarMainThreadActivity({
    state: client.withRaisedWait(states[agent.id], raised.get(shownChatKey({ agentId: agent.id, taskId: null }))),
    backgroundWorkSince: activity.backgroundWork.find((item) => item.agentId === agent.id && item.taskId === null)
      ?.since,
    updatedAt: agent.updatedAt,
    workId: activity.activeTurns[agent.id] ?? undefined,
    failed: Boolean(activity.failedTurns[agent.id]),
    lastMessageAt: client.mainMessageTime(host.serverId, agent.id),
    messages: [],
    userAuthor: "user",
    queue: activity.mainQueues[agent.id]?.deliveries ?? [],
    unread: (unread[agent.id] ?? 0) > 0,
  });
}

/** The chats of the agents on each surface, as `agent/chat`. */
async function surfaces(agentIds: readonly string[]) {
  const { agents, owner, window, serverId } = host;
  const all = agents.listAgents();
  const shown = all.filter((agent) => agentIds.includes(agent.id));
  const activity = window.serverState(serverId);
  assert.ok(activity);
  const reads = agents.listConversationReads(owner);
  const mainUnread = Object.fromEntries(shown.map(({ id }) => [id, reads[id]?.unreadCount ?? 0]));
  const snapshots: Record<string, AgentTasksSnapshot> = {};
  const unread: Record<string, Record<string, number>> = {};
  for (const { id } of shown) {
    const list = host.lists[id];
    if (list) snapshots[id] = list;
    unread[id] = Object.fromEntries(agents.listTaskReads(id, owner).map((read) => [read.taskId, read.unreadCount]));
  }
  const waits: Waits = {
    approvals: Object.values(activity.pendingApprovals).flatMap((item) => (item ? [item] : [])),
    prompts: [],
    takeovers: [],
  };
  const now = Date.now();
  const sidebar = client.machineAgentActivity({
    agents: shown,
    activity,
    unreadReplies: mainUnread,
    lists: { snapshots, unread },
    serverId,
  });
  const raised = client.raisedTaskWaits(Object.values(snapshots), waits);
  const mainThreads = new Map(
    shown.map((agent) => [agent.id, mainActivity(shown, agent, activity, mainUnread, raised)]),
  );
  const sources: SidebarChatSource[] = shown.flatMap(({ id }) => {
    const main = mainThreads.get(id);
    return [
      ...(main ? [{ key: `${id}/main`, activity: main, preference: { serverDecides: true } }] : []),
      ...(sidebar.sideThreads.get(id) ?? []).map((thread) => ({
        key: `${id}/${thread.id}`,
        activity: thread.activity,
        preference: { serverDecides: true },
      })),
    ];
  });
  const groups = groupSidebarChats(sources, now);
  const sidebarRows = new Map<string, { group: Group; unread: boolean }>();
  for (const group of ["needsYou", "working", "done", "snoozed", "settled"] as const)
    for (const row of groups[group]) sidebarRows.set(row.key, { group, unread: row.unread });

  const chatsTab = shown.flatMap((agent) => {
    const lists = client.threadLists({
      main: {
        title: agent.name,
        updatedAt: agent.updatedAt ?? "",
        phase: mainThreads.get(agent.id)?.phase,
        unread: mainUnread[agent.id] ?? 0,
      },
      tasks: ownChats(snapshots[agent.id]?.tasks ?? []),
      activeId: "main",
      draft: false,
      draftTitle: "",
      hidden: new Set(),
      waitsFor: (task) => client.taskWaitsFor(task, waits),
      unread: (task) => unread[agent.id]?.[task.id] ?? 0,
    });
    const archived = new Set(lists.archived.map((row) => row.id));
    const sections = client.sessionChats(lists, now);
    return [...sections.working, ...sections.done, ...sections.settled]
      .filter(({ session }) => !archived.has(session.id))
      .map(({ session }) => `${agent.id}/${session.id}`);
  });
  const search = client
    .paletteSessions({
      agents: shown,
      tasks: { snapshot: (id) => snapshots[id], conversation: () => undefined },
      hidden: new Set(),
      mainTitle: "Main",
    })
    .map((row) => `${row.agentId}/${row.id}`);

  // The phone is a joined client: its lists and read marks come over the Team API.
  const joined = new Map(
    await Promise.all(
      shown.map(async ({ id }) => {
        const summary = await host.api(AGENT_TASKS_SUMMARY_ROUTES.summary, { agentId: id });
        assert.ok(isAgentTasksSummary(summary));
        const merged = mergeAgentTasksSummary(summary);
        const counts = new Map(merged.reads.map((read) => [read.taskId, read.unreadCount]));
        // As the clients do on a host with `agent-thread-purpose-v1`.
        const { tasks } = await runCauseEffect(
          readAgentThreadPurposes(
            async (_method, path, decode, body) =>
              decode(await host.api(path, z.record(z.string(), z.string()).parse(body))),
            merged.snapshot,
          ),
        );
        return [id, { tasks, counts }] as const;
      }),
    ),
  );
  // It has just connected, so it has the newest runtime snapshot: the only source of its message times.
  const mainTimes = client.mainMessageTimes(agents.getRuntimeSnapshot().latestMessages);
  const phoneChats = client.visitedChats(
    client.agentChats(
      shown.map((agent) => ({ ...agent, serverId })),
      {
        live: () => true,
        tasks: ({ id }) => joined.get(id)?.tasks ?? [],
        activity: ({ id }) => {
          const threadId = shown.find((agent) => agent.id === id)?.threadId;
          const wait = waits.approvals.some((item) => item.agentId === id && item.threadId === threadId);
          return activity.activeTurns[id] || wait
            ? { working: Boolean(activity.activeTurns[id]), wait: wait ? "approval" : undefined }
            : undefined;
        },
        purposed: () => true,
        taskWait: (_agent, task) => client.taskWaitsFor(task, waits),
        background: ({ id }, chatId) =>
          activity.backgroundWork.some((item) => item.agentId === id && (item.taskId ?? "main") === chatId),
        unread: ({ id }, chatId) =>
          ((chatId === "main" ? mainUnread[id] : joined.get(id)?.counts.get(chatId)) ?? 0) > 0,
        settledBy: () => undefined,
        reopenedAt: () => undefined,
        snoozedUntil: () => undefined,
        mainMessageAt: ({ id }) => mainTimes[id],
      },
    ),
    new Map<string, never>(),
    now,
  );
  const phoneRows = new Map(client.workingChats(phoneChats).map((chat) => [`${chat.agent.id}/${chat.id}`, chat.place]));
  return { shown, all, activity, mainUnread, unread, sidebarRows, chatsTab, search, phoneRows };
}

async function rowsOf(cell: Pick<Cell, "chief" | "workers">) {
  const seen = await surfaces([...new Set([cell.chief, ...cell.workers])]);
  const rows: Record<Surface, Set<string>> = {
    sidebar: new Set(seen.sidebarRows.keys()),
    chatsTab: new Set(seen.chatsTab),
    search: new Set(seen.search),
    phone: new Set(seen.phoneRows.keys()),
  };
  return { seen, rows };
}

/** The rows above the message box of the parent chat. */
async function parentStrip(chief: AgentSummary, all: readonly AgentSummary[], taskId: string | null = null) {
  const page = taskId
    ? host.agents.readTask(chief.id, taskId)
    : await runCauseEffect(host.agents.readConversationPageFor(chief.id, host.owner, undefined, 50));
  const lineage = client.conversationLineage({
    agent: () => chief,
    agents: () => all,
    tasks: { snapshot: (id) => host.lists[id], conversation: () => undefined, loadTasks: async () => undefined },
    tabs: { hidden: () => new Set(), open: () => undefined, restore: async () => undefined },
    selectAgent: () => undefined,
    waits: () => ({
      approvals: Object.values(host.window.serverState(host.serverId)?.pendingApprovals ?? {}).flatMap((item) =>
        item ? [item] : [],
      ),
      prompts: [],
      takeovers: [],
    }),
    offline: () => false,
  });
  return client.backgroundWorkerItems({
    agent: chief,
    messages: page.messages.flatMap((message) =>
      message.exchange || message.senderAgentId || !message.createdAt
        ? []
        : [{ author: message.author === "user" ? ("you" as const) : ("agent" as const), createdAt: message.createdAt }],
    ),
    taskId,
    lineage,
    onOpenSubagent: () => undefined,
  });
}

const tally = <T extends string>(values: readonly T[]) => {
  const counts: Partial<Record<T, number>> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};

async function measure(cell: Cell, scenario: string, childWorks: boolean, note?: string): Promise<Measure> {
  // The relay send runs after the event of the host. Give it one turn of the loop and a short pause.
  await Bun.sleep(60);
  const { seen, rows } = await rowsOf(cell);
  const chief = seen.shown.find((agent) => agent.id === cell.chief);
  assert.ok(chief);
  const parentKey = `${cell.chief}/main`;
  const made = (surface: Surface) =>
    [...rows[surface]].filter((key) => key !== parentKey && !cell.before[surface].has(key));
  const sidebarMade = made("sidebar");
  // The unread count of a chat that the work wrote in. An own chat with a row from before still counts.
  const unreadCounts = [
    ...cell.workers.flatMap((id) => (id === cell.chief ? [] : [seen.mainUnread[id] ?? 0])),
    ...made("chatsTab").map((key) => {
      const [agentId = "", taskId = ""] = key.split("/");
      return seen.unread[agentId]?.[taskId] ?? 0;
    }),
  ].filter((count) => count > 0);
  const own = new Set([cell.chief, ...cell.workers]);
  const notices = host.notices.slice(cell.noticesFrom).filter((notice) => own.has(notice.agentId));
  cell.noticesFrom = host.notices.length;
  const parentNotice = (notice: Notice) => notice.agentId === cell.chief && notice.threadId === chief.threadId;
  const count = (surface: Notice["surface"], parent: boolean) =>
    notices.filter((notice) => notice.surface === surface && parentNotice(notice) === parent).length;
  const parentRow = seen.sidebarRows.get(parentKey);
  const result: Measure = {
    path: cell.path,
    scenario,
    ...(note ? { note } : {}),
    rows: {
      sidebar: sidebarMade.length,
      chatsTab: made("chatsTab").length,
      search: made("search").length,
      phone: made("phone").length,
    },
    groups: tally(sidebarMade.map((key) => seen.sidebarRows.get(key)?.group ?? "none")),
    unread: { chats: unreadCounts.length, messages: unreadCounts.reduce((sum, value) => sum + value, 0) },
    notified: {
      phone: count("phone", false),
      desktop: count("desktop", false),
      parentPhone: count("phone", true),
      parentDesktop: count("desktop", true),
    },
    parent: {
      sidebar: parentRow?.group ?? "none",
      phone: seen.phoneRows.get(parentKey) ?? "none",
      unread: parentRow?.unread ?? false,
      turnRuns: Boolean(seen.activity.activeTurns[cell.chief]),
    },
    childWorks,
    strip: tally((await parentStrip(chief, seen.all)).map((row) => row.state)),
  };
  measures.push(result);
  return result;
}

// ---- Driving the agents. ----
async function createAgent(name: string): Promise<string> {
  const agent = await runCauseEffect(
    host.agents.createAgentProfile({
      name,
      description: name,
      avatarSeed: name.toLowerCase().replaceAll(" ", "-"),
      avatarHue: null,
      provider: "codex",
    }),
  );
  await runCauseEffect(host.agents.updateAgent({ agentId: agent.id, computerUse: false }));
  return agent.id;
}
const tell = (agentId: string, text: string) => runCauseEffect(host.agents.sendMessage({ agentId, text }));
async function quiet(agentIds: readonly string[]): Promise<void> {
  let since = 0;
  await until("the agents to finish", () => {
    if (agentIds.some((id) => host.agents.isAgentWorking(id))) since = 0;
    else since ||= Date.now();
    // The end of one turn can queue the next one, such as the answer that wakes the parent.
    return ready(since > 0 && Date.now() - since > 200);
  });
}
const started = (tag: string) =>
  until(`the start of ${tag}`, async () =>
    providerLog().find((entry) => entry.kind === "started" && entry.tag === tag),
  );
const toolResult = (tag: string) =>
  until(`the tool result of ${tag}`, async () => providerLog().find((entry) => entry.tag === tag && entry.result));

/** The tool call that gives `text` to a worker on this path. */
function give(path: Path, tag: string, worker: string, text: string, taskId?: string): Step {
  const call = `call-${tag}`;
  if (path === "start_agent_task") return { tool: path, tag: call, args: { agentId: worker, brief: text } };
  if (path === "start_task") return { tool: path, tag: call, args: { title: `Task ${tag}`, brief: text } };
  const message: ToolArguments = { recipientAgentIds: [worker], text };
  if (taskId) message.taskId = taskId;
  else if (path === "send_message new thread") message.newThread = true;
  return { tool: "send_message", tag: call, args: message };
}
const launched = z.object({
  threadId: z.string().optional(),
  taskId: z.string().optional(),
  deliveries: z.array(z.object({ taskId: z.string().optional() })).optional(),
});
/** The task that a call made, or null for the worker's own chat. */
async function childOf(tag: string, worker: string): Promise<AgentTask | null> {
  const { result } = await toolResult(`call-${tag}`);
  assert.equal(result?.success, true, JSON.stringify(result));
  const made = launched.parse(JSON.parse(result.contentItems[0]?.text ?? "{}"));
  const taskId = made.taskId ?? made.deliveries?.[0]?.taskId;
  if (!taskId && !made.threadId) return null;
  const child = host.agents
    .listTasks(worker)
    .tasks.find(({ id, threadId }) => id === taskId || threadId === made.threadId);
  assert.ok(child, `No task for ${tag}.`);
  return child;
}

/** A parent chat that a person used and read, and its workers with no conversation yet. */
async function openCell(path: Path, tag: string, workers: number): Promise<Cell> {
  const chief = await createAgent(`Chief ${tag}`);
  const others: string[] = [];
  if (path === "start_task") others.push(chief);
  else for (let index = 0; index < workers; index += 1) others.push(await createAgent(`Portfolio ${tag} ${index}`));
  await tell(chief, work(`hello-${tag}`));
  await started(`hello-${tag}`);
  await quiet([chief]);
  await readChat(chief, null);
  const cell = { path, tag, chief, workers: others };
  return { ...cell, before: (await rowsOf(cell)).rows, noticesFrom: host.notices.length };
}
/** The person opens a chat and reads it to the end. */
async function readChat(agentId: string, taskId: string | null): Promise<void> {
  if (taskId) {
    const last = host.agents.readTask(agentId, taskId).messages.at(-1);
    if (last) host.agents.markTaskRead({ agentId, taskId, throughMessageId: last.id }, host.owner);
    return;
  }
  const page = await runCauseEffect(host.agents.readConversationPageFor(agentId, host.owner, undefined, 50));
  await runCauseEffect(host.agents.markConversationRead(agentId, host.owner, page.messages.at(-1)?.id ?? null));
}
const workerOf = (cell: Cell) => {
  const [worker] = cell.workers;
  assert.ok(worker);
  return worker;
};
const everyone = (cell: Cell) => [...new Set([cell.chief, ...cell.workers])];
/** The answer of a worker can wake the parent again, so the parent must stay idle for a short time. */
async function idleParent(cell: Cell): Promise<void> {
  let since = 0;
  await until("the end of the parent turn", () => {
    const state = host.window.serverState(host.serverId);
    const waits = state?.mainQueues[cell.chief]?.deliveries.some(
      ({ status }) => status === "queued" || status === "starting" || status === "running",
    );
    if (state?.activeTurns[cell.chief] || waits) since = 0;
    else since ||= Date.now();
    return ready(since > 0 && Date.now() - since > 200);
  });
}

// ---- The scenarios. ----
async function queued(path: Path, id: string): Promise<void> {
  const tag = `queued-${id}`;
  const cell = await openCell(path, tag, 1);
  const worker = workerOf(cell);
  await runCauseEffect(host.agents.updateAgent({ agentId: worker, taskLimit: 1 }));
  const blocker = work(`block-${tag}`, [{ gate: `block-${tag}` }]);
  const ownChat = path === "send_message own chat";
  if (ownChat) await tell(worker, blocker);
  else assert.ok(isAgentTask(await host.api(AGENT_TASKS_ROUTES.start, { agentId: worker, text: blocker })));
  const { turnId } = await started(`block-${tag}`);
  await until("the held work in the window", () =>
    ready(
      host.window.serverState(host.serverId)?.activeTurns[worker] === turnId ||
        (host.lists[worker]?.tasks.some((task) => task.activeTurnId === turnId) ?? false),
    ),
  );
  cell.before = (await rowsOf(cell)).rows;
  await tell(cell.chief, work(tag, [give(path, tag, worker, work(`child-${tag}`))]));
  await toolResult(`call-${tag}`);
  await idleParent(cell);
  await measure(
    cell,
    "queued",
    true,
    ownChat ? "The row of the worker's own chat is there from the person's work." : undefined,
  );
  await openGate(`block-${tag}`);
  await quiet(everyone(cell));
}

async function lifecycle(path: Path, id: string): Promise<Cell> {
  const tag = `life-${id}`;
  const cell = await openCell(path, tag, 1);
  const worker = workerOf(cell);
  const child = work(`child-${tag}`, [
    { progress: 2 },
    { gate: `ask-${tag}` },
    { approval: "deploy report" },
    { gate: `end-${tag}` },
  ]);
  await tell(cell.chief, work(tag, [give(path, tag, worker, child), { gate: `parent-${tag}` }]));
  const task = await childOf(tag, worker);
  await started(`child-${tag}`);
  await until("the progress of the child", async () =>
    ready(providerLog().filter((entry) => entry.kind === "progress" && entry.tag === `child-${tag}`).length === 2),
  );
  await measure(cell, "running, parent turn open", true);
  await openGate(`parent-${tag}`);
  await idleParent(cell);
  await measure(cell, "running, parent turn ended", true);
  await openGate(`ask-${tag}`);
  const approval = await until("the approval", () =>
    host.approvals.find((item) => item.agentId === worker && (!task || item.threadId === task.threadId)),
  );
  await measure(cell, "waits for approval", true);
  await runCauseEffect(host.agents.respondToApproval({ requestId: approval.requestId, decision: "accept" }));
  await openGate(`end-${tag}`);
  await quiet(everyone(cell));
  await measure(cell, "completed", false);
  await readChat(worker, task?.id ?? null);
  if (task) await host.api(AGENT_TASKS_ROUTES.send, { agentId: worker, taskId: task.id, text: work(`person-${tag}`) });
  else await tell(worker, work(`person-${tag}`));
  await started(`person-${tag}`);
  await quiet(everyone(cell));
  await measure(cell, "person wrote in the delegated chat", false);
  return cell;
}

async function failure(path: Path, id: string): Promise<Cell> {
  const tag = `fail-${id}`;
  const cell = await openCell(path, tag, 1);
  const worker = workerOf(cell);
  await tell(cell.chief, work(tag, [give(path, tag, worker, work(`child-${tag}`, [{ fail: true }]))]));
  const task = await childOf(tag, worker);
  await started(`child-${tag}`);
  await quiet(everyone(cell));
  await measure(cell, "failed", false);
  // `send_message` goes on in the same thread. The two start tools have no such option, so they start again.
  const again = path === "send_message new thread" ? task?.id : undefined;
  await tell(cell.chief, work(`re-${tag}`, [give(path, `re-${tag}`, worker, work(`child-re-${tag}`), again)]));
  await started(`child-re-${tag}`);
  await quiet(everyone(cell));
  await measure(cell, "retried after failure", false);
  return cell;
}

async function stopped(path: Path, id: string): Promise<Cell> {
  const tag = `stop-${id}`;
  const cell = await openCell(path, tag, 1);
  const worker = workerOf(cell);
  await tell(cell.chief, work(tag, [give(path, tag, worker, work(`child-${tag}`, [{ gate: `never-${tag}` }]))]));
  const task = await childOf(tag, worker);
  const { turnId } = await started(`child-${tag}`);
  await idleParent(cell);
  const byParent = path === "start_agent_task";
  if (byParent && task)
    await tell(
      cell.chief,
      work(`end-${tag}`, [{ tool: "stop_agent_task", tag: `end-${tag}`, args: { threadId: task.threadId } }]),
    );
  else if (task) await runCauseEffect(host.agents.stopTask({ agentId: worker, taskId: task.id }));
  else {
    await until("the turn of the worker", () =>
      ready(host.window.serverState(host.serverId)?.activeTurns[worker] === turnId),
    );
    await runCauseEffect(host.agents.interrupt(worker, turnId));
  }
  await quiet(everyone(cell));
  await measure(cell, "stopped", false, byParent ? "The parent stopped it with its tool." : "A person stopped it.");
  return cell;
}

/** How many answers of the first worker the parent chat has, by path. */
const nestedAnswers = new Map<Path, number>();

async function nested(path: Path, id: string): Promise<Cell> {
  const tag = `nest-${id}`;
  const cell = await openCell(path, tag, 2);
  const worker = workerOf(cell);
  const deep = cell.workers.at(-1) ?? worker;
  const inner = work(`inner-${tag}`, [{ gate: `end-${tag}` }]);
  await tell(
    cell.chief,
    work(tag, [give(path, tag, worker, work(`child-${tag}`, [give(path, `inner-${tag}`, deep, inner)]))]),
  );
  await started(`inner-${tag}`);
  const { turnId } = await started(`child-${tag}`);
  // The host must have the end of the turn, not only the fixture: its answer wakes the parent.
  await until("the end of the first worker", () =>
    ready(
      providerLog().some((entry) => entry.kind === "ended" && entry.turnId === turnId) &&
        host.window.serverState(host.serverId)?.activeTurns[worker] !== turnId &&
        !host.agents.listTasks(worker).tasks.some((task) => task.activeTurnId === turnId),
    ),
  );
  await idleParent(cell);
  await measure(cell, "nested, inner worker runs", true, "The first worker ended its turn. Its own worker runs.");
  await openGate(`end-${tag}`);
  await quiet(everyone(cell));
  await measure(cell, "nested, all ended", false);
  // The first worker answered before its own worker ended, so its last answer must follow.
  const page = await runCauseEffect(host.agents.readConversationPageFor(cell.chief, host.owner, undefined, 50));
  nestedAnswers.set(path, page.messages.filter((message) => message.senderAgentId === worker).length);
  return cell;
}

/** A worker that the end of the host cuts off. */
async function heldAtRestart(path: Path, id: string): Promise<Cell> {
  const tag = `held-${id}`;
  const cell = await openCell(path, tag, 1);
  await tell(
    cell.chief,
    work(tag, [give(path, tag, workerOf(cell), work(`child-${tag}`, [{ gate: `never-${tag}` }]))]),
  );
  await started(`child-${tag}`);
  await idleParent(cell);
  return cell;
}

const percentile = (sorted: readonly number[], share: number) => sorted[Math.ceil(sorted.length * share) - 1] ?? null;
const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

/**
 * From the write of the provider to the `agent-tasks-changed` event that shows the change. The two
 * processes read the same clock of the computer. An own chat has no task, so it has no such event.
 */
async function latencies(from: number) {
  const { taskEvents } = host;
  const samples: Record<"started" | "progress" | "ended", number[]> = { started: [], progress: [], ended: [] };
  let missed = 0;
  const log = providerLog().filter((entry) => entry.at >= from);
  const taskOfTurn = new Map<string, string>();
  for (const { snapshot } of taskEvents)
    for (const task of snapshot.tasks) if (task.activeTurnId) taskOfTurn.set(task.activeTurnId, task.id);
  for (const entry of log) {
    const taskId = taskOfTurn.get(entry.turnId);
    if (entry.kind === "tool" || !taskId) continue;
    const { kind } = entry;
    const event = taskEvents.find(({ at, snapshot }) => {
      // The clocks of the two processes can differ by a part of a millisecond.
      if (at < entry.at - 1) return false;
      const task = snapshot.tasks.find((item) => item.id === taskId);
      if (!task) return false;
      if (kind === "started") return task.activeTurnId === entry.turnId;
      if (kind === "ended") return task.activeTurnId !== entry.turnId;
      return entry.text !== undefined && (task.progress?.includes(entry.text) ?? false);
    });
    if (event) samples[kind].push(event.at - entry.at);
    else missed += 1;
  }
  const summary = (values: readonly number[]) => {
    const sorted = values.toSorted((left, right) => left - right);
    return { samples: sorted.length, p50: round(percentile(sorted, 0.5)), p95: round(percentile(sorted, 0.95)) };
  };
  return {
    started: summary(samples.started),
    progress: summary(samples.progress),
    ended: summary(samples.ended),
    all: summary([...samples.started, ...samples.progress, ...samples.ended]),
    changesWithNoEvent: missed,
  };
}

interface Load {
  path: Path;
  children: number;
  accepted: number;
  storedMessages: number;
  latencyMs: Awaited<ReturnType<typeof latencies>>;
  taskEvents: { count: number; bytes: number; largestBytes: number };
  snapshot: { calls: number; cpuMs: number | null; wallMs: number | null; cpuMsPerCall: number | null };
}
const loads: Load[] = [];
const storedMessages = () => {
  const row = host.database.connection.prepare("SELECT COUNT(*) AS total FROM projection_mailbox_messages").get();
  return Number(row?.total);
};

async function fanOut(path: Path, id: string, children: number): Promise<void> {
  const tag = `fan${children}-${id}`;
  // The own chat runs one turn at a time, so each child has its own agent. A thread path puts five on each.
  const workers = path === "send_message own chat" ? children : Math.ceil(children / 5);
  const cell = await openCell(path, tag, workers);
  const names = Array.from({ length: children }, (_, index) => `${tag}-${index}`);
  const scope = storedMessages() >= MAILBOX_MESSAGES ? `, ${MAILBOX_MESSAGES} stored messages` : "";
  host.taskEvents.length = 0;
  const from = performance.timeOrigin + performance.now();
  const before = { ...cost };
  await tell(
    cell.chief,
    work(
      tag,
      names.map((name, index) => {
        const worker = cell.workers[index % cell.workers.length];
        assert.ok(worker);
        return give(path, name, worker, work(`child-${name}`, [{ progress: PROGRESS_LINES }, { gate: `end-${tag}` }]));
      }),
    ),
  );
  const results = await Promise.all(names.map((name) => toolResult(`call-${name}`)));
  const accepted = names.filter((_, index) => results[index]?.result?.success);
  await until("the progress of all children", async () => {
    const log = providerLog();
    return ready(
      accepted.every(
        (name) =>
          log.filter((entry) => entry.kind === "progress" && entry.tag === `child-${name}`).length === PROGRESS_LINES,
      ),
    );
  });
  await idleParent(cell);
  // The reads of this script call the snapshot too, so the cost of the first phase stops here.
  const during = { ...cost };
  const refused = children - accepted.length;
  const note = refused > 0 ? `The host refused ${refused}: an agent can have 8 unfinished tasks.` : undefined;
  await measure(cell, `${children} children run${scope}`, true, note);
  const resumed = { ...cost };
  await openGate(`end-${tag}`);
  await quiet(everyone(cell));
  const calls = during.calls - before.calls + cost.calls - resumed.calls;
  const cpuMs = during.cpuMs - before.cpuMs + cost.cpuMs - resumed.cpuMs;
  const sizes = host.taskEvents.map(({ snapshot }) =>
    Buffer.byteLength(JSON.stringify({ type: "agent-tasks-changed", snapshot })),
  );
  loads.push({
    path,
    children,
    accepted: accepted.length,
    storedMessages: storedMessages(),
    latencyMs: await latencies(from),
    taskEvents: {
      count: sizes.length,
      bytes: sizes.reduce((sum, size) => sum + size, 0),
      largestBytes: Math.max(0, ...sizes),
    },
    snapshot: {
      calls,
      cpuMs: round(cpuMs),
      wallMs: round(during.wallMs - before.wallMs + cost.wallMs - resumed.wallMs),
      cpuMsPerCall: calls > 0 ? round(cpuMs / calls) : null,
    },
  });
  await measure(cell, `${children} children ended${scope}`, false, note);
}

/** Copies finished messages of this run until the mailbox holds `total`. The host is stopped. */
async function fillMailbox(total: number): Promise<void> {
  const database = new PokebotsDatabase(userData);
  await runCauseEffect(database.initialize());
  const db = database.connection;
  const rows = db
    .prepare(
      `SELECT m.*, d.delivery_id, d.recipient_agent_id, d.status, d.turn_id, d.error, d.delivery_json
       FROM projection_mailbox_messages m JOIN projection_deliveries d ON d.message_id = m.message_id
       WHERE d.status = 'completed'`,
    )
    .all();
  assert.ok(rows.length > 0);
  const held = Number(db.prepare("SELECT COUNT(*) AS total FROM projection_mailbox_messages").get()?.total);
  const message = db.prepare("INSERT INTO projection_mailbox_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const delivery = db.prepare("INSERT INTO projection_deliveries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (let index = held; index < total; index += 1) {
    const row = rows[index % rows.length];
    assert.ok(row);
    const messageId = crypto.randomUUID();
    const deliveryId = crypto.randomUUID();
    const turnId = `stored-turn-${index}`;
    // Older than the run, so the copies are history and not the newest work.
    const createdAt = new Date(Date.now() - (total - index + 60) * 60_000).toISOString();
    const messageJson = { ...JSON.parse(String(row.message_json)), id: messageId, createdAt };
    const deliveryJson = { ...JSON.parse(String(row.delivery_json)), id: deliveryId, messageId, turnId, createdAt };
    message.run(
      messageId,
      row.sender_kind ?? null,
      row.sender_agent_id ?? null,
      row.text ?? null,
      row.reply_to_message_id ?? null,
      createdAt,
      JSON.stringify(messageJson),
      row.last_event_sequence ?? null,
    );
    delivery.run(
      deliveryId,
      messageId,
      row.recipient_agent_id ?? null,
      row.status ?? null,
      turnId,
      row.error ?? null,
      createdAt,
      JSON.stringify(deliveryJson),
      row.last_event_sequence ?? null,
    );
  }
  database.close();
}

/** The stored threads as an older version left them, so the next start must find what each one was for. */
function forgetPurposes(): void {
  const db = new Database(join(userData, "openbot.db"));
  db.exec(`UPDATE projection_agent_threads SET purpose = NULL, parent_agent_id = NULL, parent_thread_id = NULL
           WHERE NOT EXISTS (
             SELECT 1 FROM orchestration_events AS event
             WHERE event.aggregate_type = 'agent-thread' AND event.aggregate_id = thread_id
               AND event.event_type = 'agent-thread.own-chat'
           )`);
  db.close();
}

// ---- Which threads are chats of their own. ----
interface OwnershipCheck {
  name: string;
  ok: boolean;
  detail?: unknown;
}
const ownershipChecks: OwnershipCheck[] = [];
const expectOwnership = (name: string, ok: boolean, detail?: unknown) =>
  ownershipChecks.push({ name, ok, ...(ok ? {} : { detail }) });

/** The rows of side threads on every surface, as `surface agent/thread`. */
async function sideRows(agentIds: readonly string[]): Promise<string[]> {
  const seen = await surfaces(agentIds);
  const rows = {
    sidebar: [...seen.sidebarRows.keys()],
    chatsTab: seen.chatsTab,
    search: seen.search,
    phone: [...seen.phoneRows.keys()],
  };
  return SURFACES.flatMap((surface) =>
    rows[surface].flatMap((key) => (key.endsWith("/main") ? [] : `${surface} ${key}`)),
  );
}
const rowsFor = (keys: readonly string[]) =>
  SURFACES.flatMap((surface) => keys.map((key) => `${surface} ${key}`)).sort();
const same = (left: readonly string[], right: readonly string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

/** The list of an agent as a joined client reads it. */
async function joinedTasks(agentId: string): Promise<AgentTask[]> {
  const summary = await host.api(AGENT_TASKS_SUMMARY_ROUTES.summary, { agentId });
  assert.ok(isAgentTasksSummary(summary));
  const { tasks } = await runCauseEffect(
    readAgentThreadPurposes(
      async (_method, path, decode, body) => decode(await host.api(path, z.record(z.string(), z.string()).parse(body))),
      mergeAgentTasksSummary(summary).snapshot,
    ),
  );
  return tasks;
}
async function groupOf(agentId: string): Promise<Group> {
  return (await surfaces([agentId])).sidebarRows.get(`${agentId}/main`)?.group ?? "none";
}
async function stripOf(agentId: string, taskId: string | null = null): Promise<string[]> {
  const all = host.agents.listAgents();
  const agent = all.find(({ id }) => id === agentId);
  assert.ok(agent);
  return (await parentStrip(agent, all, taskId)).map((row) => `${row.title.split(" ").at(-1)} ${row.state}`).sort();
}

async function explicitThreadFromSideChat(): Promise<{ parent: AgentTask; child: AgentTask }> {
  const chief = await createAgent("Chief side thread");
  const title = "Sales and visibility walkthrough";
  const parent = await host.api(AGENT_TASKS_ROUTES.start, {
    agentId: chief,
    text: `Start a new thread explaining how to do this. Use different agents if needed.\n${work("side-request", [
      {
        tool: "start_task",
        tag: "call-side-explanation",
        args: { title, brief: work("side-explanation", [{ gate: "side-explanation-end" }]) },
      },
    ])}`,
  });
  assert.ok(isAgentTask(parent));
  const child = await task("side-explanation", chief);
  await started("side-explanation");
  const rows = await sideRows([chief]);
  expectOwnership(
    "start_task from a user side thread creates another chat on every surface as soon as it starts",
    same(rows, rowsFor([`${chief}/${parent.id}`, `${chief}/${child.id}`])),
    rows,
  );
  const strip = await stripOf(chief, parent.id);
  expectOwnership("the independent chat is absent from the parent strip while running", strip.length === 0, strip);
  await openGate("side-explanation-end");
  await quiet([chief]);
  await checkExplicitThread(parent, child, "after completion");
  return { parent, child };
}

async function checkExplicitThread(parent: AgentTask, child: AgentTask, when: string): Promise<void> {
  const { agentId } = child;
  const joined = (await joinedTasks(agentId)).find(({ id }) => id === child.id);
  const result = "RESULT side-explanation";
  const inChild = host.agents.readTask(agentId, child.id).messages.some(({ text }) => text.includes(result));
  const inParent = host.agents.readTask(agentId, parent.id).messages.some(({ text }) => text.includes(result));
  const strip = await stripOf(agentId, parent.id);
  expectOwnership(
    `${when}: the joined client lists the independent chat and its result stays there`,
    joined?.purpose === "independent" && joined.parent === null && inChild && !inParent && strip.length === 0,
    { purpose: joined?.purpose, parent: joined?.parent, inChild, inParent, strip },
  );
}

interface Owned {
  chief: string;
  worker: string;
  /** Threads that must stay inside a chat, by how the agent asked for them. */
  internal: Record<string, AgentTask>;
  /** Threads that show as chats of their own, by how. */
  own: Record<string, AgentTask>;
}
const HOST_SENDER = { id: "verified-work", name: "Verification" };

async function ownership(): Promise<Owned> {
  const chief = await createAgent("Owner chief");
  const worker = await createAgent("Owner worker");
  const both = [chief, worker];
  await tell(chief, work("own-hello"));
  await started("own-hello");
  await quiet(both);
  await readChat(chief, null);
  const noticesFrom = host.notices.length;

  // Each way in which an agent can start a thread, in one turn.
  const held = (name: string) => work(`own-${name}`, [{ gate: "own-end" }]);
  const message = (name: string, to: string, more: ToolArguments): Step => ({
    tool: "send_message",
    tag: `call-own-${name}`,
    args: { recipientAgentIds: [to], text: held(name), newThread: true, ...more },
  });
  const steps: Record<string, Step> = {
    "no-reply": message("no-reply", worker, { expectsReply: false }),
    self: message("self", chief, {}),
    scripted: message("scripted", chief, {}),
    independent: message("independent", worker, { independent: true }),
    reply: message("reply", worker, {}),
    "start-task": {
      tool: "start_task",
      tag: "call-own-start-task",
      args: { title: "Task own-start-task", brief: held("start-task") },
    },
    launch: {
      tool: "start_agent_task",
      tag: "call-own-launch",
      args: { agentId: worker, brief: held("launch") },
    },
  };
  await tell(chief, work("own-chief", Object.values(steps)));
  const made: Record<string, AgentTask> = {};
  for (const name of Object.keys(steps)) {
    made[name] = await task(`own-${name}`, ["self", "scripted", "start-task"].includes(name) ? chief : worker);
    await started(`own-${name}`);
  }
  await until("the end of the chief turn", () => ready(!host.window.serverState(host.serverId)?.activeTurns[chief]));
  const requested = made["start-task"];
  assert.ok(requested);
  const requestedRows = rowsFor([`${chief}/${requested.id}`]);
  const startedRows = await sideRows(both);
  expectOwnership(
    "only start_task creates its own row for agent-started work",
    same(startedRows, requestedRows),
    startedRows,
  );
  const chiefGroup = await groupOf(chief);
  expectOwnership("the chat that asked is in Working while any of them works", chiefGroup === "working", chiefGroup);
  const strip = await stripOf(chief);
  expectOwnership(
    "the chat that asked shows only internal helpers as running",
    same(
      strip,
      Object.entries(made).flatMap(([name, { title }]) =>
        name === "start-task" ? [] : `${title.split(" ").at(-1)} running`,
      ),
    ),
    strip,
  );
  await openGate("own-end");
  await quiet(both);
  await Bun.sleep(60);
  const endedRows = await sideRows(both);
  expectOwnership("only start_task keeps its row when work ends", same(endedRows, requestedRows), endedRows);
  const threads = new Set(
    Object.values(made).flatMap(({ threadId }) => (threadId === requested.threadId ? [] : threadId)),
  );
  const noticed = host.notices.slice(noticesFrom).filter(({ threadId }) => threadId && threads.has(threadId));
  expectOwnership("internal threads send no notification", noticed.length === 0, noticed);
  const answers = (await runCauseEffect(host.agents.readConversationPageFor(chief, host.owner, undefined, 50))).messages
    .filter((item) => item.senderAgentId === worker)
    .map((item) => /RESULT own-([a-z-]+)/.exec(item.text)?.[1])
    .sort();
  expectOwnership(
    "only the work that was asked for an answer sends one",
    JSON.stringify(answers) === JSON.stringify(["launch", "reply"]),
    answers,
  );
  const afterwards = await groupOf(chief);
  expectOwnership("the chat that asked leaves Working", afterwards !== "working", afterwards);

  // Work below work, with no answer asked for.
  await tell(
    chief,
    work("own-outer-chief", [
      {
        tool: "start_agent_task",
        tag: "call-own-outer",
        args: {
          agentId: worker,
          brief: work("own-outer", [
            {
              tool: "send_message",
              tag: "call-own-inner",
              args: {
                recipientAgentIds: [worker],
                newThread: true,
                text: work("own-inner", [{ gate: "own-inner-end" }]),
              },
            },
          ]),
        },
      },
    ]),
  );
  made.outer = await task("own-outer", worker);
  made.inner = await task("own-inner", worker);
  await started("own-inner");
  await until("the end of the outer worker", () =>
    ready(host.agents.listTasks(worker).tasks.find(({ id }) => id === made.outer?.id)?.state === "idle"),
  );
  await until("the end of the chief turn", () => ready(!host.window.serverState(host.serverId)?.activeTurns[chief]));
  const nestedGroup = await groupOf(chief);
  const nestedRows = await sideRows(both);
  expectOwnership(
    "nested work with no answer keeps the first chat in Working and has no row",
    nestedGroup === "working" && same(nestedRows, requestedRows),
    { nestedGroup, nestedRows },
  );
  await openGate("own-inner-end");
  await quiet(both);

  // The chat that asked is deleted while its work runs.
  const orphanWork = work("own-orphan", [
    { gate: "own-orphan-ask" },
    { approval: "deploy report" },
    { gate: "own-orphan-end" },
  ]);
  const parent = await host.api(AGENT_TASKS_ROUTES.start, {
    agentId: chief,
    text: work("own-parent", [
      { tool: "start_agent_task", tag: "call-own-orphan", args: { agentId: worker, brief: orphanWork } },
    ]),
  });
  assert.ok(isAgentTask(parent));
  made.orphan = await task("own-orphan", worker);
  await started("own-orphan");
  await until("the end of the parent thread turn", () =>
    ready(host.agents.listTasks(chief).tasks.find(({ id }) => id === parent.id)?.state === "idle"),
  );
  await runCauseEffect(host.agents.deleteTask({ agentId: chief, taskId: parent.id }));
  const orphanRows = await sideRows(both);
  const orphanGroup = await groupOf(worker);
  const orphanStrip = await stripOf(worker);
  expectOwnership(
    "work of a deleted chat moves to the own chat of its agent, which is in Working",
    same(orphanRows, requestedRows) && orphanGroup === "working" && orphanStrip.includes("own-orphan running"),
    { orphanRows, orphanGroup, orphanStrip },
  );
  const joined = (await joinedTasks(worker)).find(({ id }) => id === made.orphan?.id);
  expectOwnership(
    "a joined client gets the same home for it",
    joined?.purpose === "internal" && joined.parent?.parentAgentId === worker && joined.parent.parentTaskId === null,
    joined,
  );
  await openGate("own-orphan-ask");
  const approval = await until("the approval of the orphan", () =>
    host.approvals.find((item) => item.threadId === made.orphan?.threadId),
  );
  const asking = await groupOf(worker);
  expectOwnership("its approval puts that chat in Needs you", asking === "needsYou", asking);
  await runCauseEffect(host.agents.respondToApproval({ requestId: approval.requestId, decision: "accept" }));
  await openGate("own-orphan-end");
  await quiet(both);
  const listed = chatLineage(host.lists[worker]?.tasks ?? [], { agentId: worker, taskId: null });
  const history = host.agents.readTask(worker, made.orphan.id).messages;
  expectOwnership(
    "its history stays readable from that chat",
    listed.previous.some(({ id }) => id === made.orphan?.id) && history.some(({ text }) => text.includes("RESULT")),
    { previous: listed.previous.map(({ title }) => title), history: history.length },
  );

  // A whole agent that asked is deleted.
  const leaver = await createAgent("Owner leaver");
  await tell(
    leaver,
    work("own-leaver", [
      {
        tool: "start_agent_task",
        tag: "call-own-left",
        args: { agentId: worker, brief: work("own-left", [{ gate: "own-left-end" }]) },
      },
    ]),
  );
  made.left = await task("own-left", worker);
  await started("own-left");
  await until("the end of the leaver turn", () => ready(!host.window.serverState(host.serverId)?.activeTurns[leaver]));
  await runCauseEffect(host.agents.deleteAgent(leaver));
  const leftParent = host.lists[worker]?.tasks.find(({ id }) => id === made.left?.id);
  expectOwnership(
    "work of a deleted agent moves to the own chat of its agent",
    leftParent?.purpose === "internal" && leftParent.parent?.parentAgentId === worker,
    leftParent,
  );
  await openGate("own-left-end");
  await quiet(both);

  // Messages that no person wrote.
  const reply = made.reply;
  const { scripted } = made;
  assert.ok(reply && scripted && made.launch && made.self && made.independent);
  await runCauseEffect(
    host.agents.sendMessage({ agentId: worker, taskId: reply.id, text: work("own-automatic") }, HOST_SENDER),
  );
  await started("own-automatic");
  await quiet(both);
  const automatic = host.agents.readTask(worker, reply.id).messages.find(({ text }) => text.includes("own-automatic"));
  expectOwnership(
    "a message that the host writes keeps its sender and makes no chat",
    automatic?.senderMember?.id === HOST_SENDER.id && same(await sideRows(both), requestedRows),
    automatic,
  );
  await runCauseEffect(
    host.agents.sendMessage(
      { agentId: worker, taskId: made.launch.id, text: work("own-late") },
      undefined,
      undefined,
      true,
    ),
  );
  await started("own-late");
  await quiet(both);
  const lateRows = await sideRows(both);
  expectOwnership("a late answer to a question of the work makes no chat", same(lateRows, requestedRows), lateRows);
  await imported(worker, made.orphan.id);
  const routine = host.agents.createRoutine({
    agentId: chief,
    name: "Script event",
    instruction: work("own-event"),
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  // The person is not in this thread: another chat of the agent tells it to wait.
  await tell(
    chief,
    work("own-wait-chief", [
      {
        tool: "send_message",
        tag: "call-own-wait",
        args: {
          recipientAgentIds: [chief],
          taskId: scripted.id,
          text: work("own-wait", [
            {
              tool: "await_event",
              tag: "own-waiting",
              args: { note: "The build of the release", routineId: routine.id },
            },
          ]),
        },
      },
    ]),
  );
  assert.equal((await toolResult("own-waiting")).result?.success, true);
  await quiet(both);
  await runCauseEffect(host.agents.testRoutine({ agentId: chief, routineId: routine.id }));
  // The prompt of the event quotes the message that waits, so the fixture does not name its turn.
  const event = await until("the script event", () => scriptEvent(chief, scripted.id));
  await quiet(both);
  expectOwnership(
    "a script event in a thread is stored as a routine's, and makes no chat",
    event?.source === "routine" && event.routine?.routineId === routine.id && same(await sideRows(both), requestedRows),
    event,
  );

  // A person can also make internal work a chat of its own.
  await host.api(AGENT_THREAD_PURPOSE_ROUTES.promote, { agentId: worker, taskId: made.launch.id });
  await host.api(AGENT_THREAD_PURPOSE_ROUTES.promote, { agentId: chief, taskId: made.self.id });
  await host.api(AGENT_TASKS_ROUTES.send, {
    agentId: worker,
    taskId: made.independent.id,
    text: work("own-person"),
  });
  await started("own-person");
  await quiet(both);
  const { launch, self, independent, "start-task": startTask, ...internal } = made;
  assert.ok(startTask);
  const owned: Owned = { chief, worker, internal, own: { launch, self, independent, startTask } };
  await checkOwned(owned, "after a person promoted two threads and wrote in one");
  return owned;
}
/** The history of an agent on another computer: its work, a chat that a person made of it, and a lost routine. */
async function imported(worker: string, orphanId: string): Promise<void> {
  const copy = await createAgent("Owner copy");
  const history = host.agents.readTransferHistory(worker).filter((thread) => !thread.main && thread.origin === "agent");
  const title = host.agents.listTasks(worker).tasks.find((item) => item.id === orphanId)?.title;
  const base = history.find((thread) => thread.title === title);
  assert.ok(base);
  const threads = [
    { ...base, title: "Imported work" },
    { ...base, title: "Imported own chat", ownChat: true },
    { ...base, title: "Imported routine", routineId: "routine-that-is-gone" },
  ];
  for (const thread of threads)
    await runCauseEffect(
      host.agents.importTransferHistory(
        { agentId: copy, thread, files: new Map(), agentIds: new Map(), routineIds: new Map(), runIds: new Map() },
        host.owner,
      ),
    );
  const found = Object.fromEntries(host.agents.listTasks(copy).tasks.map(({ title, purpose }) => [title, purpose]));
  expectOwnership(
    "an import hides only the work of agents, not a chat of a person or of a routine that is gone",
    found["Imported work"] === "internal" &&
      found["Imported own chat"] === "independent" &&
      found["Imported routine"] === "independent",
    found,
  );
}
const scriptEvent = (agentId: string, taskId: string) =>
  host.agents.readTask(agentId, taskId).messages.find(({ text }) => text.trim() === work("own-event"));
async function task(tag: string, worker: string): Promise<AgentTask> {
  const child = await childOf(tag, worker);
  assert.ok(child, `No thread for ${tag}.`);
  return child;
}

async function checkOwned({ chief, worker, internal, own }: Owned, when: string): Promise<void> {
  const rows = await sideRows([chief, worker]);
  const expected = rowsFor(Object.values(own).map((item) => `${item.agentId}/${item.id}`));
  expectOwnership(`${when}: exactly the independent chats have a row on each surface`, same(rows, expected), {
    rows,
    expected,
  });
  const lists = [...(await joinedTasks(chief)), ...(await joinedTasks(worker))];
  const wrong = Object.entries(internal).flatMap(([name, { id }]) => {
    const found = lists.find((item) => item.id === id);
    return found?.purpose === "internal" && found.parent
      ? []
      : [{ name, purpose: found?.purpose, parent: found?.parent }];
  });
  expectOwnership(
    `${when}: a joined client gets all other threads as internal work of a chat`,
    wrong.length === 0,
    wrong,
  );
}

const threadRows = () => {
  const db = new Database(join(userData, "openbot.db"), { readonly: true });
  try {
    return {
      threads: db
        .query(
          `SELECT thread_id, purpose, parent_agent_id, parent_thread_id, title, updated_at, archived_at
           FROM projection_agent_threads ORDER BY thread_id`,
        )
        .all(),
      messages: db.query("SELECT COUNT(*) AS total FROM projection_thread_messages").get(),
      events: db.query("SELECT COUNT(*) AS total FROM orchestration_events").get(),
    };
  } finally {
    db.close();
  }
};

/** The stored threads as the build before this one left them (#785). The host is stopped. */
function ageOwnership({ chief, internal, own }: Owned, parent: AgentTask, child: AgentTask): void {
  const db = new Database(join(userData, "openbot.db"));
  const set = db.query("UPDATE projection_agent_threads SET purpose = ? WHERE thread_id = ?");
  // Before #810, start_task was stored as internal with no own-chat event.
  assert.ok(own.startTask);
  set.run("internal", own.startTask.threadId);
  db.query(
    "UPDATE projection_agent_threads SET purpose = 'internal', parent_agent_id = ?, parent_thread_id = ? WHERE thread_id = ?",
  ).run(parent.agentId, parent.threadId, child.threadId);
  // No answer came back, so that build made a visible chat.
  for (const name of ["no-reply", "inner"]) set.run("independent", internal[name]?.threadId ?? "");
  // The live case: linked to its parent, with no purpose, because a script event looked like a person.
  set.run(null, internal.scripted?.threadId ?? "");
  db.query(
    `UPDATE projection_thread_messages SET item_type = NULL,
       message_json = json_remove(json_set(message_json, '$.source', 'user'), '$.itemType', '$.routine')
     WHERE thread_id = ? AND json_extract(message_json, '$.source') = 'routine'`,
  ).run(internal.scripted?.threadId ?? "");
  // The host wrote in this one, and that build took it for a person.
  set.run("independent", internal.reply?.threadId ?? "");
  // No known parent.
  db.query(
    "UPDATE projection_agent_threads SET purpose = NULL, parent_agent_id = NULL, parent_thread_id = NULL WHERE thread_id = ?",
  ).run(internal.orphan?.threadId ?? "");
  // A person's threads: promoted, and written in. That build recorded no promotion.
  set.run(null, own.independent?.threadId ?? "");
  for (const { threadId } of [own.launch, own.independent, own.startTask, child].flatMap((item) => item ?? [])) {
    db.query(
      `DELETE FROM orchestration_command_receipts WHERE command_id IN (
         SELECT command_id FROM orchestration_events WHERE aggregate_id = ? AND event_type = 'agent-thread.own-chat')`,
    ).run(threadId);
    db.query("DELETE FROM orchestration_events WHERE aggregate_id = ? AND event_type = 'agent-thread.own-chat'").run(
      threadId,
    );
  }
  assert.ok(chief);
  db.close();
}

async function ownershipAfterRestarts(owned: Owned, parent: AgentTask, child: AgentTask): Promise<void> {
  const settle = () => quiet([owned.chief, owned.worker]);
  await host.stop();
  host = await startHost();
  await settle();
  await checkOwned(owned, "after a restart");
  await host.stop();
  const before = threadRows();
  ageOwnership(owned, parent, child);
  host = await startHost();
  await settle();
  await checkExplicitThread(parent, child, "after restoring the hidden side chat");
  await checkOwned(owned, "after an update from the build before");
  const task = owned.internal.scripted;
  assert.ok(task);
  const event = scriptEvent(owned.chief, task.id);
  expectOwnership(
    "after an update from the build before: the script event has its sender again",
    event?.source === "routine" && event.itemType === "routine",
    event,
  );
  await host.stop();
  const repaired = threadRows();
  expectOwnership(
    "the update keeps each thread, title, time and message",
    JSON.stringify(repaired.messages) === JSON.stringify(before.messages) &&
      repaired.threads.length === before.threads.length,
    { before: before.messages, repaired: repaired.messages },
  );
  host = await startHost();
  await settle();
  await host.stop();
  const again = threadRows();
  expectOwnership("the next start changes nothing", JSON.stringify(again) === JSON.stringify(repaired), {
    events: [repaired.events, again.events],
  });
  host = await startHost();
}

/** The behavior after the change. Only `--expect` checks it. */
function expectations(): string[] {
  const failed = ownershipChecks.flatMap(({ name, ok }) => (ok ? [] : [name]));
  if (OWNERSHIP_ONLY) return failed;
  for (const path of ["start_agent_task", "send_message new thread"] as const)
    if (nestedAnswers.get(path) !== 2)
      failed.push(`${path}, nested: the parent has ${nestedAnswers.get(path)} answers of the first worker, not 2`);
  for (const item of measures) {
    const name = `${item.path}, ${item.scenario}`;
    const total = SURFACES.reduce((sum, surface) => sum + item.rows[surface], 0);
    const promoted = item.scenario.startsWith("person wrote") || item.scenario === "after restart, completed work";
    const requested = item.path === "start_task";
    if ((promoted || requested) && item.rows.sidebar === 0) failed.push(`${name}: the independent chat has no row`);
    if (requested && Object.keys(item.strip).length > 0)
      failed.push(`${name}: the independent chat is in the parent strip`);
    // The own chat of another agent and a chat started with start_task have their own row and notices.
    if (!promoted && !requested && item.path !== "send_message own chat") {
      if (total > 0) failed.push(`${name}: the delegated work has ${total} rows of its own`);
      if (item.unread.chats > 0) failed.push(`${name}: the delegated work has an unread mark`);
      // An approval must reach the person, so its notification is measured and not judged.
      const { phone, desktop } = item.notified;
      if (phone + desktop > 0 && item.scenario !== "waits for approval")
        failed.push(`${name}: the delegated work sent ${phone + desktop} notifications`);
    }
    // The person hears once that the work ended or failed: from the chat that asked.
    const ends =
      ["completed", "failed", "nested, all ended"].includes(item.scenario) || /children ended/.test(item.scenario);
    const { parentPhone, parentDesktop } = item.notified;
    // The failure is measured from the message of the person, whose own answer notifies too.
    const expected = item.scenario === "failed" ? 2 : 1;
    // The result of `start_task` stays in the task, so the parent has no news to tell.
    if (
      item.path !== "send_message own chat" &&
      item.path !== "start_task" &&
      ends &&
      (parentPhone !== expected || parentDesktop !== expected)
    )
      failed.push(
        `${name}: the parent sent ${parentPhone} phone and ${parentDesktop} desktop notifications, not ${expected}`,
      );
    // The first worker answered from its own chat, so the parent waits for nothing. The first worker does.
    const answered = item.path === "send_message own chat" && item.scenario === "nested, inner worker runs";
    if (
      item.childWorks &&
      !answered &&
      !requested &&
      item.parent.sidebar !== "working" &&
      item.parent.sidebar !== "needsYou"
    )
      failed.push(`${name}: the parent shows ${item.parent.sidebar} while a child works`);
    if (!item.childWorks && item.parent.sidebar === "working") failed.push(`${name}: the parent stays in Working`);
  }
  return failed;
}

function markdown(): string {
  const counts = (record: Partial<Record<string, number>>) =>
    Object.entries(record)
      .map(([key, value]) => `${value} ${key}`)
      .join(", ") || "0";
  const lines = [
    "| Path | Scenario | Rows: sidebar / Chats tab / search / phone | Unread chats | Notified by child: phone / desktop | Notified by parent: phone / desktop | Child works | Parent: sidebar / phone | Parent strip |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const path of PATHS)
    for (const item of measures.filter((entry) => entry.path === path)) {
      const { chatsTab, search, phone } = item.rows;
      const falseDone =
        path !== "start_task" && item.childWorks && item.parent.sidebar === "done" ? " (false Done)" : "";
      const endless = !item.childWorks && item.parent.sidebar === "working" ? " (endless Working)" : "";
      lines.push(
        `| ${path} | ${item.scenario} | ${counts(item.groups)} / ${chatsTab} / ${search} / ${phone} | ${item.unread.chats} | ${item.notified.phone} / ${item.notified.desktop} | ${item.notified.parentPhone} / ${item.notified.parentDesktop} | ${item.childWorks ? "yes" : "no"} | ${item.parent.sidebar}${falseDone}${endless} / ${item.parent.phone} | ${counts(item.strip)} |`,
      );
    }
  lines.push(
    "",
    "| Path | Children (accepted) | Stored messages | Started p50 / p95 ms | Progress p50 / p95 ms | Ended p50 / p95 ms | agent-tasks-changed: events / KB | Snapshot: calls / CPU ms / CPU ms per call |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const item of loads) {
    const { started: start, progress, ended } = item.latencyMs;
    const times = ({ p50, p95 }: typeof start) => (p50 === null ? "n/a" : `${p50} / ${p95}`);
    lines.push(
      `| ${item.path} | ${item.children} (${item.accepted}) | ${item.storedMessages} | ${times(start)} | ${times(progress)} | ${times(ended)} | ${item.taskEvents.count} / ${Math.round(item.taskEvents.bytes / 1024)} | ${item.snapshot.calls} / ${item.snapshot.cpuMs} / ${item.snapshot.cpuMsPerCall ?? "n/a"} |`,
    );
  }
  return lines.join("\n");
}

// ---- The run. ----
const begun = performance.now();
const phase = (name: string) =>
  process.stderr.write(`[${((performance.now() - begun) / 1_000).toFixed(1)} s] ${name}\n`);
let error: string | null = null;
let unmet: string[] = [];
try {
  await mkdir(userData);
  host = await startHost();
  phase("scenarios");
  const kept: Cell[] = [];
  const cut: Cell[] = [];
  if (OWNERSHIP_ONLY) {
    const { parent, child } = await explicitThreadFromSideChat();
    await ownershipAfterRestarts(await ownership(), parent, child);
    await checkExplicitThread(parent, child, "after restart");
  }
  // The paths do not share an agent, so they run side by side.
  await Promise.all(
    (OWNERSHIP_ONLY ? [] : PATHS).map(async (path, index) => {
      const id = `p${index + 1}`;
      await queued(path, id);
      kept.push(await lifecycle(path, id));
      kept.push(await failure(path, id));
      await stopped(path, id);
      await nested(path, id);
      cut.push(await heldAtRestart(path, id));
    }),
  );
  // The load runs one path at a time, so no other work of this script is in its numbers.
  for (const [index, path] of (OWNERSHIP_ONLY ? [] : PATHS).entries())
    for (const children of QUICK ? [5] : [5, 20]) {
      phase(`${path}, ${children} children`);
      await fanOut(path, `p${index + 1}`, children);
    }
  phase("restart");
  await host.stop();
  if (!OWNERSHIP_ONLY) forgetPurposes();
  host = await startHost();
  await quiet(host.agents.listAgents().map((agent) => agent.id));
  for (const cell of kept) {
    cell.noticesFrom = 0;
    await measure(
      cell,
      cell.tag.startsWith("life") ? "after restart, completed work" : "after restart, retried work",
      false,
    );
  }
  for (const cell of cut) {
    cell.noticesFrom = 0;
    await measure(cell, "after restart, work cut off by the restart", false);
  }
  await host.stop();
  if (!QUICK && !OWNERSHIP_ONLY) {
    phase(`${MAILBOX_MESSAGES} stored messages`);
    await fillMailbox(MAILBOX_MESSAGES);
    host = await startHost();
    await fanOut("start_agent_task", "big", 20);
    await host.stop();
  }
  if (EXPECT || OWNERSHIP_ONLY) unmet = expectations();
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
}
phase("done");
const commit = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: import.meta.dirname })
  .stdout.toString()
  .trim();
const report = {
  completed: error === null,
  mode: OWNERSHIP_ONLY ? "ownership" : EXPECT ? "expect" : "measure",
  commit,
  seconds: Math.round((performance.now() - begun) / 1_000),
  computer: { cpus: cpus().length, load: loadavg() },
  error,
  unmet,
  ownership: ownershipChecks,
  measures,
  loads,
};
const table = OWNERSHIP_ONLY
  ? ownershipChecks.map(({ name, ok }) => `- ${ok ? "pass" : "FAIL"}: ${name}`).join("\n")
  : markdown();
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(join(OUT, "report.md"), `${table}\n`);
process.stdout.write(`${table}\n`);
if (error) process.stderr.write(`${error}\n`);
for (const line of unmet) process.stderr.write(`Not met: ${line}\n`);
process.exit(error || unmet.length > 0 ? 1 : 0);
