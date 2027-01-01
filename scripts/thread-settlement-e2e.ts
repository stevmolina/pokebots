// Runs the real host, its agent service and its Team API on a temporary profile, with a Codex app-server
// fixture and a fake clock. Checks the automatic settle of the sidebar (`thread-settlement-v1`): a chat
// that completed and that the member read settles after 30 idle minutes, for that member only; unread,
// running, failed, pinned, snoozed and reopened chats stay; a merged pull request settles at once; new
// work wakes a chat; a stale settle cannot hide newer work; the states survive a restart; two devices of
// one member get each change; simultaneous changes both land; and a seed keeps the earlier states. Chats
// that ended settle too: an interrupted chat that a newer worker took over settles at once, a read one
// settles after 24 idle hours unless a linked pull request is open, and quiet output after the read (a
// quiet routine answer) does not keep the main chat open or wake it. Archived and settled are one state
// (`thread-settlement-archived-v1`): an archive from an older client reads as settled, an unsettle or a
// message restores it, the automatic archive settles instead, and settled threads do not count toward the
// open thread limit. A chat that the user settled stays settled through routine runs, open plans and running
// turns; only a person's message or a new question wakes it. A chat with an open wait or an unfinished plan is
// in `backgroundWork` of the runtime snapshot, and the routine run that wakes the wait runs in that chat.
// Run: bun scripts/thread-settlement-e2e.ts. Report: .openbot-build/thread-settlement-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_PROVIDERS,
  type AgentTask,
  DEFAULT_THREAD_AUTO_ARCHIVE,
  decideThreadSettlement,
  isAgentTasksSnapshot,
  isThreadSettlementSnapshot,
  THREAD_SETTLE_ENDED_MS,
  type ThreadAutoArchiveSetting,
  type ThreadSettlementSnapshot,
  type ThreadSettlementState,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@pokebots/contracts/team-protocol";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_READS_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import { THREAD_SETTLEMENT_ARCHIVED_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-archived-v1";
import {
  THREAD_SETTLEMENT_CAPABILITY,
  THREAD_SETTLEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { CHAT_LIST_SECTIONS, chatListSections, chatSettledBy, taskChatPhase } from "@pokebots/team-client/chat-state";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentThreadRecord } from "../src/backend/agent-threads/agent-thread-store";
import type { TeamApiBrowser, TeamApiThreadSettlement } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/thread-settlement-e2e");
const HOST_VERSION = "0.0.0-e2e";
const MINUTE = 60_000;
const fixtureRoot = process.env.OPENBOT_THREAD_SETTLEMENT_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "openbot-thread-settlement-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup. The host and provider adapters must see the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_THREAD_SETTLEMENT_FIXTURE_ROOT: root },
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
await mkdir(home, { recursive: true });
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;

// The main process imports Electron for its windows and IPC. No check here opens a window.
plugin({
  name: "thread-settlement-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => HOST_VERSION, isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

const { TeamApiServer } = await import("../src/main/team-api-server");
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");
const { TeamStore } = await import("../src/main/team-store");
const { GitHubPullRequestStates } = await import("../src/main/thread-auto-archive");
const { ThreadSettlementService } = await import("../src/main/thread-settlement");
const { OWNER_SETTLEMENT_KEY, ThreadSettlementStore } = await import("../src/main/thread-settlement-store");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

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

// "RUN <tag>" ends the turn at once. "HOLD <tag>" keeps it running until the test writes release-<tag>.
const FAKE_CODEX = `#!/usr/bin/env node
const { existsSync, watchFile, unwatchFile } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let threads = 0;
let turns = 0;
const background = new Set();
const pendingCalls = new Map();
const planThreads = new Set();
const finish = (threadId, turnId, text, status = "completed") => {
  if (planThreads.has(threadId)) write({ method: "turn/plan/updated", params: { threadId, turnId, plan: [
    { step: "Build", status: "completed" }, { step: "Install", status: "pending" },
  ] } });
  if (text) write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" } } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const pending = pendingCalls.get(message.id);
  if (!message.method && pending) {
    pendingCalls.delete(message.id);
    return finish(pending.threadId, pending.turnId, JSON.stringify(message.result || message.error));
  }
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({
      config: { mcp_servers: {} },
      layers: [{ name: { type: "user", file: join(process.env.CODEX_HOME, "config.toml") }, version: "fixture", config: {} }],
    });
    case "hooks/list": return respond({ data: [] });
    case "config/batchWrite":
    case "thread/name/set":
    case "thread/archive": return respond({});
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "thread/unsubscribe":
      respond({ status: "unsubscribed" });
      return write({ method: "thread/closed", params: { threadId: params.threadId } });
    case "thread/turns/list":
    case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "thread/backgroundTerminals/list": return respond({ data: background.has(params.threadId) ? [{}] : [], nextCursor: null });
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      const work = [...text.matchAll(/^(RUN|HOLD|BACKGROUND|STARTTASK|FAIL|PLAN) ([A-Z0-9-]+)/gm)].at(-1);
      if (work) planThreads.delete(threadId);
      if (work?.[1] === "PLAN") planThreads.add(threadId);
      const wait = /^WAITFOR ([0-9A-Za-z-]+)/m.exec(text);
      if (wait) {
        const id = "tool-" + turnId;
        pendingCalls.set(id, { threadId, turnId });
        return write({ id, method: "item/tool/call", params: {
          threadId, turnId, callId: id, namespace: "openbot", tool: "await_event",
          arguments: { note: "The build of the release", routineId: wait[1] },
        } });
      }
      if (work?.[1] === "BACKGROUND") {
        background.add(threadId);
        return setImmediate(() => finish(threadId, turnId, "Background terminal started."));
      }
      const closePR = (number, target = threadId, exitCode = 0) => write({method:"item/completed",params:{threadId:target,turnId,item:{
        type:"commandExecution",id:"close-"+turnId,status:"completed",exitCode,
        command:"gh pr "+(number===42?"merge":"close")+" "+number+" -R acme/widgets"+(number===42?" --squash":""),
        aggregatedOutput:exitCode?"failed":""}}});
      if(work?.[2]==="FENCE") return setImmediate(()=>finish(threadId,turnId,"Example only:"+String.fromCharCode(10,96,96,96,10)+"Opened PR https://github.com/acme/widgets/pull/41"+String.fromCharCode(10,96,96,96)));
      if(work?.[2]==="OTHER") {closePR(41); return setImmediate(()=>finish(threadId,turnId,"Done."));}
      if(work?.[2]==="UNKNOWN" || work?.[2]==="FAILED") {
        if(work[2]==="FAILED") closePR(41,threadId,1);
        return setImmediate(()=>finish(threadId,turnId,"Opened PR https://github.com/acme/widgets/pull/41"));
      }
      if (work?.[2].startsWith("CREATE-")) {
        const number = work[2].slice(7);
        const item = {type:"commandExecution", id:"create-" + turnId, command:"gh pr create --fill", exitCode:0,
          status:"completed", aggregatedOutput:"https://github.com/" + (number===process.env.VERIFIED_LIVE_PR?"stevmolina/pokebots":"acme/widgets") + "/pull/" + number};
        write({method:"item/completed",params:{threadId,turnId,item}});
        if(number==="41" || number==="44") closePR(Number(number));
        if(work[1] === "RUN") return setImmediate(() => finish(threadId,turnId,"Done."));
      }
      if (work?.[2] === "NESTED" || work?.[2] === "EXAMPLE") {
        const activity = (threadId, agentThreadId, kind) => write({method:"item/completed",params:{threadId,turnId,
          item:{type:"subAgentActivity",id:"activity-" + agentThreadId + kind,agentThreadId,kind}}});
        activity(threadId,"first","started");
        activity("first","second","started");
        if(work[2]==="EXAMPLE"){
          write({method:"item/completed",params:{threadId:"second",turnId,item:{type:"agentMessage",id:"example",phase:"final_answer",
            text:["~~~md","Opened PR https://github.com/acme/widgets/pull/42","~~~"].join(String.fromCharCode(10))}}});
          activity("first","second","completed");
          activity(threadId,"first","completed");
          return setImmediate(()=>finish(threadId,turnId,"Done."));
        }
        write({method:"item/completed",params:{threadId,turnId,item:{type:"mcpToolCall",id:"nested-create",
          tool:"github_create_pull_request",status:"completed",result:{structuredContent:{display_url:"https://github.com/acme/widgets/pull/42"}}}}});
        write({method:"item/completed",params:{threadId:"second",turnId,item:{type:"mcpToolCall",id:"nested-merge",
          tool:"github_merge_pull_request",arguments:{repository_full_name:"acme/widgets",pr_number:42}, status:"completed",result:{structuredContent:{merged:true}}}}});
        activity("first","second","completed");
        activity(threadId,"first","completed");
        return setImmediate(() => finish(threadId,turnId,"Done."));
      }
      if (work?.[2] === "NATIVE") {
        const item = {type:"collabAgentToolCall",id:"spawn-" + turnId,tool:"spawnAgent",status:"completed",
          receiverThreadIds:["native-child"],agentsStates:{"native-child":{status:"completed",message:"I opened PR https://github.com/acme/widgets/pull/42"}}};
        write({method:"item/completed",params:{threadId,turnId,item}});
        closePR(42);
        return setImmediate(() => finish(threadId,turnId,"Done."));
      }
      if (work?.[2] === "REPORT") closePR(43);
      if (work?.[2] === "REPORT") return setImmediate(() => finish(threadId,turnId,"Opened PR https://github.com/acme/widgets/pull/43"));
      if (work?.[1] === "STARTTASK") {
        const id = "tool-" + turnId;
        pendingCalls.set(id, { threadId, turnId });
        return write({ id, method: "item/tool/call", params: {
          threadId, turnId, callId: id, namespace: "openbot", tool: work[2] === "RETURN" ? "start_agent_task" : "start_task",
          arguments: work[2] === "RETURN" ? {brief:"RUN REPORT"} : { title: "Started by agent", brief: work[2] === "TREE" ? "RUN REPORT" : "RUN STARTED-BY-AGENT" },
        } });
      }
      if (work?.[1] === "FAIL") return setImmediate(() => finish(threadId, turnId, null, "failed"));
      if (!work || work[1] === "RUN" || work[1] === "PLAN") return setImmediate(() => finish(threadId, turnId, "Done."));
      const file = join(${JSON.stringify(root)}, "release-" + work[2]);
      const release = () => {
        if (!existsSync(file)) return;
        unwatchFile(file, release);
        finish(threadId, turnId, "Done.");
      };
      if (existsSync(file)) release();
      else watchFile(file, { interval: 50 }, release);
      return;
    }
    case "turn/interrupt":
      respond({});
      return finish(params.threadId, params.turnId, null, "interrupted");
    default:
      if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;
await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });

const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, home, database);
const threads = new AgentThreadStore(database);
const mailbox = new MailboxStore(userData, store.sharedRoot, database);
const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "team.json"));
const agentAccess = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
const settlementPath = join(userData, "pokebots-thread-settlement-v1.json");
const owner = { username: "test-owner", password: "e2e-owner-password" };
const member = { username: "test-member", password: "e2e-member-password" };

const agents = new AgentService({
  store,
  mailbox,
  browser: agentBrowser,
  sidebarLayout,
  preferredProvider: "codex",
  requestTimeoutMs: 2500,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  memoryReviewInterval: () => 0,
  hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => 20 },
});

// GitHub: each pull request answers what `pullRequests` holds now. Calls are counted.
const pullRequests = new Map<
  number,
  { state: "open" | "closed"; merged: boolean; merged_at: string | null; closed_at?: string }
>();
let githubCalls = 0;
let githubOffset = 0;
/** Runs once at the next GitHub call, before it answers: new work that comes while a sweep waits for GitHub. */
let duringGithubCall: (() => Promise<void>) | null = null;
const githubFetch = async (input: string | URL | Request): Promise<Response> => {
  githubCalls += 1;
  const during = duringGithubCall;
  duringGithubCall = null;
  if (during) await during();
  const match = /\/repos\/acme\/widgets\/pulls\/(\d+)$/u.exec(new URL(String(input)).pathname);
  const pull = match ? pullRequests.get(Number(match[1])) : undefined;
  return pull ? Response.json(pull) : new Response("{}", { status: 404 });
};

let clock = Date.now();
/**
 * The host's own sweeps, from agent events and timers, run on the real clock, as on a host. Only the
 * explicit sweeps of the checks (`sweepAt`) run on the fake clock, so the timers cannot see a fake time.
 */
const hostNow = () => Date.now();
let pinnedAgents = new Set<string>();
const githubStates = () =>
  new GitHubPullRequestStates({
    connectionToken: () => Effect.succeed("ghu_fixture"),
    fetch: githubFetch,
    ghPath: null,
    now: () => hostNow() + githubOffset,
  });
/** The host's settle service, as `application-services.ts` builds it, on a store read from the file. */
/** The checks run with a short idle time; the last checks use the days of the setting. */
const SETTLE_IDLE_MS = 30 * 60_000;
let settleIdleOverride: number | undefined = SETTLE_IDLE_MS;
let settlePreference: ThreadAutoArchiveSetting = DEFAULT_THREAD_AUTO_ARCHIVE;

const autoSettle = (task: AgentThreadRecord, reason: "idle" | "merged") => ({
  agentId: task.agentId,
  threadId: task.taskId,
  storageThreadId: task.threadId,
  activityAt: Date.parse(task.updatedAt) || 0,
  reason,
});

const { VerifiedWork } = await import("../src/main/verified-work");
const matrixCases: string[] = [];
for (const event of ["closed", "merged", "idle"] as const) {
  for (const verification of ["pending", "failed", "verified", undefined] as const) {
    const name = `${event}/${verification ?? "ordinary"}`;
    const result = decideThreadSettlement({
      now: 100,
      facts: {
        agentId: "owner",
        threadId: "parent",
        status: "completed",
        activityAt: 50,
        completedAt: 50,
        userAt: 10,
        verification,
      },
      read: { readAt: 50, unread: false },
      state: undefined,
      idleMs: event === "idle" ? 1 : null,
      ...(event === "closed" ? { ownedClosedAt: 45 } : event === "merged" ? { merge: { mergedAt: 45 } } : {}),
    });
    assert.equal(result.kind, verification === "pending" || verification === "failed" ? "none" : "change", name);
    matrixCases.push(name);
  }
}
const verifiedFile = join(userData, "verified.json");
const build = "a".repeat(9);
let verification = new VerifiedWork(verifiedFile, "fixture", build);
async function createSettlement() {
  const settlementStore = new ThreadSettlementStore(settlementPath);
  await runCauseEffect(settlementStore.load());
  const github = githubStates();
  const service = new ThreadSettlementService({
    store: settlementStore,
    facts: (agentIds) => agents.threadSettlementFacts(agentIds).map((fact) => verification.settlementFact(fact)),
    readMarks: (threadId) => agents.threadReadMarks(threadId),
    keyForReader: (readerId) => {
      if (readerId === team.getOwnerMemberId() || readerId.startsWith("local-user:")) return OWNER_SETTLEMENT_KEY;
      return team.listMembers().some((entry) => entry.id === readerId) ? readerId : null;
    },
    legacyPinned: (key, agentId) => key === OWNER_SETTLEMENT_KEY && pinnedAgents.has(agentId),
    pullRequests: (threadId, activityAt) => agents.threadSettlementPullRequests(threadId, activityAt),
    pullRequestDetails: github.details,
    beginPullRequestSweep: () => github.beginSweep(),
    archived: (agentIds) => agents.archivedThreads(agentIds),
    restoreArchived: (agentId, threadId) => agents.restoreArchivedThread(agentId, threadId),
    personKeys: () => team.listMembers().map((entry) => settlementKey(entry.id)),
    ownerKey: OWNER_SETTLEMENT_KEY,
    preference: () => settlePreference,
    idleMs: settleIdleOverride,
    now: hostNow,
  });
  // As `application-services.ts` connects it: the host settles side threads instead of archiving them.
  agents.useThreadSettlement({
    settled: (agentId, taskId) => service.settledByAnyone(agentId, taskId),
    pending: (task) => service.autoSettlePending(autoSettle(task, "idle")),
    settle: (entries) =>
      service.settleThreads(entries.map(({ task, reason }) => autoSettle(task, reason))).pipe(
        Effect.map((settled) => {
          const ids = new Set<string>();
          for (const { task } of entries)
            if (settled.has(JSON.stringify([task.agentId, task.taskId]))) ids.add(task.taskId);
          return ids;
        }),
        Effect.orDie,
      ),
  });
  return service;
}
const settlementKey = (memberId: string) => (memberId === team.getOwnerMemberId() ? OWNER_SETTLEMENT_KEY : memberId);
// The Team API subscribes once; a restart builds a new service, which sends its changes to the same listeners.
const relays = new Set<(memberId: string) => void>();
const relay = (key: string) => {
  const memberId = key === OWNER_SETTLEMENT_KEY ? team.getOwnerMemberId() : key;
  if (memberId) for (const listener of relays) listener(memberId);
};
let settlement = await createSettlement();
settlement.subscribe(relay);
// As `application-services.ts` does: each agent event asks for a sweep of that agent.
agents.on("event", (event) => {
  const agentId = "agentId" in event && typeof event.agentId === "string" ? event.agentId : undefined;
  settlement.notify(agentId);
});
/** As `host-service.ts` adapts it; it reads `settlement` late, so a restart swaps the service. */
const teamSettlement: TeamApiThreadSettlement = {
  snapshot: (memberId, hidden) => settlement.snapshot(settlementKey(memberId), hidden),
  update: (memberId, patches, hidden, seed) => settlement.update(settlementKey(memberId), patches, hidden, seed),
  subscribe: (listener) => {
    relays.add(listener);
    return () => relays.delete(listener);
  },
};
const server = new TeamApiServer({
  store: team,
  agents,
  mailbox,
  browser: teamBrowser,
  sidebarLayout,
  appVersion: HOST_VERSION,
  hiddenAgents: agents,
  agentAccess,
  agentTasks: agents,
  threadSettlement: teamSettlement,
});

interface Report {
  passed: boolean;
  checks: { [check: string]: object | boolean };
  error?: string;
}
const report: Report = { passed: false, checks: {} };
const capabilities = [
  ...teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10),
  THREAD_SETTLEMENT_CAPABILITY,
  THREAD_SETTLEMENT_ARCHIVED_CAPABILITY,
];
let port: number;
async function request(path: string, token: string | undefined, body?: TeamProtocolV2Json) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, capabilities),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? decodeTeamProtocolV2Json(JSON.parse(text)) : null };
}
async function call(path: string, expected: number, token?: string, body?: TeamProtocolV2Json) {
  const result = await request(path, token, body);
  assert.equal(result.status, expected, `${path} returned ${result.status}: ${JSON.stringify(result.body)}`);
  return result.body;
}
async function login(credentials: typeof owner) {
  const session = await call(TEAM_API_ROUTES.auth.login, 200, undefined, credentials);
  assert.ok(isDynamicRecord(session) && isString(session.sessionToken));
  return session.sessionToken;
}
async function waitFor<T>(name: string, read: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
    await Bun.sleep(30);
  }
}

/** One device of a member: an event socket that keeps each `thread-settlement-changed` event. */
async function openDevice(token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  const events: ThreadSettlementSnapshot[] = [];
  socket.addEventListener("message", (message) => {
    const value = JSON.parse(String(message.data));
    if (isDynamicRecord(value) && value.type === "thread-settlement-changed") {
      const snapshot = { threads: value.threads, updatedAt: value.updatedAt };
      assert.ok(isThreadSettlementSnapshot(snapshot), "The event holds a valid snapshot.");
      events.push(snapshot);
    }
  });
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  socket.send(
    JSON.stringify({
      type: "agent-event-scope",
      includeConversations: false,
      capabilities: [THREAD_SETTLEMENT_CAPABILITY],
    }),
  );
  await Bun.sleep(100);
  return { socket, events };
}

const failures: unknown[] = [];
try {
  await mkdir(userData, { recursive: true });
  await runCauseEffect(team.initialize());
  await runCauseEffect(team.configure("Thread Settlement E2E Host", owner.username, owner.password));
  assert.equal(await runCauseEffect(agentAccess.load()), true);
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(agents.initialize());
  port = await runCauseEffect(server.start());
  const ownerToken = await login(owner);
  const invite = await runCauseEffect(team.createInvite("member"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: invite.token, ...member });
  const memberToken = await login(member);

  const serves = await call(TEAM_API_ROUTES.compatibility, 200);
  assert.ok(JSON.stringify(serves).includes(THREAD_SETTLEMENT_CAPABILITY), "The host serves the capability.");

  const agent = await runCauseEffect(
    agents.createAgentProfile({
      name: "Worker",
      description: "Worker",
      avatarSeed: "worker",
      avatarHue: null,
      provider: "codex",
    }),
  );
  const list = async (): Promise<AgentTask[]> => {
    const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, ownerToken, { agentId: agent.id });
    assert.ok(isAgentTasksSnapshot(snapshot));
    return snapshot.tasks;
  };
  const idle = (taskId: string, state: AgentTask["state"] = "idle") =>
    waitFor(`thread ${threads.task(taskId)?.title ?? taskId} ${state}`, async () =>
      (await list()).find(({ id }) => id === taskId)?.state === state ? true : undefined,
    );
  const seedThread = (title: string) =>
    threads.create({ agentId: agent.id, title, origin: "agent", titleSource: "agent" }).taskId;
  const send = async (taskId: string, text: string) => {
    await call(AGENT_TASKS_ROUTES.send, 202, ownerToken, { agentId: agent.id, taskId, text });
  };
  async function markRead(taskId: string, token = ownerToken) {
    const task = threads.task(taskId);
    assert.ok(task);
    const message = database.readConversation(agent.id, task.threadId).messages.at(-1);
    assert.ok(message);
    await call(AGENT_THREAD_READS_ROUTES.mark, 200, token, { agentId: agent.id, taskId, throughMessageId: message.id });
    // The read time is the host's time of the mark.
    return Date.now();
  }
  const read = async (token = ownerToken) => {
    const snapshot = await call(THREAD_SETTLEMENT_ROUTES.read, 200, token, {});
    assert.ok(isThreadSettlementSnapshot(snapshot));
    return snapshot;
  };
  const stateOf = (snapshot: ThreadSettlementSnapshot, threadId: string): ThreadSettlementState | undefined =>
    snapshot.threads.find((state) => state.agentId === agent.id && state.threadId === threadId);
  const sweepAt = async (at: number) => {
    clock = at;
    return runCauseEffect(settlement.sweepNow(undefined, at));
  };
  const update = (token: string, patch: Record<string, TeamProtocolV2Json>) =>
    call(THREAD_SETTLEMENT_ROUTES.update, 200, token, { patches: [{ agentId: agent.id, ...patch }] });

  // Two devices of the owner and one of the member listen for changes.
  const phone = await openDevice(ownerToken);
  const laptop = await openDevice(ownerToken);
  // The sweeps below run on the fake clock; an event sweep in between uses the same clock.
  const memberDevice = await openDevice(memberToken);

  // 1. Completed and read: settles 30 minutes after the read, for the reader only.
  const done = seedThread("done");
  await send(done, "RUN DONE");
  await idle(done);
  const unreadAt = Date.now();
  await sweepAt(unreadAt + 2 * SETTLE_IDLE_MS);
  assert.equal(stateOf(await read(), done), undefined, "A chat that nobody read stays.");
  const readAt = await markRead(done);
  await sweepAt(readAt + SETTLE_IDLE_MS - MINUTE);
  assert.equal(stateOf(await read(), done)?.settledAt, undefined, "29 minutes after the read it stays.");
  await sweepAt(readAt + SETTLE_IDLE_MS + MINUTE);
  const settledDone = stateOf(await read(), done);
  assert.equal(settledDone?.settledBy, "idle", "31 minutes after the read it settles.");
  assert.ok((settledDone?.settledAt ?? Infinity) <= clock, "The settle time is not in the future.");
  assert.equal(stateOf(await read(memberToken), done), undefined, "The member who did not read it keeps it.");
  await waitFor("both owner devices get the settle", async () =>
    [phone, laptop].every((device) => device.events.some((event) => stateOf(event, done)?.settledBy === "idle"))
      ? true
      : undefined,
  );
  assert.equal(
    memberDevice.events.some((event) => stateOf(event, done) !== undefined),
    false,
    "Another member gets no event of the owner's chats.",
  );
  report.checks.idleSettleAfterRead = { readPlus29: "stays", readPlus31: "idle", perMember: true, twoDevices: true };

  // 2. Restart: the state is read from the file, and a sweep with the same facts changes nothing.
  const before = await read();
  await runCauseEffect(settlement.close());
  settlement = await createSettlement();
  settlement.subscribe(relay);
  assert.deepEqual(await read(), before, "The states survive a restart.");
  const again = await sweepAt(clock + MINUTE);
  assert.equal(again.changed, 0, "A sweep after the restart does not flip any chat.");
  report.checks.restart = { kept: true, secondSweepChanges: again.changed };

  // 3. New work wakes the settled chat by itself: the agent events start a sweep, with no minute sweep.
  // Two messages that come at once wake it once, and the laptop, offline meanwhile, reads it on reconnect.
  laptop.socket.close();
  const phoneBefore = phone.events.length;
  await Promise.all([send(done, "RUN AGAIN"), send(done, "RUN AND-AGAIN")]);
  await waitFor("the event sweep wakes the chat", async () =>
    stateOf(await read(), done)?.settledAt === undefined ? true : undefined,
  );
  await waitFor("the wake reaches the phone", async () =>
    phone.events.slice(phoneBefore).some((event) => stateOf(event, done)?.settledAt === undefined) ? true : undefined,
  );
  await idle(done);
  const userMessages = database
    .readConversation(agent.id, threads.task(done)?.threadId ?? null)
    .messages.filter((message) => message.author === "user").length;
  assert.equal(userMessages, 3, "Both messages are in the chat.");
  const laptopAgain = await openDevice(ownerToken);
  assert.equal(stateOf(await read(), done)?.settledAt, undefined, "The reconnected laptop reads the woken chat.");
  report.checks.wakeOnNewWork = { byEvent: true, simultaneousMessages: 2, reconnectRead: true };

  // 4. Protected chats: running, failed, unread, pinned, snoozed.
  const running = seedThread("running");
  await send(running, "HOLD RUNNING");
  await idle(running, "running");
  // A turn that runs wakes a chat that the host settled, also when its time is not after the settle time: work
  // in the same millisecond as the settle is not hidden. A chat that the user settled stays settled. The facts
  // are the host's own.
  const runningFact = agents.threadSettlementFacts(new Set([agent.id])).find((fact) => fact.threadId === running);
  assert.equal(runningFact?.status, "busy", "A held turn is busy.");
  for (const settledBy of ["idle", "user"] as const) {
    const decision = decideThreadSettlement({
      now: Date.now(),
      facts: runningFact,
      state: { agentId: agent.id, threadId: running, settledAt: runningFact.activityAt, settledBy },
      read: null,
      idleMs: SETTLE_IDLE_MS,
    });
    if (settledBy === "user") assert.notEqual(decision.kind, "change", "A running turn does not wake a user settle.");
    else assert.equal(decision.kind === "change" && decision.reason, "wake", "A running turn wakes an idle settle.");
  }
  const failed = seedThread("failed");
  await send(failed, "FAIL NOW");
  await idle(failed);
  await markRead(failed);
  const pinned = seedThread("pinned");
  await send(pinned, "RUN PINNED");
  await idle(pinned);
  await markRead(pinned);
  await update(ownerToken, { threadId: pinned, pinned: true });
  const snoozed = seedThread("snoozed");
  await send(snoozed, "RUN SNOOZED");
  await idle(snoozed);
  const snoozeReadAt = await markRead(snoozed);
  const snoozeUntil = snoozeReadAt + 2 * SETTLE_IDLE_MS;
  await update(ownerToken, { threadId: snoozed, snoozed: { at: Date.now(), until: snoozeUntil } });
  await markRead(done);
  await sweepAt(snoozeUntil - MINUTE);
  const protectedSnapshot = await read();
  assert.equal(stateOf(protectedSnapshot, running), undefined, "A running chat stays.");
  assert.equal(stateOf(protectedSnapshot, failed), undefined, "A failed chat stays.");
  assert.equal(stateOf(protectedSnapshot, pinned)?.settledAt, undefined, "A pinned chat stays.");
  assert.ok(stateOf(protectedSnapshot, snoozed)?.snoozed, "A snoozed chat stays snoozed.");
  assert.equal(
    stateOf(protectedSnapshot, done)?.settledBy,
    "idle",
    "The woken chat settles again after its idle time.",
  );
  // The snooze ends at its time; the idle time starts again there.
  await sweepAt(snoozeUntil + MINUTE);
  const woke = stateOf(await read(), snoozed);
  assert.equal(woke?.snoozed, undefined, "The snooze ended.");
  assert.equal(woke?.wokeAt, snoozeUntil, "The wake is at the end of the snooze.");
  await sweepAt(snoozeUntil + SETTLE_IDLE_MS + MINUTE);
  assert.equal(stateOf(await read(), snoozed)?.settledBy, "idle", "30 minutes after the snooze it settles.");
  await writeFile(join(root, "release-RUNNING"), "");
  await idle(running);
  report.checks.protected = {
    running: "stays",
    failed: "stays",
    pinned: "stays",
    snoozed: "settles 30 min after its end",
  };

  // 5. A stale settle from a device that did not see new work keeps the chat open; a fresh one settles it.
  const stale = seedThread("stale");
  await send(stale, "RUN STALE");
  await idle(stale);
  const seenAt = Date.now() - 10 * MINUTE;
  await update(ownerToken, { threadId: stale, settledAt: seenAt });
  assert.equal(stateOf(await read(), stale)?.settledAt, undefined, "A settle that did not see the work is refused.");
  await update(ownerToken, { threadId: stale, settledAt: Date.now() });
  assert.equal(stateOf(await read(), stale)?.settledBy, "user", "A settle that saw the work holds.");
  report.checks.staleSettle = { refused: true, freshHolds: true };

  // 6. Simultaneous changes from two devices both land.
  const both = seedThread("both");
  await send(both, "RUN BOTH");
  await idle(both);
  await Promise.all([
    update(ownerToken, { threadId: both, pinned: true }),
    update(ownerToken, { threadId: both, snoozed: { at: Date.now(), until: clock + 10 * MINUTE } }),
    update(ownerToken, { threadId: stale, settledAt: null, reopenedAt: Date.now() }),
  ]);
  const concurrent = await read();
  assert.equal(stateOf(concurrent, both)?.pinned, true);
  assert.ok(stateOf(concurrent, both)?.snoozed);
  assert.equal(stateOf(concurrent, stale)?.settledAt, undefined, "The reopen landed too.");
  report.checks.simultaneous = true;

  // 7. A reopened chat settles again only after a new turn completes.
  await markRead(stale);
  await sweepAt(clock + 3 * SETTLE_IDLE_MS);
  assert.equal(stateOf(await read(), stale)?.settledAt, undefined, "A reopened chat stays without new work.");
  await send(stale, "RUN AFTER-REOPEN");
  await idle(stale);
  const afterReopenRead = await markRead(stale);
  await sweepAt(Math.max(clock, afterReopenRead + SETTLE_IDLE_MS + MINUTE));
  assert.equal(stateOf(await read(), stale)?.settledBy, "idle", "After a new completion it settles again.");
  report.checks.reopen = { staysWithoutWork: true, settlesAfterNewCompletion: true };

  // The checks above leave the fake clock hours ahead. The pull request checks start from now.
  clock = Date.now();

  // 8. Pull requests: a merge after the latest message settles at once; an open one, a merge before the
  // latest message, or a mix of merged and open does not.
  const link = (number: number) => `https://github.com/acme/widgets/pull/${number}`;
  const mergedChat = seedThread("merged");
  await send(mergedChat, `RUN MERGED ${link(7)}`);
  await idle(mergedChat);
  pullRequests.set(7, { state: "closed", merged: true, merged_at: new Date(Date.now() + 1_000).toISOString() });
  const openChat = seedThread("open");
  await send(openChat, `RUN OPEN ${link(8)}`);
  await idle(openChat);
  pullRequests.set(8, { state: "open", merged: false, merged_at: null });
  const mixedChat = seedThread("mixed");
  await send(mixedChat, `RUN MIXED ${link(7)} ${link(8)}`);
  await idle(mixedChat);
  pullRequests.set(9, { state: "closed", merged: true, merged_at: new Date(Date.now() - 60 * MINUTE).toISOString() });
  const earlyChat = seedThread("merged before message");
  await send(earlyChat, `RUN EARLY ${link(9)}`);
  await idle(earlyChat);
  const unreadMerged = seedThread("merged unread");
  await send(unreadMerged, `RUN UNREAD-MERGED ${link(7)}`);
  await idle(unreadMerged);
  for (const chat of [mergedChat, openChat, mixedChat, earlyChat]) await markRead(chat);
  githubCalls = 0;
  await sweepAt(Date.now() + 5_000);
  const merges = await read();
  assert.equal(stateOf(merges, mergedChat)?.settledBy, "merged", "A merge after the latest message settles at once.");
  assert.equal(stateOf(merges, openChat), undefined, "An open pull request keeps the chat.");
  assert.equal(stateOf(merges, mixedChat), undefined, "A merged and an open pull request keep the chat.");
  assert.equal(stateOf(merges, earlyChat), undefined, "A merge before the latest message waits for the idle time.");
  assert.equal(stateOf(merges, unreadMerged), undefined, "An unread chat stays, also after a merge.");
  const callsFirst = githubCalls;
  githubCalls = 0;
  await sweepAt(clock + MINUTE);
  assert.equal(
    githubCalls,
    0,
    "A sweep a minute later reads no pull request again: merged stays known, open waits 10 minutes.",
  );
  report.checks.pullRequests = {
    merged: "settles at once",
    open: "stays",
    mixed: "stays",
    mergedBeforeMessage: "waits",
    unread: "stays",
    githubCallsFirstSweep: callsFirst,
    githubCallsNextMinute: githubCalls,
  };

  // The host sees the creation result even without a link in the final answer.
  const closedAt = new Date(Date.now() + 4_000).toISOString();
  for (const number of [41, 43])
    pullRequests.set(number, { state: "closed", merged: false, merged_at: null, closed_at: closedAt });
  pullRequests.set(42, { state: "closed", merged: true, merged_at: closedAt });
  const livePR = process.env.VERIFIED_LIVE_PR;
  const runningRevision = process.env.VERIFIED_LIVE_BUILD;
  const release = new VerifiedWork(join(userData, "auto.json"), "fixture", runningRevision ?? build);
  release.apply(new URLSearchParams({ action: "policy", workflow: "release", agent: agent.id, enabled: "yes" }));
  const closed = seedThread("bot closed");
  await send(closed, "RUN CREATE-41");
  await idle(closed);
  const { closedPullRequest } = await import("../src/backend/agent-tasks/thread-pull-requests");
  const success = { type: "commandExecution", status: "completed", exitCode: 0, aggregatedOutput: "" };
  for (const command of [
    "gh pr merge 42",
    "gh pr merge 42 -R acme/widgets --auto",
    "echo gh pr close 41 -R acme/widgets",
    "gh pr close 41 -R acme/widgets || true",
  ])
    assert.equal(closedPullRequest({ ...success, command }), null, command);
  const command = "gh pr close https://github.com/acme/widgets/pull/41";
  assert.equal(closedPullRequest({ ...success, command })?.state, "closed");
  assert.equal(closedPullRequest({ ...success, command, aggregatedOutput: "already closed" }), null);
  const heldChats: string[] = [];
  for (const tag of ["UNKNOWN", "OTHER", "FAILED", "FENCE", "EXAMPLE"]) {
    const id = seedThread(tag);
    await send(id, `RUN ${tag}`);
    await idle(id);
    heldChats.push(id);
    const fact = agents.threadSettlementFacts().find((f) => f.threadId === id);
    assert.ok(fact);
    const refs = agents.threadSettlementPullRequests(fact.storageThreadId, fact.activityAt);
    assert.equal(!!refs?.some((r) => r.openedAt), tag === "UNKNOWN" || tag === "FAILED", tag);
    assert.equal(!!refs?.some((r) => r.closure), tag === "OTHER", tag);
    const history = new Map<string, number>();
    new AgentThreadStore(database).pullRequestTexts(fact.storageThreadId, history);
    assert.equal(history.size, tag === "UNKNOWN" || tag === "FAILED" ? 1 : 0, tag);
    if (tag === "FENCE" || tag === "EXAMPLE") {
      release.releases(
        agents.threadSettlementFacts(),
        (key, at) => agents.threadSettlementPullRequests(key, at),
        "acme/widgets",
      );
      assert.equal(release.status(agent.id, id), undefined, "Example must not enroll");
    }
  }
  await runCauseEffect(settlement.close());
  settlement = await createSettlement();
  settlement.subscribe(relay);
  const auto = seedThread("Automatic release enrollment");
  await send(auto, `RUN CREATE-${livePR ?? 42}`);
  await idle(auto);
  const automatic = release
    .releases(
      agents.threadSettlementFacts(),
      (id, at) => agents.threadSettlementPullRequests(id, at),
      livePR ? "stevmolina/pokebots" : "acme/widgets",
    )
    .find((g) => g.task === auto);
  assert.ok(automatic, "Created PR must automatically enroll");
  assert.equal(release.status(agent.id, auto), "pending");
  if (livePR && runningRevision) {
    const reader = new GitHubPullRequestStates({ connectionToken: () => Effect.succeed(null), ghPath: null });
    reader.beginSweep();
    await release.syncRelease(automatic, (ref) => runCauseEffect(reader.details(ref)));
    const notifications: string[] = [];
    for (let i = 0; i < 3; i++)
      await release.tick(
        () => "completed",
        async (_a, t, _id, text) => {
          if (t === auto) notifications.push(text);
        },
      );
    assert.equal(
      notifications.filter((text) => text.includes(`Running build ${runningRevision}`)).length,
      1,
      "Installed build event must arrive once",
    );
  }
  const native = seedThread("native report");
  await send(native, "RUN NATIVE");
  await idle(native);
  const nested = seedThread("nested native creation");
  await send(nested, "RUN NESTED");
  await idle(nested);
  const parent = seedThread("detached parent");
  await send(parent, "STARTTASK TREE");
  await idle(parent);
  const child = await waitFor("the child report", async () =>
    (await list()).find((task) => task.title === "Started by agent" && task.outcome === "completed"),
  );
  const returning = seedThread("agent task parent");
  await send(returning, "STARTTASK RETURN");
  await waitFor("the worker and its return", async () => {
    const chats = agents.threadSettlementFacts();
    const worker = chats.find((chat) => chat.parentStorageId === returning && chat.status === "completed");
    return worker && chats.find((chat) => chat.threadId === returning && chat.status === "completed");
  });
  const mention = seedThread("only a mention");
  await send(mention, `RUN REVIEW ${link(41)}`);
  await idle(mention);
  const mixed = seedThread("another PR is open");
  await send(mixed, `RUN CREATE-41 ${link(8)}`);
  await idle(mixed);
  const newTurn = seedThread("later question");
  await send(newTurn, "RUN CREATE-41");
  await idle(newTurn);
  await send(newTurn, "RUN DIFFERENT");
  await idle(newTurn);
  const action = (task: string, op: string, event: string, run = "", extra: Record<string, string> = {}) =>
    verification.apply(
      new URLSearchParams({
        agent: agent.id,
        workflow: "release",
        task,
        action: op,
        event,
        run,
        build,
        target: "fixture",
        type: "deliver-proof",
        ...extra,
      }),
    );
  action(parent, "policy", "policy", "", { enabled: "yes" });
  const runs = new Map([parent, returning].map((id) => [id, action(id, "start", "start").run ?? ""]));
  // Simulate a delayed result store after a restart. Membership must survive independently.
  const fs = await import("node:fs/promises");
  const savedWork = await fs.readFile(verifiedFile, "utf8");
  await fs.rename(verifiedFile, `${verifiedFile}.delayed`);
  verification = new VerifiedWork(verifiedFile, "fixture", build);
  await sweepAt(Date.now() + 63_000);
  const missing = await read();
  assert.equal(stateOf(missing, parent)?.settledAt, undefined, "Missing run must hold the required parent");
  assert.equal(stateOf(missing, closed)?.settledBy, "merged", "Ordinary PRs still settle");
  await fs.writeFile(verifiedFile, savedWork);
  verification = new VerifiedWork(verifiedFile, "fixture", build);
  action(returning, "failed", "failure", runs.get(returning));
  verification = new VerifiedWork(verifiedFile, "fixture", build);
  action(returning, "failed", "failure", runs.get(returning));
  const wakes: string[] = [];
  await verification.tick(
    () => "needs-user",
    async () => {
      assert.fail("Wait cannot wake");
    },
  );
  await verification.tick(
    () => "completed",
    async (a, t) => {
      assert.equal(a, agent.id);
      wakes.push(t);
    },
  );
  assert.deepEqual(wakes, [returning]);
  const synthetic = seedThread("retry and cancellation");
  const retryRun = action(synthetic, "start", "retry-test").run;
  for (let n = 0; n < 3; n++) {
    action(synthetic, "failed", `failure-${n}`, retryRun);
    action(synthetic, "retry", `retry-${n}`, retryRun, { safe: "yes" });
  }
  action(synthetic, "failed", "last", retryRun);
  assert.throws(() => action(synthetic, "retry", "fourth", retryRun, { safe: "yes" }));
  action(synthetic, "cancel", "cancel", retryRun);
  assert.throws(() => action(synthetic, "return", "late", retryRun));
  await verification.tick(
    () => "completed",
    async () => {
      assert.fail("Canceled and duplicate events must not wake");
    },
  );
  await markRead(mention);
  await sweepAt(Date.now() + 64_000);
  const held = await read();
  for (const id of [parent, returning]) {
    assert.equal(stateOf(held, id)?.settledAt, undefined, "Child PR cannot settle an unverified parent");
    const run = runs.get(id);
    assert.throws(() => action(id, "verify", "missing", run));
    if (id === returning) action(id, "retry", "retry", run, { safe: "yes" });
    action(id, "installed", "installed", run);
    action(id, "flow-succeeded", "real-flow", run);
    assert.throws(() => action(id, "verify", "stale", run, { proof: "sample", result: "pass", build: "b".repeat(40) }));
    assert.throws(() => action(id, "verify", "wrong", run, { proof: "sample", result: "pass", target: "other" }));
    const proof = `held-${id}`;
    const check = () => action(id, "verify", "checked", run, { proof, result: "pass" });
    assert.throws(check);
    const evidence = {
      run,
      agent: agent.id,
      task: id,
      workflow: "release",
      target: "fixture",
      build,
      at: Date.now(),
      exitCode: 0,
      checks: [{ name: "parent-held", passed: stateOf(held, id)?.settledAt === undefined }],
    };
    const saveProof = (data: typeof evidence) =>
      writeFile(`${verifiedFile}.${proof}.json`, JSON.stringify(data), { mode: 0o600 });
    await saveProof({ ...evidence, exitCode: 1 });
    assert.throws(check);
    await saveProof({ ...evidence, at: 1 });
    assert.throws(check);
    await saveProof({ ...evidence, task: child.id });
    assert.throws(check);
    await saveProof(evidence);
    check();
  }
  await sweepAt(Date.now() + 65_000);
  const settled = await read();

  for (const id of [closed, native, nested, child.id, parent, returning])
    assert.equal(stateOf(settled, id)?.settledBy, "merged", threads.task(id)?.title);
  for (const id of [...heldChats, mention, mixed, newTurn])
    assert.equal(stateOf(settled, id)?.settledAt, undefined, threads.task(id)?.title);
  await update(ownerToken, { threadId: closed, settledAt: null, reopenedAt: Date.now() });
  await sweepAt(Date.now() + 66_000);
  assert.equal(stateOf(await read(), closed)?.settledAt, undefined, "Manual reopen wins over closure.");
  // Poll the same PR while it is open and again after GitHub reports an unmerged close.
  pullRequests.set(44, { state: "open", merged: false, merged_at: null });
  const lifecycle = seedThread("poll the same PR");
  const shelf = async (id: string) => {
    const task = (await list()).find((task) => task.id === id);
    assert.ok(task);
    const sections = chatListSections(
      [
        {
          key: id,
          phase: taskChatPhase(task, { waiting: false }),
          unread: true,
          changedAt: Date.parse(task.updatedAt),
          settled: chatSettledBy(stateOf(await read(), id)),
        },
      ],
      Date.now(),
    );
    return CHAT_LIST_SECTIONS.find((section) => sections[section].length);
  };
  await send(lifecycle, "HOLD CREATE-44");
  await idle(lifecycle, "running");
  const working = await shelf(lifecycle);
  assert.equal(working, "working");
  await writeFile(join(root, "release-CREATE-44"), "");
  await idle(lifecycle);
  await sweepAt(Date.now());
  assert.equal(stateOf(await read(), lifecycle)?.settledAt, undefined, "An open PR stays Done.");
  const doneShelf = await shelf(lifecycle);
  assert.equal(doneShelf, "done");
  const lifecycleTask = threads.task(lifecycle);
  assert.ok(lifecycleTask);
  await runCauseEffect(settlement.settleThreads([autoSettle(lifecycleTask, "idle")]));
  assert.equal(stateOf(await read(), lifecycle)?.settledAt, undefined, "The archive timer cannot bypass the open PR.");
  pullRequests.set(44, { state: "closed", merged: false, merged_at: null, closed_at: closedAt });
  githubOffset = 11 * MINUTE;
  settlePreference = { idleDays: 0, mergedPullRequests: false };
  await sweepAt(Date.now() + githubOffset);
  assert.equal(stateOf(await read(), lifecycle)?.settledAt, undefined, "The PR switch also covers owned PRs.");
  settlePreference = DEFAULT_THREAD_AUTO_ARCHIVE;
  await sweepAt(Date.now() + githubOffset);
  assert.equal(stateOf(await read(), lifecycle)?.settledBy, "merged", "The next GitHub check settles it unread.");
  assert.equal(
    stateOf(await read(memberToken), lifecycle)?.settledAt,
    undefined,
    "Another member keeps their unread chat.",
  );
  const settledShelf = await shelf(lifecycle);
  assert.equal(settledShelf, "settled");
  assert.equal(await shelf(parent), "settled");
  assert.equal(await shelf(mixed), "done");
  for (const id of heldChats) assert.equal(await shelf(id), "done", threads.task(id)?.title);
  githubOffset = 0;
  report.checks.botPullRequests = {
    openThenClosed: [working, doneShelf, settledShelf],
    nestedNative: "settled",
    unreadAfterReload: ["unknown closer", "unrelated chat", "failed close", "fenced example"],
    archiveTimer: "protected",
    disabled: "stays",
    unmerged: "settled",
    nativeMerge: "settled",
    automaticEnrollment: true,
    liveBuildChecked: livePR && runningRevision ? runningRevision : null,
    matrixCases,
    missingRunHeld: true,
    ordinarySettled: true,
    verifiedParents: verification.report(),
    childAndParent: "settled",
    returningWorker: "settled",
    mention: "stays",
    mixed: "stays",
    newTurn: "stays",
    manualReopen: "stays",
  };

  // 9. The main chat: completes, is read through the agent's conversation, and settles. A pin of the agent keeps it.
  await call(TEAM_API_ROUTES.agent.messages(agent.id), 202, ownerToken, { text: "RUN MAIN" });
  const mainReply = await waitFor("the main reply", async () =>
    agent.threadId || store.get(agent.id)?.threadId
      ? database
          .readConversation(agent.id, store.get(agent.id)?.threadId ?? null)
          .messages.findLast((message) => message.author === "assistant" && message.status === "completed")
      : undefined,
  );
  await waitFor("the main turn ends", async () =>
    agents.threadSettlementFacts(new Set([agent.id])).find((fact) => fact.threadId === "main")?.status === "completed"
      ? true
      : undefined,
  );
  pinnedAgents = new Set([agent.id]);
  await call(TEAM_API_ROUTES.agent.conversationRead(agent.id), 200, ownerToken, { throughMessageId: mainReply.id });
  const mainReadAt = Date.now();
  await sweepAt(mainReadAt + SETTLE_IDLE_MS + MINUTE);
  assert.equal(stateOf(await read(), "main")?.settledAt, undefined, "A pinned agent keeps its main chat.");
  pinnedAgents = new Set();
  await sweepAt(clock + MINUTE);
  assert.equal(stateOf(await read(), "main")?.settledBy, "idle", "The main chat settles like a side thread.");
  report.checks.mainChat = { pinnedStays: true, settles: true };

  // 10. A seed keeps the states the member has, and saves a device's earlier states when there are none.
  const memberSeed = await call(THREAD_SETTLEMENT_ROUTES.seed, 200, memberToken, {
    patches: [{ agentId: agent.id, threadId: done, pinned: true }],
  });
  assert.ok(isThreadSettlementSnapshot(memberSeed));
  assert.equal(stateOf(memberSeed, done)?.pinned, true, "A member with no states takes the seed.");
  const ownerSeed = await call(THREAD_SETTLEMENT_ROUTES.seed, 200, ownerToken, {
    patches: [{ agentId: agent.id, threadId: openChat, pinned: true }],
  });
  assert.ok(isThreadSettlementSnapshot(ownerSeed));
  assert.equal(
    stateOf(ownerSeed, openChat)?.pinned,
    undefined,
    "A member with states keeps them: the seed is not applied.",
  );
  assert.equal(
    (await request(THREAD_SETTLEMENT_ROUTES.update, ownerToken, { patches: [{ agentId: agent.id }] })).status,
    400,
    "A malformed change is refused.",
  );
  report.checks.seed = { emptyTakesSeed: true, existingKeeps: true, malformed: 400 };

  // 11. A client without the capability is refused.
  const older = await fetch(`http://127.0.0.1:${port}${THREAD_SETTLEMENT_ROUTES.read}`, {
    method: "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(
        TEAM_PROTOCOL_V10,
        teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10).filter((name) => name !== THREAD_SETTLEMENT_CAPABILITY),
      ),
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(older.status, 400, "A client without thread-settlement-v1 gets no states.");
  report.checks.olderClient = { status: older.status };

  // 12. Regressions from review.
  // A stale settle, sent by a device that saw only the work before a newer reopen, keeps the chat open.
  const reopenRace = seedThread("reopen race");
  await send(reopenRace, "RUN REOPEN-RACE");
  await idle(reopenRace);
  const seenBeforeReopen = Date.now();
  await Bun.sleep(5);
  await update(ownerToken, { threadId: reopenRace, settledAt: null, reopenedAt: Date.now() });
  await update(ownerToken, { threadId: reopenRace, settledAt: seenBeforeReopen, reopenedAt: null, snoozed: null });
  const afterStale = stateOf(await read(), reopenRace);
  assert.equal(afterStale?.settledAt, undefined, "A stale settle does not overwrite a newer reopen.");
  assert.ok(afterStale?.reopenedAt, "The reopen stays.");
  await update(ownerToken, { threadId: reopenRace, settledAt: Date.now(), reopenedAt: null, snoozed: null });
  assert.equal(stateOf(await read(), reopenRace)?.settledBy, "user", "A settle that saw the reopen holds.");

  // New work that comes while a sweep waits for GitHub keeps the chat open: the write reads the facts
  // again, and the new reply is not read yet.
  const lookupRace = seedThread("lookup race");
  await send(lookupRace, `RUN LOOKUP-RACE ${link(11)}`);
  await idle(lookupRace);
  pullRequests.set(11, { state: "closed", merged: true, merged_at: new Date(Date.now() + 1_000).toISOString() });
  await markRead(lookupRace);
  const sentDuring = { done: false };
  duringGithubCall = async () => {
    await send(lookupRace, "RUN DURING-LOOKUP");
    await waitFor("the reply during the lookup", async () =>
      agents.threadSettlementFacts(new Set([agent.id])).find((fact) => fact.threadId === lookupRace)?.userAt &&
      (await list()).find(({ id }) => id === lookupRace)?.state === "idle"
        ? true
        : undefined,
    );
    sentDuring.done = true;
  };
  await sweepAt(Date.now() + 5_000);
  assert.ok(sentDuring.done, "New work came while the sweep waited for GitHub.");
  assert.equal(stateOf(await read(), lookupRace)?.settledAt, undefined, "Work during the lookup keeps the chat open.");

  // A person's message after the last reply of the main chat is not answered, so the main chat is not done.
  const mainThreadId = store.get(agent.id)?.threadId ?? null;
  const mainConversation = database.readConversation(agent.id, mainThreadId);
  const lastMain = mainConversation.messages.at(-1);
  assert.ok(lastMain);
  mainConversation.messages.push({
    id: "unanswered-user-message",
    author: "user",
    text: "One more question.",
    createdAt: new Date(Date.parse(lastMain.createdAt) + 1).toISOString(),
    status: "completed",
  });
  database.persistConversation(mainConversation, "conversation.snapshot-updated");
  await update(ownerToken, { threadId: "main", settledAt: null, reopenedAt: null });
  const mainFact = agents.threadSettlementFacts(new Set([agent.id])).find((fact) => fact.threadId === "main");
  assert.notEqual(mainFact?.status, "completed", "An unanswered message is not a finished main chat.");
  await call(TEAM_API_ROUTES.agent.conversationRead(agent.id), 200, ownerToken, {
    throughMessageId: "unanswered-user-message",
  });
  await sweepAt(Date.now() + 2 * SETTLE_IDLE_MS);
  assert.equal(stateOf(await read(), "main")?.settledAt, undefined, "The main chat with an unanswered message stays.");
  report.checks.regressions = {
    staleSettleAfterReopen: "refused",
    workDuringPullRequestLookup: "stays open",
    runningTurnWakesAtTheSameTime: true,
    unansweredMainMessage: mainFact?.status ?? "missing",
  };

  // 13. Chats that ended. Real data from 2026-12-20: interrupted workers, and main chats with a quiet
  // routine answer after the read, stayed open for days.
  const factOf = (threadId: string) =>
    agents.threadSettlementFacts(new Set([agent.id])).find((fact) => fact.threadId === threadId);
  const interrupt = async (taskId: string, tag: string, extra = "") => {
    await send(taskId, `HOLD ${tag}${extra}`);
    await waitFor(`thread ${tag} turn started`, async () =>
      (await list()).find(({ id }) => id === taskId)?.activeTurnId ? true : undefined,
    );
    await call(AGENT_TASKS_ROUTES.stop, 200, ownerToken, { agentId: agent.id, taskId });
    await waitFor(`thread ${tag} interrupted`, async () =>
      factOf(taskId)?.status === "interrupted" ? true : undefined,
    );
  };
  /** Adds a message of the agent's own kind to a thread, as the host writes it. */
  const persistMessage = (threadId: string | null, message: Record<string, string>) => {
    const conversation = database.readConversation(agent.id, threadId);
    const last = conversation.messages.at(-1);
    conversation.messages.push({
      id: message.id ?? `message-${conversation.messages.length}`,
      author: message.author === "agent" ? "agent" : "assistant",
      text: message.text ?? "",
      itemType: message.itemType,
      createdAt: new Date(Math.max(Date.now(), last ? Date.parse(last.createdAt) + 1 : 0)).toISOString(),
      status: "completed",
    });
    database.persistConversation(conversation, "conversation.snapshot-updated");
  };

  // An interrupted worker whose parent started a new worker that names it settles at once, read or not.
  const cut = seedThread("cut by a restart");
  await interrupt(cut, "CUT");
  const cutThreadId = threads.task(cut)?.threadId ?? null;
  assert.ok(cutThreadId);
  await sweepAt(Date.now() + MINUTE);
  assert.equal(stateOf(await read(), cut), undefined, "An interrupted chat that nobody took over stays.");
  const resumed = seedThread("resumed");
  persistMessage(threads.task(resumed)?.threadId ?? null, {
    author: "agent",
    itemType: "agent-exchange",
    text: `Continue the work of the interrupted thread ${cutThreadId}.`,
  });
  assert.ok(factOf(cut)?.replacedAt, "The host sees the newer worker that names the chat.");
  await sweepAt(Date.now() + MINUTE);
  assert.equal(stateOf(await read(), cut)?.settledBy, "idle", "The interrupted chat that a worker took over settles.");
  await sweepAt(clock + MINUTE);
  assert.equal(stateOf(await read(), cut)?.settledBy, "idle", "Its interrupted status does not wake it again.");

  // A read interrupted chat settles after 24 hours with no new work. An open linked pull request keeps it.
  const stopped = seedThread("stopped and read");
  await interrupt(stopped, "STOPPED");
  const stoppedReadAt = await markRead(stopped);
  pullRequests.set(21, { state: "open", merged: false, merged_at: null });
  const stoppedOpen = seedThread("stopped with an open pull request");
  await interrupt(stoppedOpen, "STOPPED-OPEN", ` ${link(21)}`);
  await markRead(stoppedOpen);
  await sweepAt(stoppedReadAt + THREAD_SETTLE_ENDED_MS - MINUTE);
  assert.equal(stateOf(await read(), stopped), undefined, "23 hours and 59 minutes after the read it stays.");
  await sweepAt(Math.max(Date.now(), stoppedReadAt) + THREAD_SETTLE_ENDED_MS + MINUTE);
  const ended = await read();
  assert.equal(stateOf(ended, stopped)?.settledBy, "idle", "24 hours after the read the interrupted chat settles.");
  assert.equal(stateOf(ended, stoppedOpen), undefined, "An open linked pull request keeps the interrupted chat.");

  // Quiet output after the read: the main chat settles, and the next quiet answer does not wake it.
  const mainReplies = () =>
    database
      .readConversation(agent.id, mainThreadId)
      .messages.filter((message) => message.author === "assistant" && message.status === "completed");
  const repliesBefore = mainReplies().length;
  await call(TEAM_API_ROUTES.agent.messages(agent.id), 202, ownerToken, { text: "RUN MAIN-QUIET" });
  const quietReply = await waitFor("the main reply before the quiet answer", async () => {
    const replies = mainReplies();
    return replies.length > repliesBefore ? replies.at(-1) : undefined;
  });
  await waitFor("the main turn ends again", async () => (factOf("main")?.status === "completed" ? true : undefined));
  await call(TEAM_API_ROUTES.agent.conversationRead(agent.id), 200, ownerToken, { throughMessageId: quietReply.id });
  const quietReadAt = Date.now();
  await Bun.sleep(5);
  persistMessage(mainThreadId, { itemType: "routine_quiet_answer", text: "Nothing new." });
  const quietFact = factOf("main");
  assert.equal(quietFact?.status, "completed", "The quiet answer completed.");
  assert.ok((quietFact?.activityAt ?? Infinity) <= quietReadAt, "The quiet answer is not new activity.");
  await sweepAt(quietReadAt + SETTLE_IDLE_MS + MINUTE);
  const quietSettle = stateOf(await read(), "main");
  assert.equal(quietSettle?.settledBy, "idle", "A quiet answer after the read does not keep the main chat open.");
  await Bun.sleep(5);
  persistMessage(mainThreadId, { itemType: "routine_quiet_answer", text: "Still nothing new." });
  await sweepAt(clock + MINUTE);
  assert.equal(
    stateOf(await read(), "main")?.settledAt,
    quietSettle?.settledAt,
    "A later quiet answer does not wake it.",
  );
  report.checks.endedChats = {
    interruptedNotTakenOver: "stays",
    interruptedTakenOver: "settles at once",
    interruptedStaysSettled: true,
    interruptedReadPlus23h59: "stays",
    interruptedReadPlus24h: "idle",
    interruptedWithOpenPullRequest: "stays",
    mainQuietAnswerAfterRead: "idle",
    mainLaterQuietAnswer: "stays settled",
  };

  // 14. Archived and settled are one state (`thread-settlement-archived-v1`).
  assert.ok(
    JSON.stringify(await call(TEAM_API_ROUTES.compatibility, 200)).includes(THREAD_SETTLEMENT_ARCHIVED_CAPABILITY),
    "The host serves the archived-is-settled capability.",
  );
  const closedTask = (taskId: string) => threads.task(taskId)?.closedAt ?? null;
  // An older client still archives. The host reads the archived thread as settled, for each person, and
  // each device of the owner gets the change.
  const oldArchive = seedThread("archived by an older client");
  const phoneEventsBefore = phone.events.length;
  await call(AGENT_TASKS_ROUTES.close, 200, ownerToken, { agentId: agent.id, taskId: oldArchive });
  assert.ok(closedTask(oldArchive), "The archive of an older client still archives.");
  const archivedState = stateOf(await read(), oldArchive);
  assert.equal(archivedState?.settledBy, "user", "The archived thread reads as settled.");
  assert.equal(archivedState?.settledAt, Date.parse(closedTask(oldArchive) ?? ""), "It settled at the archive.");
  assert.ok(stateOf(await read(memberToken), oldArchive)?.settledAt, "It reads as settled for the member too.");
  await waitFor("the phone gets the archived thread as settled", async () =>
    phone.events.slice(phoneEventsBefore).some((event) => stateOf(event, oldArchive)?.settledAt !== undefined)
      ? true
      : undefined,
  );
  // An unsettle restores the archived thread.
  await update(ownerToken, { threadId: oldArchive, settledAt: null, reopenedAt: Date.now() });
  assert.equal(closedTask(oldArchive), null, "An unsettle restores the archived thread.");
  assert.equal(stateOf(await read(), oldArchive)?.settledAt, undefined, "The restored thread is not settled.");
  // A message to an archived thread restores it and wakes it: no "archived" error.
  await call(AGENT_TASKS_ROUTES.close, 200, ownerToken, { agentId: agent.id, taskId: oldArchive });
  assert.ok(stateOf(await read(), oldArchive)?.settledAt, "Archived again, it reads as settled again.");
  await send(oldArchive, "RUN ARCHIVED-SEND");
  assert.equal(closedTask(oldArchive), null, "A message restores the archived thread.");
  await idle(oldArchive);
  assert.equal(stateOf(await read(), oldArchive)?.settledAt, undefined, "The new work wakes it.");

  // The automatic archive settles instead: nothing is archived, and the owner gets the thread as settled.
  const autoIdle = seedThread("idle for the automatic archive");
  const closedBefore = (await list()).filter((task) => task.state === "closed").length;
  const autoResult = await runCauseEffect(
    agents.autoArchiveThreads({
      idleBefore: new Date(Date.now() + MINUTE).toISOString(),
      pullRequestIdleBefore: new Date(0).toISOString(),
      pullRequests: null,
    }),
  );
  assert.ok(autoResult.idle >= 1, "The automatic archive settled the idle threads.");
  assert.equal(closedTask(autoIdle), null, "The automatic archive does not archive.");
  assert.equal(
    (await list()).filter((task) => task.state === "closed").length,
    closedBefore,
    "No thread was archived.",
  );
  assert.equal(stateOf(await read(), autoIdle)?.settledBy, "idle", "The idle thread settled for the owner.");
  const autoAgain = await runCauseEffect(
    agents.autoArchiveThreads({
      idleBefore: new Date(Date.now() + MINUTE).toISOString(),
      pullRequestIdleBefore: new Date(0).toISOString(),
      pullRequests: null,
    }),
  );
  assert.equal(autoAgain.idle, 0, "A settled thread does not settle again.");

  // Settled threads do not count toward the open thread limit: a full list of settled threads takes a new
  // thread, and nothing is archived to make room.
  const openNow = (await list()).filter((task) => task.state !== "closed").length;
  for (let index = openNow; index < INPUT_LIMITS.agentTasks; index += 1) seedThread(`filler ${index}`);
  await runCauseEffect(
    agents.autoArchiveThreads({
      idleBefore: new Date(Date.now() + MINUTE).toISOString(),
      pullRequestIdleBefore: new Date(0).toISOString(),
      pullRequests: null,
    }),
  );
  const full = await list();
  assert.ok(full.filter((task) => task.state !== "closed").length >= INPUT_LIMITS.agentTasks, "The list is full.");
  const started = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, { agentId: agent.id, text: "RUN PAST-LIMIT" });
  assert.ok(isDynamicRecord(started) && isString(started.id), "A full list of settled threads takes a new thread.");
  const startedId = started.id;
  assert.ok(threads.openTaskIds(agent.id).length > INPUT_LIMITS.agentTasks, "Open threads pass the list limit.");
  assert.ok(
    (await list()).some((task) => task.id === startedId),
    "The new thread shows in the task list before the settled ones.",
  );
  assert.equal(
    (await list()).filter((task) => task.state === "closed").length,
    closedBefore,
    "Nothing was archived to make room.",
  );
  report.checks.archivedIsSettled = {
    olderClientArchiveReadsSettled: true,
    memberReadsSettled: true,
    unsettleRestores: true,
    messageRestoresAndWakes: true,
    autoArchiveSettles: true,
    settledNotCountedTowardLimit: true,
    openThreads: full.filter((task) => task.state !== "closed").length,
  };

  // 15. The idle time is the setting of the server: a read Done chat stays for days, and a merge settles it.
  await runCauseEffect(settlement.close());
  settleIdleOverride = undefined;
  settlement = await createSettlement();
  settlement.subscribe(relay);
  clock = Date.now();
  const day = 24 * 60 * MINUTE;
  const byDays = seedThread("done for days");
  await send(byDays, "RUN BY-DAYS");
  await idle(byDays);
  const byDaysReadAt = await markRead(byDays);
  pullRequests.set(31, { state: "closed", merged: true, merged_at: new Date(Date.now() + MINUTE).toISOString() });
  const byMerge = seedThread("done until the merge");
  await send(byMerge, `RUN BY-MERGE ${link(31)}`);
  await idle(byMerge);
  await markRead(byMerge);
  settlePreference = { idleDays: 0, mergedPullRequests: false };
  await sweepAt(byDaysReadAt + 30 * day);
  const off = await read();
  assert.equal(stateOf(off, byDays)?.settledAt, undefined, "With the setting off, no time settles a Done chat.");
  assert.equal(stateOf(off, byMerge)?.settledAt, undefined, "With the merge switch off, a merge settles no chat.");
  settlePreference = DEFAULT_THREAD_AUTO_ARCHIVE;
  await sweepAt(byDaysReadAt + day - MINUTE);
  const almost = await read();
  assert.equal(stateOf(almost, byDays)?.settledAt, undefined, "A Done chat stays until the day is over.");
  assert.equal(stateOf(almost, byMerge)?.settledBy, "merged", "The merge settles the chat before the day is over.");
  // The sweep of old threads counts from the read too: an old result that a person read now stays.
  const oldThreads = {
    idleBefore: new Date(Date.now() + MINUTE).toISOString(),
    pullRequestIdleBefore: new Date(0).toISOString(),
    pullRequests: null,
  };
  await runCauseEffect(agents.autoArchiveThreads(oldThreads));
  assert.equal(stateOf(await read(), byDays)?.settledAt, undefined, "An old result that was just read stays.");
  await sweepAt(byDaysReadAt + day + MINUTE);
  assert.equal(stateOf(await read(), byDays)?.settledBy, "idle", "After 1 day the Done chat settles.");
  report.checks.serverSetting = {
    off: "stays after 30 days",
    mergeSwitchOff: "stays",
    defaultJustBefore1Day: "stays",
    oldResultReadNow: "stays",
    defaultAfter1Day: "idle",
    merged: "settles at the merge",
  };

  // 16. A chat that waits is not done, and a chat that the user settled stays settled.
  clock = Date.now();
  const inBackground = (taskId: string) =>
    (agents.getRuntimeSnapshot().backgroundWork ?? []).some(
      (entry) => entry.agentId === agent.id && entry.taskId === taskId,
    );
  const snapshotsWith = new Map<string, boolean>();
  const watched = new Set<string>();
  agents.on("event", (event) => {
    if (event.type !== "runtime-snapshot") return;
    for (const id of watched)
      snapshotsWith.set(
        id,
        (event.snapshot.backgroundWork ?? []).some(({ taskId }) => taskId === id),
      );
  });
  const routine = agents.createRoutine({
    agentId: agent.id,
    name: "Build check",
    instruction: "Check the build and report.",
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  const waitChat = seedThread("waits for a build");
  watched.add(waitChat);
  await send(waitChat, `WAITFOR ${routine.id}`);
  await waitFor("the open wait", async () => (agents.listWaits(agent.id).waits.length === 1 ? true : undefined));
  await idle(waitChat);
  assert.ok(inBackground(waitChat), "A chat with an open wait is background work, not done.");
  assert.equal(snapshotsWith.get(waitChat), true, "The clients got the wait in an event.");
  await markRead(waitChat);
  await sweepAt(clock + 3 * day);
  assert.equal(stateOf(await read(), waitChat)?.settledAt, undefined, "The host does not settle a chat that waits.");
  clock = Date.now();
  await update(ownerToken, { threadId: waitChat, settledAt: Date.now() });
  await sweepAt(clock + MINUTE);
  assert.equal(stateOf(await read(), waitChat)?.settledBy, "user", "The user can settle a chat that waits.");
  // The run of the routine wakes the wait. It runs in the chat that waits, not in the main chat.
  const inThread = (taskId: string) =>
    database.readConversation(agent.id, threads.task(taskId)?.threadId ?? null).messages.length;
  const mainThread = store.get(agent.id)?.threadId ?? null;
  // The main chat shows a note that the routine ran. The task of the run and its answer do not go there.
  const mainTurns = () =>
    database.readConversation(agent.id, mainThread).messages.filter(({ author }) => author !== "system").length;
  const mainBefore = mainTurns();
  const waitBefore = inThread(waitChat);
  await runCauseEffect(agents.testRoutine({ agentId: agent.id, routineId: routine.id }));
  await waitFor("the run in the chat that waits", async () =>
    inThread(waitChat) >= waitBefore + 2 ? true : undefined,
  );
  await idle(waitChat);
  assert.equal(mainTurns(), mainBefore, "The run and its answer do not go to the main chat.");
  await sweepAt(Date.now() + MINUTE);
  assert.equal(stateOf(await read(), waitChat)?.settledBy, "user", "A routine run does not wake a user settle.");
  const openWait = agents.listWaits(agent.id).waits[0];
  assert.ok(openWait);
  agents.cancelWait(agent.id, openWait.id);
  assert.equal(inBackground(waitChat), false, "A closed wait ends the background work.");
  assert.equal(snapshotsWith.get(waitChat), false, "The clients got the end of the wait in an event.");

  const planChat = seedThread("open plan");
  watched.add(planChat);
  await send(planChat, "PLAN INSTALL");
  await waitFor("the open plan reaches the clients", async () => (snapshotsWith.get(planChat) ? true : undefined));
  await idle(planChat);
  assert.ok(inBackground(planChat), "A chat with open steps in its plan is background work, not done.");
  await update(ownerToken, { threadId: planChat, settledAt: Date.now() });
  await sweepAt(Date.now() + MINUTE);
  assert.equal(stateOf(await read(), planChat)?.settledBy, "user", "An open plan does not wake a user settle.");
  // A message of a person wakes it, and the new turn without open steps ends the background work.
  clock = Date.now();
  await send(planChat, "RUN PERSON");
  await waitFor("the message of a person wakes the chat", async () =>
    stateOf(await read(), planChat)?.settledAt === undefined ? true : undefined,
  );
  await waitFor("the end of the plan reaches the clients", async () =>
    snapshotsWith.get(planChat) === false ? true : undefined,
  );
  // A question that was open at the settle keeps it; a question that comes after it wakes the chat.
  const settledAt = Date.now();
  const asked = (askedAt: number) =>
    decideThreadSettlement({
      now: settledAt + MINUTE,
      facts: {
        agentId: agent.id,
        threadId: planChat,
        status: "needs-user",
        activityAt: settledAt + 1,
        completedAt: null,
        userAt: settledAt - MINUTE,
        askedAt,
      },
      state: { agentId: agent.id, threadId: planChat, settledAt, settledBy: "user" },
      read: null,
      idleMs: SETTLE_IDLE_MS,
    });
  assert.notEqual(asked(settledAt - 1).kind, "change", "A question that the user saw does not wake the chat.");
  const newQuestion = asked(settledAt + 1);
  assert.equal(newQuestion.kind === "change" && newQuestion.reason, "wake", "A new question wakes the chat.");
  report.checks.waitsAndUserSettle = {
    openWait: "working until it closes",
    openPlan: "working until a turn ends it",
    routineRun: "runs in the chat that waits",
    userSettleKept: ["open wait", "routine run", "open plan", "running turn"],
    userSettleWakes: ["message of a person", "new question"],
  };

  for (const device of [phone, laptopAgain, memberDevice]) device.socket.close();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  failures.push(error);
}
try {
  await runCauseEffect(settlement.close());
  await runCauseEffect(server.stop()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await mkdir(OUT, { recursive: true });
  const evidence = JSON.stringify(report, null, 2);
  await writeFile(join(OUT, "report.json"), `${evidence}\n`);
  process.stdout.write(`${evidence}\n`);
} catch (error) {
  failures.push(error);
}
if (failures.length > 0) throw failures[0];
await import("./verified-work-e2e");
// These rules decide whether a chat can settle, so CI checks them with this script, one after the other.
for (const script of [
  "worker-report-e2e.ts",
  "coding-completion-e2e.ts",
  "coding-github-e2e.ts",
  "coding-completion-host-e2e.ts",
]) {
  const run = Bun.spawn([process.execPath, resolve(import.meta.dirname, script)], {
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(await run.exited, 0, `${script} failed`);
}
