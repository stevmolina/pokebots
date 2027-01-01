// Runs the real host and Team API on a temporary profile. A Codex app-server fixture calls tools
// and holds turns until the test releases or stops them. Run: bun scripts/start-agent-task-e2e.ts.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentApproval,
  computerTimeUpEvent,
  isAgentTask,
  isAgentTasksSnapshot,
  isConversationSnapshot,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { sharedRoomApproval } from "@pokebots/contracts/shared-room-approvals";
import { SHARED_ROOM_DEFAULT_SETTINGS } from "@pokebots/contracts/shared-rooms";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol";
import { AGENT_ACCESS_ROUTES } from "@pokebots/contracts/team-protocol/agent-access-v1";
import { AGENT_PENDING_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-pending-runtime-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import {
  AGENT_THREAD_LINEAGE_ROUTES,
  isAgentThreadLineage,
} from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import {
  AGENT_THREAD_PENDING_RUNTIME_ROUTES,
  withPendingThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_RUNTIME_ROUTES,
  isAgentThreadRuntimes,
  withAgentThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import {
  decodeHomeAgentRulesResponse,
  HOME_AGENT_RULES_CAPABILITY,
  HOME_AGENT_RULES_ROUTES,
} from "@pokebots/contracts/team-protocol/home-agent-rules-v1";
import {
  decodeHomeAgentRulesV2Response,
  HOME_AGENT_RULES_V2_CAPABILITY,
  HOME_AGENT_RULES_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/home-agent-rules-v2";
import { teamHttpCodec } from "@pokebots/contracts/team-protocol/http-codecs";
import { MESSAGE_PINS_ROUTES } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { THREAD_MESSAGE_SEARCH_ROUTES } from "@pokebots/contracts/team-protocol/thread-message-search-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { sourceText } from "@pokebots/i18n/source";
import { plugin } from "bun";
import { Effect, Redacted } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { COMPUTER_TIME_UP_ASK, COMPUTER_TIME_UP_CONTINUES } from "../src/backend/agent-computer/agent-computer-tools";
import type {
  startAgentTaskToolSchema,
  startTaskToolSchema,
  stopAgentTaskToolSchema,
  workerTakeoverToolSchema,
} from "../src/backend/agent-tasks/agent-tasks";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

const OUT = resolve(import.meta.dirname, "../.openbot-build/start-agent-task-e2e");
const HOST_VERSION = "0.0.0-e2e";
const fixtureRoot = process.env.OPENBOT_START_AGENT_TASK_FIXTURE_ROOT;
if (!fixtureRoot) {
  const root = await mkdtemp(join(tmpdir(), "openbot-start-agent-task-"));
  const home = join(root, "home");
  try {
    // Bun resolves os.homedir() at startup. The host and provider adapters must see the fixture home.
    const child = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENBOT_START_AGENT_TASK_FIXTURE_ROOT: root },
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
const fakeOpencode = join(root, "opencode");
const fakeLog = join(root, "codex.jsonl");
const holdNextThread = join(root, "hold-next-thread");
const rulesDirectory = join(home, ".agents", "rules");
const ruleHook = join(home, ".agents", "hooks", "rules-session.py");
const trustedHook = join(root, "trust-rule-hook");
const proofMarker = "SYNTHETIC PROOF RULE";
const agentMarker = "SYNTHETIC DELEGATION RULE";
const approvalMarker = "SYNTHETIC APPROVAL RULE";
const fixtureCredential = "sk-ant-synthetic-fixture-token";
const proofFile = `${proofMarker}\nAuthorization: Bearer ${fixtureCredential}`;
const workerProof = "Fixture check passed. PR https://example.test/pull/1";
await mkdir(rulesDirectory, { recursive: true });
await mkdir(join(home, ".agents", "hooks"), { recursive: true });
await writeFile(ruleHook, "# Synthetic hook metadata fixture.");
await writeFile(join(rulesDirectory, "proof.md"), proofFile);
await writeFile(join(rulesDirectory, "agents.md"), agentMarker);
await writeFile(join(rulesDirectory, "approval.md"), approvalMarker);
await writeFile(join(rulesDirectory, "other.md"), "SYNTHETIC UNSELECTED FILE");
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_OPENCODE_PATH = fakeOpencode;

// The main process imports Electron for its windows and IPC. No check here opens a window.
plugin({
  name: "start-agent-task-electron-boundary",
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
const { createHomeAgentRulesControl } = await import("../src/main/home-agent-rules-preference-store");

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");

const unused = () => Effect.die(new Error("Not used by this check."));
let workerTab: import("@pokebots/contracts/ipc").BrowserTab | undefined;
let cancelled = 0;
const agentBrowser: AgentBrowserHost = {
  listTabs: () => (workerTab ? [workerTab] : []),
  prepareSecret: () =>
    Effect.succeed({
      request: { method: "password" as const, origin: "https://example.test", digits: 6 },
      agentScriptedOrigin: true,
      vaultFillable: true,
      withCode: false,
      submit: unused,
      cancel: () => {
        cancelled++;
      },
    }),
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

// Session and turn IDs are unique across providers. The fixture logs each input and each tool reply.
const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, unlinkSync, watchFile, unwatchFile } = require("node:fs");
const { createInterface } = require("node:readline");
const { join } = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const log = (entry) => appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify(entry) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: join(process.env.CODEX_HOME, "config.toml") }, version: "fixture", config: {} }] };
const waiting = new Map();
const held = new Map();
const backgroundWork = new Map();
const unloadGates = new Map();
const historyGates = new Map();
const workspaces = new Map();
const rules = new Map();
const redactedRules = new Map();
let threads = 0;
let turns = 0;
const afterRelease = (file, done) => {
  let completed = false;
  const release = () => {
    if (completed || !existsSync(file)) return;
    completed = true;
    unwatchFile(file, release);
    done();
  };
  watchFile(file, { interval: 50 }, release);
  queueMicrotask(release);
  return () => unwatchFile(file, release);
};
const finish = (threadId, turnId, text, status = "completed") => {
  const file = held.get(turnId);
  if (file) unwatchFile(file);
  held.delete(turnId);
  if (text) {
    const item = { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" };
    write({ method: "item/completed", params: { threadId, turnId, item } });
  }
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
const read = createInterface({ input: process.stdin });
read.on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return respond({});
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" },
      { model: "gpt-6.3-astra", displayName: "GPT-6.3 Astra", supportedReasoningEfforts: [{reasoningEffort: "low"}, {reasoningEffort: "xhigh"}], defaultReasoningEffort: "low" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond(config);
    case "hooks/list": return respond({ data: [{ hooks: [{
      command: ${JSON.stringify(`python3 '${ruleHook}' codex`)},
      source: "user",
      eventName: "sessionStart",
      handlerType: "command",
      enabled: true,
      trustStatus: existsSync(${JSON.stringify(trustedHook)}) ? "trusted" : "untrusted",
      matcher: null,
    }] }] });
    case "config/batchWrite": return respond({});
    case "thread/name/set": return respond({});
    case "thread/start": {
      const id = "thread-" + process.pid + "-" + (++threads);
      workspaces.set(id, params.cwd);
      rules.set(id, (params.developerInstructions || "").split("\\n")
        .filter((line) => line.startsWith("SYNTHETIC ")));
      const instructions = params.developerInstructions || "";
      redactedRules.set(id,
        instructions.includes("[redacted]") && !instructions.includes(${JSON.stringify(fixtureCredential)}));
      const gate = ${JSON.stringify(holdNextThread)};
      if (existsSync(gate)) {
        const tag = readFileSync(gate, "utf8");
        unlinkSync(gate);
        log({ tag, threadId: id, turnId: "" });
        return afterRelease(join(${JSON.stringify(root)}, "release-" + tag), () =>
          respond({ thread: { id, turns: [] } }));
      }
      return respond({ thread: { id, turns: [] } });
    }
    case "thread/unsubscribe": {
      const cancel = backgroundWork.get(params.threadId);
      const close = () => {
        if (cancel) cancel();
        write({ method: "thread/closed", params: { threadId: params.threadId } });
      };
      respond({ status: "unsubscribed" });
      const tag = unloadGates.get(params.threadId);
      if (!tag) return close();
      log({ tag: tag + "-UNSUBSCRIBE", threadId: params.threadId, turnId: "" });
      return afterRelease(join(${JSON.stringify(root)}, "unload-" + tag), close);
    }
    case "thread/turns/list": {
      const tag = historyGates.get(params.threadId);
      if (!tag) return respond({ data: [], nextCursor: null });
      historyGates.delete(params.threadId);
      log({ tag: tag + "-HISTORY", threadId: params.threadId, turnId: "" });
      return afterRelease(join(${JSON.stringify(root)}, "history-" + tag), () =>
        respond({ data: [], nextCursor: null }));
    }
    case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "thread/archive": return respond({});
    case "thread/resume":
    case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      const currentText = text.split("\\n--- current message ---\\n").at(-1);
      const late = /^LATE ([A-Z-]+)$/m.exec(text);
      if (late) {
        const tag = late[1];
        log({ tag, threadId, turnId });
        return afterRelease(join(${JSON.stringify(root)}, "release-" + tag), () =>
          write({ method: "turn/started", params: { threadId, turn: { id: turnId } } }));
      }
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      if (currentText.includes("Independent task result from ")) {
        log({ tag: "WAKE", threadId, turnId, text: currentText });
        if (currentText.includes("RESULT LOOP") && !existsSync(join(${JSON.stringify(root)}, "repeat-attempted"))) {
          const id = "repeat-" + turnId;
          appendFileSync(join(${JSON.stringify(root)}, "repeat-attempted"), "");
          waiting.set(id, { tag: "repeat-brief", threadId, turnId });
          return write({ id, method: "item/tool/call", params: {
            threadId, turnId, callId: id, namespace: "openbot", tool: "tool_call",
            arguments: { name: "openbot.start_agent_task", arguments: { brief: "RUN LOOP" } },
          } });
        }
        return setImmediate(() => finish(threadId, turnId, "I checked the worker result."));
      }
      const call = [...currentText.matchAll(/<<CALL([^\\n]+)CALL>>/g)].at(-1);
      if (call) {
        const { tag, tool, args } = JSON.parse(call[1]);
        const id = "tool-" + turnId;
        waiting.set(id, { tag, threadId, turnId });
        return write({ id, method: "item/tool/call", params: {
          threadId, turnId, callId: id, namespace: "openbot", tool: "tool_call",
          arguments: { name: "openbot." + tool, arguments: args },
        } });
      }
      const work = [...currentText.matchAll(/^(RUN|HOLD|FAIL|PLAN|BACKGROUND|ACTIVITY) ([A-Z-]+)$/gm)].at(-1);
      if (!work) return setImmediate(() => finish(threadId, turnId, "Ready."));
      const [_, mode, tag] = work;
      log({ tag, threadId, turnId, text, model: params.model, effort: params.effort, cwd: workspaces.get(threadId),
        sandbox: params.sandboxPolicy?.type, rules: rules.get(threadId), redactedRules: redactedRules.get(threadId) });
      if (mode === "RUN") return setImmediate(() => finish(threadId, turnId, "RESULT " + tag));
      if (mode === "FAIL") return setImmediate(() => finish(threadId, turnId, null, "failed"));
      const file = join(${JSON.stringify(root)}, "release-" + tag);
      if (tag === "FIRST") afterRelease(file+"-signin",()=>{
        const id="signin-"+turnId;
        waiting.set(id,{tag:"signin-result",threadId,turnId});
        write({id,method:"item/tool/call",params:{threadId,turnId,callId:id,namespace:"openbot",tool:"tool_call",
          arguments:{name:"openbot_browser.submit_secret",arguments:{
            tabId:"worker-tab",loginId:"fixture-login",method:"password",digits:6,
            targets:[{kind:"css",selector:"#password"}],submission:"click",submitTarget:{kind:"css",selector:"#submit"}
          }}}});
      });
      if (mode === "ACTIVITY") {
        const notify = (method, fields) => write({ method, params: { threadId, turnId, ...fields } });
        const thought = { type: "reasoning", id: "thought-" + turnId };
        const test = {
          type: "commandExecution", id: "test-" + turnId, command: "bun run test:desktop",
          description: "Reading a file", status: "inProgress",
        };
        notify("item/started", { item: thought });
        notify("item/reasoning/summaryTextDelta", { itemId: thought.id, delta: "Synthetic thought" });
        return afterRelease(file + "-test", () => {
          notify("item/completed", { item: { ...thought, summary: ["Synthetic thought"] } });
          notify("item/started", { item: test });
          afterRelease(file + "-review", () => {
            notify("item/completed", { item: { ...test, status: "completed", exitCode: 0 } });
            afterRelease(file, () => finish(threadId, turnId, "RESULT " + tag));
          });
        });
      }
      if (mode === "BACKGROUND") {
        const startedAt = new Date().toISOString();
        const report = (status, endedAt) => write({ method: "turn/subagents/updated", params: {
          threadId, turnId, subagents: [{ id: tag, title: tag, status, startedAt, endedAt,
            steps: [], background: true, agentType: null, prompt: null, error: null }],
        } });
        report("running", null);
        finish(threadId, turnId, null);
        if (tag === "BACKGROUND-ACTIVE" || tag === "BACKGROUND-HANDOFF") unloadGates.set(threadId, tag);
        const cancel = afterRelease(file, () => {
          backgroundWork.delete(threadId);
          report("completed", new Date().toISOString());
          const nextTurn = "turn-" + process.pid + "-" + (++turns);
          write({ method: "turn/started", params: { threadId, turn: { id: nextTurn }, unprompted: true } });
          if (tag === "BACKGROUND-ACTIVE") {
            log({ tag: tag + "-REPORT", threadId, turnId: nextTurn });
            return;
          }
          if (tag === "BACKGROUND-HANDOFF") {
            historyGates.set(threadId, tag);
            write({ method: "item/completed", params: { threadId, turnId: nextTurn, item: {
              type: "commandExecution", id: "check-" + nextTurn, command: "fixture step",
              cwd: workspaces.get(threadId), status: "completed", exitCode: 0, aggregatedOutput: "done",
            } } });
            write({ method: "error", params: { threadId, turnId: nextTurn, willRetry: false, error: {
              message: "You've hit your usage limit. Try again later.", codexErrorInfo: "usageLimitExceeded",
            } } });
            return finish(threadId, nextTurn, null, "failed");
          }
          const id = "tool-" + nextTurn;
          waiting.set(id, { tag: tag + "-TOOLS", threadId, turnId: nextTurn, answer: "RESULT " + tag });
          write({ id, method: "item/tool/call", params: {
            threadId, turnId: nextTurn, callId: id, namespace: "openbot", tool: "tool_call",
            arguments: { name: "openbot.list_workflows", arguments: {} },
          } });
        });
        return backgroundWork.set(threadId, () => {
          cancel();
          backgroundWork.delete(threadId);
          report("stopped", new Date().toISOString());
          log({ tag: tag + "-STOPPED", threadId, turnId });
        });
      }
      held.set(turnId, file);
      return afterRelease(file, () => {
        if (tag === "UNEXPECTED") return finish(threadId, turnId, null, "interrupted");
        if (mode === "PLAN") write({ method: "turn/plan/updated", params: {
          threadId, turnId, plan: [{ step: "Finish the remaining work", status: "pending" }],
        } });
        finish(threadId, turnId, tag === "PROOF-WORKER" ? ${JSON.stringify(workerProof)} : "RESULT " + tag);
      });
    }
    case "turn/interrupt": {
      log({ tag: "INTERRUPT", threadId: params.threadId, turnId: params.turnId });
      respond({});
      return finish(params.threadId, params.turnId, null, "interrupted");
    }
    default: {
      const turn = waiting.get(message.id);
      if (turn) {
        waiting.delete(message.id);
        log({ tag: turn.tag, threadId: turn.threadId, turnId: turn.turnId, result: message.result });
        if(turn.tag==="signin-result") return;
        if (turn.tag === "attaching-parent")
          return finish(turn.threadId, turn.turnId, join(workspaces.get(turn.threadId), "parent-output.txt"));
        if (turn.tag === "waiting-parent") {
          write({ method: "turn/plan/updated", params: { threadId: turn.threadId, turnId: turn.turnId,
            plan: [{ step: "Review the worker result", status: "pending" }] } });
          return finish(turn.threadId, turn.turnId, "I'm waiting for the worker.");
        }
        finish(turn.threadId, turn.turnId, turn.answer ?? "Tool call ended.");
      } else if (message.id !== undefined) write({ id: message.id, error: { code: -32601, message: "Method not found" } });
    }
  }
});
`;
await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(
  fakeOpencode,
  `#!/usr/bin/env node
const { createInterface } = require("node:readline");
if (process.argv.includes("--version")) {
  process.stdout.write("2.2.7\\n");
  process.exit(0);
}
const model = "opencode/big-pickle";
let count = 0;
const write = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const respond = (result) => write({ id, result });
  if (method === "initialize")
    return respond({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] });
  if (method === "session/new" || method === "session/load")
    return respond({
      sessionId: params.sessionId ?? "s-" + process.pid + "-" + (++count),
      models: { availableModels: [{ modelId: model, name: "Big Pickle" }], currentModelId: model },
    });
  if (method === "session/prompt") {
    const text = params.prompt.map((part) => part.text ?? "").join("\\n");
    if (text.includes("Continue this thread on the new provider."))
      require("node:fs").appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({
        tag: "MODEL-HANDOFF-RECEIVED", threadId: params.sessionId, turnId: "acp", model, text,
      }) + "\\n");
    if (text.includes("Start new thread on queued agent provider."))
      require("node:fs").appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({
        tag: "QUEUED-AGENT-NEW-THREAD", threadId: params.sessionId, turnId: "acp", model, text,
      }) + "\\n");
    const answer = text.includes("CHECK ACP HOST RULES")
      ? "ACP received proof rule: " + text.includes(${JSON.stringify(proofMarker)})
      : "Ready.";
    if (!text.includes("EMPTY-ACP")) write({ method: "session/update", params: {
      sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: answer } }
    } });
    return respond({ stopReason: "end_turn" });
  }
  return respond({});
});
`,
  { mode: 0o755 },
);

const preferencePath = join(userData, "host-rules.json");
const homeAgentRules = createHomeAgentRulesControl(preferencePath, home);
const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, database);
const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "team.json"));
const agentAccess = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
const owner = { username: "test-owner", password: "e2e-owner-password" };
const member = { username: "test-member", password: "e2e-member-password" };
let taskLimit = 2;
const autoApproving = new Set<string>();

const codingMachineId = "coding-fixture";
const codingContext = "original-coding-context";
const codingRequests: string[] = [];
let codingMemberId: string | undefined;
let codingMemberAdministers = false;
// The computer with no saved key, and the person signed in there, for the used-up daily time checks.
let hostComputerKey: string | null = "host-fixture-key";
let computerOwnerId: string | null = null;
const timeUpContext = "daily-exhausted";
const timeUpReset = "2030-01-02T00:00:00.000Z";
const listedWith: (string | null)[] = [];
const codingComputer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const authorization = request.headers.get("authorization");
    if (path === "/machines") {
      listedWith.push(authorization);
      return Response.json({ machines: [] });
    }
    assert.equal(authorization, "Bearer scoped-fixture");
    if (path === "/allowance") {
      return Response.json({ seconds_remaining: 1800, minutes_remaining: 30, resets_at: null });
    }
    codingRequests.push(path);
    if (path === "/machines/start") {
      const body = z.object({ context: z.string() }).parse(await request.json());
      if (body.context === timeUpContext) {
        const message = `Your Pokebots allowance resets at ${timeUpReset}.`;
        return Response.json({ error: { code: "ALLOWANCE_EXHAUSTED", message } }, { status: 402 });
      }
      assert.deepEqual(body, { context: codingContext });
      return Response.json({
        id: codingMachineId,
        context: codingContext,
        existing: true,
        resumed: true,
        live_view_url: "https://example.invalid/live",
        deadline_at: new Date(Date.now() + 120_000).toISOString(),
      });
    }
    assert.equal(path, `/machines/${codingMachineId}/bash`);
    const { cmd } = z.object({ cmd: z.string() }).parse(await request.json());
    assert.match(cmd, /test -s checkpoint\.json/);
    return Response.json({
      stdout: 'OPENBOT_CODING_CHECKPOINT={"phase":"running"}\n',
      stderr: "",
      exit_code: 0,
      timed_out: false,
    });
  },
});
process.env.OPENBOT_AGENT_COMPUTER_API_URL = codingComputer.url.origin;

const agents = new AgentService({
  store,
  mailbox,
  browser: agentBrowser,
  passwordVault: { connected: () => true, loginsFor: unused, secretFor: unused },
  sidebarLayout,
  preferredProvider: "codex",
  agentComputerKey: () => hostComputerKey,
  agentComputerOwnerId: () => computerOwnerId,
  agentComputerCredential: (memberId) =>
    memberId === codingMemberId || memberId === computerOwnerId
      ? { audience: "computer", bearer: Effect.succeed(Redacted.make("scoped-fixture")) }
      : undefined,
  homeAgentRules: homeAgentRules.preference,
  requestTimeoutMs: 2500,
  bundledExecutables: { opencode: fakeOpencode },
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex" && provider !== "opencode"),
  memoryReviewInterval: () => 0,
  hostTurnLimits: { turnLimit: () => "unlimited", agentTaskLimit: () => taskLimit },
  approvalAutomation: {
    autoApproves: (id) => autoApproving.has(id),
    set: () => Effect.succeed({ defaultAutoApprove: false, autoApproveOverrides: {} }),
  },
  channelPersonAgentLevel: (personId, agentId) => {
    const person = team.getMember(personId);
    return person && !person.disabled ? server.agentLevel(person, agentId) : "none";
  },
  channelRemotePerson: () => true,
  personCanAdminister: (personId) => personId !== codingMemberId || codingMemberAdministers,
});
let blocked = false;
agents.on("event", (event: import("@pokebots/contracts/ipc").AgentEvent) => {
  if (event.type === "browser-takeover-requested" && event.request.vaultSkip === "agent-script") blocked = true;
});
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
  channels: agents.channels,
  admin: { homeAgentRules },
});

const report: { passed: boolean; checks: Record<string, string | boolean>; error?: string } = {
  passed: false,
  checks: {},
};
let port: number;
async function call(
  path: string,
  expected: number,
  token?: string,
  body?: TeamProtocolV2Json,
  protocol: number = TEAM_PROTOCOL_V10,
): Promise<TeamProtocolV2Json> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      [TEAM_PROTOCOL_VERSION_HEADER]: String(protocol),
      [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
      ...teamCapabilityHeaders(protocol, teamCapabilitiesForProtocol(protocol)),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  assert.equal(response.status, expected, `${path} returned ${response.status}.`);
  return text ? decodeTeamProtocolV2Json(JSON.parse(text)) : null;
}

async function login(credentials: typeof owner) {
  const session = await call(TEAM_API_ROUTES.auth.login, 200, undefined, credentials);
  assert.ok(isDynamicRecord(session) && isString(session.sessionToken));
  return session.sessionToken;
}

async function waitFor<T>(name: string, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < deadline, `Timed out waiting for ${name}.`);
    await Bun.sleep(30);
  }
}

const fixtureEntry = z.object({
  tag: z.string(),
  threadId: z.string(),
  turnId: z.string(),
  text: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  sandbox: z.string().optional(),
  rules: z.array(z.string()).optional(),
  redactedRules: z.boolean().optional(),
  cwd: z.string().optional(),
  result: z.object({ success: z.boolean(), contentItems: z.array(z.object({ text: z.string() })) }).optional(),
});

async function fixtureEntries() {
  const log = await readFile(fakeLog, "utf8").catch(() => "");
  // The fixture can be in the middle of the last line.
  return log
    .split("\n")
    .slice(0, -1)
    .filter(Boolean)
    .map((line) => fixtureEntry.parse(JSON.parse(line)));
}

async function fixtureLog(tag: string) {
  return waitFor(tag, async () => (await fixtureEntries()).find((entry) => entry.tag === tag));
}

type TaskToolArguments = z.input<
  | typeof startAgentTaskToolSchema
  | typeof startTaskToolSchema
  | typeof stopAgentTaskToolSchema
  | typeof workerTakeoverToolSchema
>;
type MessageToolArguments = { recipientAgentIds: string[]; text: string; newThread?: boolean; taskId?: string };
const command = (tag: string, tool: string, args: TaskToolArguments | MessageToolArguments | Record<string, string>) =>
  `<<CALL${JSON.stringify({ tag, tool, args })}CALL>>`;
const launchInfo = z.object({ threadId: z.string(), agentId: z.string() });

const failures: unknown[] = [];
try {
  await mkdir(userData);
  await runCauseEffect(homeAgentRules.load());
  await runCauseEffect(team.initialize());
  await runCauseEffect(team.configure("Task E2E Host", owner.username, owner.password));
  assert.equal(await runCauseEffect(agentAccess.load()), true);
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(agents.initialize());
  port = await runCauseEffect(server.start());

  const create = (name: string, provider: "codex" | "opencode" = "codex") =>
    runCauseEffect(
      agents.createAgentProfile({
        name,
        description: name,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        provider,
      }),
    );
  const caller = await create("Caller");
  const target = await create("Target");
  const acpTarget = await create("ACP", "opencode");
  const ownerToken = await login(owner);
  const invite = await runCauseEffect(team.createInvite("member"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: invite.token, ...member });
  const token = await login(member);
  let revision = 0;
  const access = (level: "none" | "view" | "chat") =>
    call(AGENT_ACCESS_ROUTES.set, 200, ownerToken, {
      revision: revision++,
      everyone: { [caller.id]: "chat", [target.id]: level, [acpTarget.id]: "chat" },
      roles: [],
    });
  await access("chat");

  const chat = async (agentId: string, taskId?: string) => {
    const path = TEAM_API_ROUTES.agent.conversation(agentId);
    const snapshot = taskId
      ? await call(AGENT_TASKS_ROUTES.read, 200, token, { agentId, taskId })
      : teamHttpCodec(TEAM_PROTOCOL_V10).decodeResponse("GET", path, 200, await call(path, 200, token));
    assert.ok(isConversationSnapshot(snapshot), JSON.stringify(snapshot));
    return snapshot;
  };
  const send = (agentId: string, text: string, taskId?: string) =>
    taskId
      ? call(AGENT_TASKS_ROUTES.send, 202, token, { agentId, taskId, text })
      : call(TEAM_API_ROUTES.agent.messages(agentId), 202, token, { text, attachmentDraftIds: [] });
  const tasks = async (agentId: string, reader = token) => {
    const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, reader, { agentId });
    assert.ok(isAgentTasksSnapshot(snapshot));
    return snapshot.tasks;
  };
  const task = async (agentId: string, taskId: string) => (await tasks(agentId)).find(({ id }) => id === taskId);
  /** The chat that started a worker, as a client with `agent-thread-lineage-v1` reads it. */
  const parentOf = async (agentId: string, taskId: string) => {
    const lineage = await call(AGENT_THREAD_LINEAGE_ROUTES.list, 200, token, { agentId });
    assert.ok(isAgentThreadLineage(lineage));
    const link = lineage.parents.find((parent) => parent.taskId === taskId);
    if (!link) return undefined;
    const { taskId: _, ...parent } = link;
    return parent;
  };
  const targetTaskIds = async () => (await tasks(target.id, ownerToken)).map(({ id }) => id).sort();
  const resultIn = (result: string, taskId?: string) =>
    waitFor(result, async () => {
      const snapshot = await chat(caller.id, taskId);
      return snapshot.messages.find((message) => message.source === "agent" && message.text === result);
    });
  const start = async (tag: string, brief: string, targetId?: string, sourceTaskId?: string) => {
    await send(caller.id, command(tag, "start_agent_task", { brief, agentId: targetId }), sourceTaskId);
    const entry = await fixtureLog(tag);
    assert.equal(entry.result?.success, true, JSON.stringify(entry.result));
    const result = launchInfo.parse(JSON.parse(entry.result?.contentItems[0]?.text ?? ""));
    assert.equal(result.agentId, targetId ?? caller.id);
    return result;
  };
  const stopReply = async (tag: string, threadId: string, sourceTaskId?: string) => {
    await send(caller.id, command(tag, "stop_agent_task", { threadId }), sourceTaskId);
    return (await fixtureLog(tag)).result;
  };
  const stop = async (tag: string, threadId: string, sourceTaskId?: string) =>
    (await stopReply(tag, threadId, sourceTaskId))?.success;
  const stopStatus = async (tag: string, threadId: string) => {
    const reply = await stopReply(tag, threadId);
    assert.equal(reply?.success, true);
    return z.object({ status: z.enum(["stopping", "stopped"]) }).parse(JSON.parse(reply?.contentItems[0]?.text ?? ""))
      .status;
  };

  const { settings: rulesSettings, update: updateRules } = HOME_AGENT_RULES_ROUTES;
  const readRules = async () => decodeHomeAgentRulesResponse(await call(rulesSettings, 200, ownerToken, {}));
  assert.deepEqual(await readRules(), { enabled: false, files: [], availableFiles: ["agents.md", "proof.md"] });
  const compatibility = await call(TEAM_API_ROUTES.compatibility, 200);
  const legacyCompatibility = await call(TEAM_API_ROUTES.compatibility, 200, undefined, undefined, 9);
  assert.ok(isDynamicRecord(compatibility) && Array.isArray(compatibility.capabilities));
  assert.ok(compatibility.capabilities.includes(HOME_AGENT_RULES_CAPABILITY));
  assert.ok(compatibility.capabilities.includes(HOME_AGENT_RULES_V2_CAPABILITY));
  assert.ok(isDynamicRecord(legacyCompatibility) && Array.isArray(legacyCompatibility.capabilities));
  assert.ok(!legacyCompatibility.capabilities.includes(HOME_AGENT_RULES_CAPABILITY));
  await call(rulesSettings, 400, ownerToken, {}, 9);
  await call(rulesSettings, 401, undefined, {});
  const adminCredentials = { username: "test-admin", password: "e2e-admin-password" };
  const adminInvite = await runCauseEffect(team.createInvite("admin"));
  await call(TEAM_API_ROUTES.join.server, 201, undefined, { inviteToken: adminInvite.token, ...adminCredentials });
  const adminToken = await login(adminCredentials);
  for (const denied of [token, adminToken]) {
    await call(rulesSettings, 403, denied, {});
    await call(updateRules, 403, denied, { enabled: true, files: ["proof.md"] });
  }
  await call(updateRules, 400, ownerToken, { enabled: true, files: ["../proof.md"] });
  await call(updateRules, 400, ownerToken, { enabled: true, files: ["other.md"] });
  assert.equal((await readRules()).enabled, false);
  report.checks.hostRulesCapabilityAndOwnerOnly = true;

  await send(caller.id, "RUN RULES-OFF");
  assert.deepEqual((await fixtureLog("RULES-OFF")).rules, []);
  const selected = await call(updateRules, 200, ownerToken, { enabled: true, files: ["proof.md"] });
  assert.deepEqual(selected, { enabled: true, files: ["proof.md"], availableFiles: ["agents.md", "proof.md"] });
  const reloaded = createHomeAgentRulesControl(preferencePath, home);
  await runCauseEffect(reloaded.load());
  assert.deepEqual(reloaded.preference(), { enabled: true, files: ["proof.md"] });
  await send(caller.id, "RUN RULES-SELECTED");
  const optedIn = await fixtureLog("RULES-SELECTED");
  assert.deepEqual(optedIn.rules, [proofMarker]);
  assert.equal(optedIn.redactedRules, true);
  assert.notEqual(optedIn.threadId, (await fixtureLog("RULES-OFF")).threadId);

  await writeFile(trustedHook, "");
  await send(caller.id, "RUN RULES-NATIVE");
  assert.deepEqual((await fixtureLog("RULES-NATIVE")).rules, []);
  await rm(trustedHook);
  await rm(join(rulesDirectory, "proof.md"));
  await symlink(join(rulesDirectory, "other.md"), join(rulesDirectory, "proof.md"));
  assert.deepEqual((await readRules()).availableFiles, ["agents.md"]);
  await send(caller.id, "RUN RULES-SYMLINK");
  assert.deepEqual((await fixtureLog("RULES-SYMLINK")).rules, []);
  await rm(join(rulesDirectory, "proof.md"));
  await writeFile(join(rulesDirectory, "proof.md"), proofFile);
  await call(updateRules, 200, ownerToken, { enabled: true, files: ["agents.md", "proof.md"] });

  // v2 offers the other rule files. A v1 client sees only its two files, and its change keeps the rest.
  const readRulesV2 = async () =>
    decodeHomeAgentRulesV2Response(await call(HOME_AGENT_RULES_V2_ROUTES.settings, 200, ownerToken, {}));
  assert.deepEqual((await readRulesV2()).availableFiles, ["approval.md", "agents.md", "proof.md"]);
  await call(HOME_AGENT_RULES_V2_ROUTES.update, 403, token, { enabled: true, files: ["approval.md"] });
  await call(HOME_AGENT_RULES_V2_ROUTES.update, 400, ownerToken, { enabled: true, files: ["other.md"] });
  await call(updateRules, 400, ownerToken, { enabled: true, files: ["approval.md"] });
  const allRules = ["approval.md", "agents.md", "proof.md"];
  assert.deepEqual(await call(HOME_AGENT_RULES_V2_ROUTES.update, 200, ownerToken, { enabled: true, files: allRules }), {
    enabled: true,
    files: allRules,
    availableFiles: allRules,
  });
  assert.deepEqual(await readRules(), {
    enabled: true,
    files: ["agents.md", "proof.md"],
    availableFiles: ["agents.md", "proof.md"],
  });
  await call(updateRules, 200, ownerToken, { enabled: true, files: ["agents.md", "proof.md"] });
  assert.deepEqual((await readRulesV2()).files, allRules);
  report.checks.hostRulesV2OffersMoreFilesAndV1KeepsThem = true;

  const proofTask = await start("synthetic-proof-worker", "HOLD PROOF-WORKER", target.id);
  assert.deepEqual((await fixtureLog("PROOF-WORKER")).rules, [approvalMarker, agentMarker, proofMarker]);
  await send(caller.id, "RUN WHILE-WORKER-RUNS");
  assert.deepEqual((await fixtureLog("WHILE-WORKER-RUNS")).rules, [approvalMarker, agentMarker, proofMarker]);
  const launchingChat = await waitFor("a reply while the worker runs", async () => {
    const snapshot = await chat(caller.id);
    return snapshot.messages.some(({ text }) => text === "RESULT WHILE-WORKER-RUNS") ? snapshot : undefined;
  });
  assert.ok(!launchingChat.messages.some(({ text }) => text === workerProof));
  const ownChatParent = {
    parentAgentId: caller.id,
    parentTaskId: null,
    parentThreadId: launchingChat.threadId,
    parentTitle: null,
  };
  assert.deepEqual(await parentOf(target.id, proofTask.threadId), ownChatParent);
  await writeFile(join(root, "release-PROOF-WORKER"), "");
  const proofResult = await resultIn(workerProof);
  await waitFor("the worker to end", async () =>
    (await task(target.id, proofTask.threadId))?.state === "running" ? undefined : true,
  );
  assert.deepEqual(await parentOf(target.id, proofTask.threadId), ownChatParent);
  report.checks.workerKeepsItsParentAfterItsTurn = true;
  assert.ok(
    launchingChat.messages.some(
      ({ id, turnId, text }) =>
        id === proofResult.replyToMessageId && turnId === proofResult.turnId && text.includes("synthetic-proof-worker"),
    ),
  );
  assert.ok((await chat(target.id, proofTask.threadId)).messages.some(({ text }) => text === workerProof));
  async function checkAcpRules(included: boolean) {
    await send(acpTarget.id, "CHECK ACP HOST RULES");
    await waitFor("the ACP host rules result", async () =>
      (await chat(acpTarget.id)).messages.find(({ text }) => text === `ACP received proof rule: ${included}`),
    );
  }
  await checkAcpRules(true);
  await call(updateRules, 200, ownerToken, { enabled: false, files: ["agents.md", "proof.md"] });
  await send(caller.id, "RUN RULES-DISABLED");
  assert.deepEqual((await fixtureLog("RULES-DISABLED")).rules, []);
  await checkAcpRules(false);
  report.checks.acpReadsNewSelectionOnNextTurn = true;
  report.checks.hostRulesKnownSecretRedacted = true;
  report.checks.hostRulesSelectionPersistenceAndNativeDeduplication = true;
  report.checks.hostRulesSymlinkRefusedAndOptOut = true;
  report.checks.delegatedProofReturnedWhileLaunchingChatStayedUsable = true;

  await writeFile(join(root, "release-SELF"), "");
  const self = await start("self", "HOLD SELF");
  const selfWork = await fixtureLog("SELF");
  const selfResult = await resultIn("RESULT SELF");
  await waitFor("the main chat to read its own worker result", async () =>
    mailbox.getDelivery(selfResult.id)?.delivery.status === "completed" ? true : undefined,
  );
  assert.equal(
    (await fixtureEntries()).filter(({ tag, text }) => tag === "WAKE" && text?.includes("RESULT SELF")).length,
    1,
  );
  const selfThread = await chat(caller.id, self.threadId);
  assert.equal(selfThread.threadId, self.threadId);
  assert.equal(selfResult.senderAgentId, caller.id);
  assert.ok(
    (await chat(caller.id)).messages.some(
      ({ id, turnId }) => id === selfResult.replyToMessageId && turnId === selfResult.turnId,
    ),
  );
  assert.notEqual(selfWork.threadId, (await fixtureLog("self")).threadId);
  assert.equal(selfWork.cwd, caller.workspacePath);
  assert.equal(selfWork.model, caller.model);
  assert.ok(selfThread.messages.some(({ text }) => text === "HOLD SELF"));
  assert.ok(!selfWork.text?.includes("<<CALL"));
  report.checks.selfThread = self.threadId;
  report.checks.preexistingRelease = true;

  const selection = { provider: "codex", model: "gpt-6.3-astra", reasoningEffort: "xhigh" } as const;
  const settings = () =>
    agents.listAgents().map(({ id, provider, model, reasoningEffort }) => ({ id, provider, model, reasoningEffort }));
  const before = settings();
  const inherited = agents.listTasks(caller.id).tasks.find((t) => t.threadId === self.threadId);
  assert.ok(inherited && !inherited.runtime);
  for (const [tool, tag, agentId] of [
    ["start_task", "LOCAL", caller.id],
    ["start_agent_task", "REMOTE", target.id],
  ] as const) {
    const brief = `RUN ${tag}`;
    await send(
      caller.id,
      command(
        tool,
        tool,
        tool === "start_task" ? { title: tag, brief, ...selection } : { agentId, brief, ...selection },
      ),
    );
    const reply = (await fixtureLog(tool)).result;
    assert.equal(reply?.success, true, JSON.stringify(reply));
    const work = await fixtureLog(tag);
    assert.equal(work.model, selection.model);
    assert.equal(work.effort, selection.reasoningEffort);
    const id = z
      .object({ taskId: z.string().optional(), threadId: z.string().optional() })
      .parse(JSON.parse(reply?.contentItems[0]?.text ?? ""));
    const stored = agents
      .listTasks(agentId)
      .tasks.find((t) => (id.taskId ? t.id === id.taskId : t.threadId === id.threadId));
    assert.deepEqual(stored?.runtime, selection);
    if (tool === "start_agent_task") await resultIn("RESULT REMOTE");
    assert.deepEqual(settings(), before);
    report.checks[tool] = JSON.stringify({
      firstTurn: work.model,
      effort: work.effort,
      stored: stored?.runtime,
      parentUnchanged: true,
    });
  }
  await send(caller.id, "RUN PARENT");
  const parent = await fixtureLog("PARENT");
  assert.equal(parent.model, caller.model);
  assert.equal(parent.effort, caller.reasoningEffort);
  report.checks.parentModel = parent.model;
  for (const [tag, choice] of [
    ["unknownModelRejected", { model: "missing-model" }],
    ["missingModelRejected", { provider: "opencode" }],
    ["unsupportedEffortRejected", { ...selection, reasoningEffort: "ultra" }],
  ] as const) {
    const ids = await targetTaskIds();
    await send(caller.id, command(tag, "start_agent_task", { brief: "RUN INVALID", agentId: target.id, ...choice }));
    const reply = (await fixtureLog(tag)).result;
    assert.equal(reply?.success, false, JSON.stringify(reply));
    assert.deepEqual(await targetTaskIds(), ids);
    report.checks[tag] = true;
  }

  const side = await call(AGENT_TASKS_ROUTES.start, 200, token, { agentId: caller.id, text: "Side chat" });
  assert.ok(isAgentTask(side));
  const lost = await start("waiting-parent", "HOLD UNEXPECTED", target.id, side.id);
  await fixtureLog("UNEXPECTED");
  const waiting = await fixtureLog("waiting-parent");
  await waitFor("the parent to finish its launch turn", async () =>
    (await chat(caller.id, side.id)).activeTurnId === null ? true : undefined,
  );
  assert.ok(!(await chat(caller.id, side.id)).messages.some(({ id }) => id === `${waiting.turnId}:plan-continuation`));
  await writeFile(join(root, "release-UNEXPECTED"), "");
  const noticeOfStop = await resultIn(sourceText("status.agent.agentTaskStopped"), side.id);
  assert.equal(noticeOfStop.turnId, waiting.turnId);
  assert.equal(mailbox.launchedTaskDelivery(lost.threadId)?.delivery.status, "interrupted");
  const sideParent = await task(caller.id, side.id);
  assert.deepEqual(await parentOf(target.id, lost.threadId), {
    parentAgentId: caller.id,
    parentTaskId: side.id,
    parentThreadId: sideParent?.threadId,
    parentTitle: sideParent?.title,
  });
  assert.equal(await parentOf(caller.id, side.id), undefined);
  report.checks.stoppedWorkerKeepsItsSideThreadParent = true;
  const persisted = new MailboxStore(userData, store.sharedRoot, database);
  persisted.restorePersistedState();
  assert.ok(persisted.getDelivery(noticeOfStop.id)?.agentTaskResult, "Missing durable parent wake-up");
  assert.equal(persisted.taskIdForDelivery(noticeOfStop.id), side.id);
  const resumed = await waitFor("a new turn in the original side chat", async () => {
    const snapshot = await chat(caller.id, side.id);
    return snapshot.messages.find(({ text }) => text === "I checked the worker result.");
  });
  assert.notEqual(resumed.turnId, waiting.turnId);
  const wakes = (await fixtureEntries()).filter(({ turnId }) => turnId === resumed.turnId);
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0]?.threadId, waiting.threadId);
  assert.ok(wakes[0]?.text?.includes(sourceText("status.agent.agentTaskStopped")));
  assert.ok(!wakes[0]?.text?.includes("<<CALL"));
  assert.equal((await chat(caller.id, side.id)).messages.filter(({ id }) => id === noticeOfStop.id).length, 1);
  report.checks.interruptedWorkerWakesSideParent = true;

  const stoppedByUser = await start("user-stop", "HOLD USER-STOP", target.id, side.id);
  await fixtureLog("USER-STOP");
  await call(AGENT_TASKS_ROUTES.stop, 200, token, { agentId: target.id, taskId: stoppedByUser.threadId });
  const stoppedLaunch = await fixtureLog("user-stop");
  const directStop = await waitFor("a user stop to be recorded", async () =>
    (await chat(caller.id, side.id)).messages.find(
      ({ source, turnId }) => source === "agent" && turnId === stoppedLaunch.turnId,
    ),
  );
  assert.equal(directStop.text, sourceText("status.agent.agentTaskStopped"));
  assert.equal(mailbox.getDelivery(directStop.id), null);
  report.checks.userStopDoesNotWakeParent = true;

  // A worker result can arrive while the launching turn saves a file in its answer.
  const answerFile = "parent-output.txt";
  await writeFile(join(caller.workspacePath, answerFile), "Synthetic answer");
  const stage = mailbox.stageGeneratedAttachments;
  let saving = false;
  const release = Promise.withResolvers<void>();
  mailbox.stageGeneratedAttachments = (input) => {
    if (input.ownerThreadId !== side.threadId) return stage(input);
    saving = true;
    return Effect.andThen(
      Effect.promise(() => release.promise),
      stage(input),
    );
  };
  try {
    await start("attaching-parent", "HOLD ATTACHMENT", target.id, side.id);
    await fixtureLog("ATTACHMENT");
    await waitFor("the parent to save its file", async () => (saving ? true : undefined));
    await writeFile(join(root, "release-ATTACHMENT"), "");
    const reply = await resultIn("RESULT ATTACHMENT", side.id);
    // The main chat still works while the side chat finishes its turn.
    await send(caller.id, "RUN OTHER-LANE");
    await fixtureLog("OTHER-LANE");
    assert.equal(mailbox.getDelivery(reply.id)?.delivery.status, "queued", "Worker reply started during file save");
    release.resolve();
    await waitFor("the side chat to process its queued result", async () =>
      mailbox.getDelivery(reply.id)?.delivery.status === "completed" ? true : undefined,
    );
    const finished = await waitFor("the parent to finish the reply", async () => {
      const current = await chat(caller.id, side.id);
      return current.activeTurnId === null &&
        current.messages.some(
          ({ turnId, text }) =>
            turnId === mailbox.getDelivery(reply.id)?.delivery.turnId && text === "I checked the worker result.",
        )
        ? current
        : undefined;
    });
    assert.ok(finished.threadId);
    for (const snapshot of [finished, database.readConversation(caller.id, finished.threadId)]) {
      assert.equal(snapshot.activeTurnId, null);
      assert.ok(snapshot.messages.some((message) => message.attachments?.some((file) => file.name === answerFile)));
      assert.equal(snapshot.messages.filter(({ id }) => id === reply.id).length, 1);
    }
    assert.equal(
      (await fixtureEntries()).filter(({ tag, text }) => tag === "WAKE" && text?.includes("RESULT ATTACHMENT")).length,
      1,
    );
    report.checks.workerResultWaitsForAnswerFile = true;
  } finally {
    release.resolve();
    mailbox.stageGeneratedAttachments = stage;
  }

  await start("parent-stop", "HOLD AFTER-STOP", target.id, side.id);
  await fixtureLog("AFTER-STOP");
  await waitFor("the parent to be idle before Stop", async () =>
    (await chat(caller.id, side.id)).activeTurnId === null ? true : undefined,
  );
  await call(AGENT_TASKS_ROUTES.stop, 200, token, { agentId: caller.id, taskId: side.id });
  await writeFile(join(root, "release-AFTER-STOP"), "");
  assert.equal(mailbox.getDelivery((await resultIn("RESULT AFTER-STOP", side.id)).id), null);
  report.checks.stoppedParentStaysIdle = true;

  await start("repeat", "RUN LOOP");
  const repeat = await fixtureLog("repeat-brief");
  assert.equal(repeat.result?.success, false);
  assert.match(repeat.result.contentItems[0]?.text ?? "", /already returned/);
  report.checks.repeatedBriefRejected = true;

  await send(target.id, "HOLD TARGET-MAIN");
  const targetMain = await fixtureLog("TARGET-MAIN");
  const first = await start("first", "HOLD FIRST", target.id);
  const second = await start("second", "HOLD SECOND", target.id, side.id);
  const [firstWork, secondWork] = await Promise.all([fixtureLog("FIRST"), fixtureLog("SECOND")]);
  for (const worker of [firstWork, secondWork]) {
    assert.equal(worker.cwd, target.workspacePath);
    assert.equal(worker.model, target.model);
    assert.ok(!worker.text?.includes("Side chat"));
    assert.ok(!worker.text?.includes("<<CALL"));
  }
  assert.equal(new Set([targetMain.threadId, firstWork.threadId, secondWork.threadId]).size, 3);
  assert.equal((await chat(target.id, first.threadId)).activeTurnId, firstWork.turnId);
  assert.equal((await chat(target.id, second.threadId)).activeTurnId, secondWork.turnId);
  assert.equal((await chat(target.id)).activeTurnId, targetMain.turnId);
  workerTab = {
    id: "worker-tab",
    title: "Sign in",
    url: "https://example.test",
    loading: false,
    ownerAgentId: target.id,
    ownerThreadId: first.threadId,
  };
  await writeFile(join(root, "release-FIRST-signin"), "");
  await waitFor("scripted origin blocked autofill", async () => blocked || undefined);
  await send(caller.id, command("inspect-owned", "worker_takeover", { threadId: first.threadId }));
  const inspection = (await fixtureLog("inspect-owned")).result;
  assert.equal(inspection?.success, true, JSON.stringify(inspection));
  const { handle } = z
    .object({ requests: z.tuple([z.strictObject({ handle: z.uuid(), signInBlocked: z.literal(true) })]) })
    .parse(JSON.parse(inspection.contentItems[0]?.text ?? "")).requests[0];
  const args = { threadId: first.threadId, withdraw: { handle, alternateCompletionVerified: true as const } };
  await send(caller.id, command("wrong-owner", "worker_takeover", args), side.id);
  assert.equal((await fixtureLog("wrong-owner")).result?.success, false);
  assert.equal(cancelled, 0);
  await send(caller.id, command("withdraw-owned", "worker_takeover", args));
  assert.equal((await fixtureLog("withdraw-owned")).result?.success, true);
  assert.equal(JSON.parse((await fixtureLog("signin-result")).result?.contentItems[0]?.text ?? "").status, "cancelled");
  assert.equal(cancelled, 1);
  assert.equal((await chat(target.id, first.threadId)).activeTurnId, firstWork.turnId);
  workerTab = undefined;
  await send(caller.id, command("inspect-unowned", "worker_takeover", { threadId: second.threadId }));
  assert.equal((await fixtureLog("inspect-unowned")).result?.success, false);
  assert.equal((await chat(target.id, second.threadId)).activeTurnId, secondWork.turnId);
  report.checks.concurrentProviderSessions = true;

  const queued = await start("queued", "HOLD QUEUED", target.id);
  assert.equal((await task(target.id, queued.threadId))?.state, "queued");
  const closedQueued = await start("closed-queued", "HOLD CLOSED-QUEUED", target.id, side.id);
  const pendingWorkers = () =>
    agents
      .listTasks(caller.id)
      .tasks.find((item) => item.id === side.id)
      ?.awaitedReplies?.map((item) => item.status)
      .sort();
  await waitFor("parent turn ended", async () =>
    (await chat(caller.id, side.id)).activeTurnId === null ? true : undefined,
  );
  assert.deepEqual(pendingWorkers(), ["queued", "running"]);
  assert.equal((await task(target.id, closedQueued.threadId))?.state, "queued");
  await call(AGENT_TASKS_ROUTES.close, 200, token, { agentId: target.id, taskId: closedQueued.threadId });
  const closedDelivery = mailbox.launchedTaskDelivery(closedQueued.threadId)?.delivery;
  assert.equal(closedDelivery?.status, "cancelled");
  assert.equal(mailbox.taskIdForDelivery(closedDelivery?.id ?? ""), closedQueued.threadId);
  assert.ok(!(await chat(target.id)).messages.some(({ text }) => text === "HOLD CLOSED-QUEUED"));
  assert.deepEqual(pendingWorkers(), ["running"]);
  report.checks.queuedCloseIsolated = true;

  const saveConversation = database.persistConversationChanges.bind(database);
  let failedWrite = false;
  database.persistConversationChanges = (input) => {
    if (!failedWrite && input.eventType === "thread.agent-task-result") {
      failedWrite = true;
      throw new Error("Fixture failed the stopped result write.");
    }
    return saveConversation(input);
  };
  assert.equal(await stopStatus("stop-queued", queued.threadId), "stopping");
  assert.ok(failedWrite);
  assert.equal(mailbox.launchedTaskDelivery(queued.threadId)?.delivery.status, "cancelled");
  assert.equal((await task(target.id, queued.threadId))?.queuedMessages.length, 0);
  const queuedOrigin = (await fixtureLog("queued")).turnId;
  const launchResults = async (turnId: string) =>
    (await chat(caller.id)).messages.filter((message) => message.source === "agent" && message.turnId === turnId);
  assert.deepEqual(await launchResults(queuedOrigin), []);
  assert.equal(await stopStatus("retry-queued-result", queued.threadId), "stopped");
  assert.equal(await stopStatus("repeat-queued-stop", queued.threadId), "stopped");
  assert.deepEqual(
    (await launchResults(queuedOrigin)).map(({ text }) => text),
    [sourceText("status.agent.agentTaskStopped")],
  );
  database.persistConversationChanges = saveConversation;
  for (const result of await launchResults(queuedOrigin)) assert.equal(mailbox.getDelivery(result.id), null);
  report.checks.stoppedResultRetry = true;
  assert.equal(await stop("wrong-chat", first.threadId, side.id), false);
  assert.equal(await stop("stop-first", first.threadId), true);
  await waitFor("first interrupted", async () =>
    (await task(target.id, first.threadId))?.outcome === "interrupted" ? true : undefined,
  );
  assert.equal((await chat(target.id, second.threadId)).activeTurnId, secondWork.turnId);
  assert.equal((await chat(target.id)).activeTurnId, targetMain.turnId);
  report.checks.cancellationIsolated = true;

  // Archive the originating side chat before the target finishes. Its answer still belongs there.
  await waitFor("side caller idle", async () =>
    (await chat(caller.id, side.id)).activeTurnId === null ? true : undefined,
  );
  await call(AGENT_TASKS_ROUTES.close, 200, token, { agentId: caller.id, taskId: side.id });
  await writeFile(join(root, "release-SECOND"), "");
  const otherResult = await resultIn("RESULT SECOND", side.id);
  assert.equal(otherResult.senderAgentId, target.id);
  assert.equal(mailbox.getDelivery(otherResult.id), null);
  assert.ok(!mailbox.awaitedThreadRequests().some((request) => request.taskId === side.id));
  report.checks.parentTracksWorkers = true;
  assert.ok(!(await chat(caller.id)).messages.some(({ text }) => text === "RESULT SECOND"));
  assert.ok(!(await chat(target.id)).messages.some(({ text }) => text.includes("HOLD SECOND")));
  report.checks.exactArchivedSideChat = side.id;

  const beforeDenied = await targetTaskIds();
  for (const level of ["none", "view"] as const) {
    await access(level);
    await send(
      caller.id,
      command(level, "start_agent_task", { brief: "HOLD DENIED", agentId: target.id, ...selection }),
    );
    assert.equal((await fixtureLog(level)).result?.success, false);
    assert.deepEqual(await targetTaskIds(), beforeDenied);
  }
  report.checks.joinedMemberPermissions = true;

  const legacyStart = async (tag: string, brief: string) => {
    await send(caller.id, command(tag, "start_task", { title: "Legacy task", brief }));
    const reply = (await fixtureLog(tag)).result;
    assert.equal(reply?.success, true);
    return z.object({ taskId: z.string() }).parse(JSON.parse(reply?.contentItems[0]?.text ?? "")).taskId;
  };
  await legacyStart(
    "legacy-parent",
    command("legacy-child", "start_task", {
      title: "Nested legacy task",
      brief: command("legacy-denied", "start_agent_task", { brief: "HOLD DENIED", agentId: target.id }),
    }),
  );
  assert.equal((await fixtureLog("legacy-child")).result?.success, true);
  assert.equal((await fixtureLog("legacy-denied")).result?.success, false);
  assert.deepEqual(await targetTaskIds(), beforeDenied);
  await legacyStart("legacy-remote", command("legacy-workflows", "list_workflows", {}));
  assert.match((await fixtureLog("legacy-workflows")).result?.contentItems[0]?.text ?? "", /cannot read workflows/);
  report.checks.legacyRequesterPermissions = true;
  await access("chat");

  const externalToolRefusal = /Use this tool in a Pokebots agent chat or side thread/;
  await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: target.id },
      recipientAgentIds: [caller.id],
      expectsReply: false,
      messagingReturn: {
        linkId: "external-fixture",
        authorId: "external-user",
        authorName: "External user",
        platformMessageId: "external-message",
      },
      text: command("external-parent", "start_task", {
        title: "External legacy task",
        brief: command("external-child", "start_task", {
          title: "Nested external legacy task",
          brief: command("external-denied", "start_agent_task", { brief: "HOLD EXTERNAL-DENIED", agentId: target.id }),
        }),
      }),
    }),
  );
  await send(caller.id, "Dispatch the queued external fixture.");
  assert.equal((await fixtureLog("external-parent")).result?.success, true);
  assert.equal((await fixtureLog("external-child")).result?.success, true);
  const externalDenied = (await fixtureLog("external-denied")).result;
  assert.equal(externalDenied?.success, false);
  assert.match(externalDenied?.contentItems[0]?.text ?? "", externalToolRefusal);
  await legacyStart(
    "local-legacy",
    command("local-allowed", "start_agent_task", { brief: "RUN LOCAL-ALLOWED", agentId: target.id }),
  );
  assert.equal((await fixtureLog("local-allowed")).result?.success, true);
  await fixtureLog("LOCAL-ALLOWED");
  report.checks.externalLegacyProvenance = true;

  const waitForBackground = (threadId: string) =>
    waitFor("background work without an active turn", async () => {
      const snapshot = await chat(target.id, threadId);
      return snapshot.activeTurnId === null &&
        snapshot.messages.some(({ subagents }) => subagents?.some(({ status }) => status === "running"))
        ? true
        : undefined;
    });
  const background = await start("background", "BACKGROUND BACKGROUND", target.id);
  await waitForBackground(background.threadId);
  const backgroundRequest = (await fixtureLog("background")).turnId;
  assert.deepEqual(await launchResults(backgroundRequest), []);
  await writeFile(join(root, "release-BACKGROUND"), "");
  const backgroundResult = await resultIn("RESULT BACKGROUND");
  assert.equal(backgroundResult.turnId, backgroundRequest);
  assert.equal(backgroundResult.senderAgentId, target.id);
  assert.equal((await launchResults(backgroundRequest)).length, 1);
  assert.equal(await stop("stop-completed-background", background.threadId), false);
  assert.deepEqual(
    (await launchResults(backgroundRequest)).map(({ text }) => text),
    ["RESULT BACKGROUND"],
  );
  assert.match((await fixtureLog("BACKGROUND-TOOLS")).result?.contentItems[0]?.text ?? "", /cannot read workflows/);
  report.checks.backgroundFinalResult = true;

  await writeFile(join(root, "release-BACKGROUND-FAST"), "");
  await start("background-fast", "BACKGROUND BACKGROUND-FAST", target.id);
  const fastResult = await resultIn("RESULT BACKGROUND-FAST");
  assert.equal(fastResult.turnId, (await fixtureLog("background-fast")).turnId);
  report.checks.fastBackgroundFinalResult = true;

  const backgroundStop = await start("background-stop", "BACKGROUND BACKGROUND-STOP", target.id);
  await waitForBackground(backgroundStop.threadId);
  assert.equal(await stopStatus("stop-background", backgroundStop.threadId), "stopping");
  assert.equal((await fixtureLog("BACKGROUND-STOP-STOPPED")).threadId, (await fixtureLog("BACKGROUND-STOP")).threadId);
  const backgroundStopRequest = (await fixtureLog("background-stop")).turnId;
  await waitFor("the stopped background result", async () =>
    (await launchResults(backgroundStopRequest)).find(
      ({ text }) => text === sourceText("status.agent.agentTaskStopped"),
    ),
  );
  assert.deepEqual(
    (await launchResults(backgroundStopRequest)).map(({ text }) => text),
    [sourceText("status.agent.agentTaskStopped")],
  );
  assert.equal((await chat(target.id)).activeTurnId, targetMain.turnId);
  report.checks.backgroundCancellationIsolated = true;

  const activeBackground = await start("active-background", "BACKGROUND BACKGROUND-ACTIVE", target.id);
  await waitForBackground(activeBackground.threadId);
  await writeFile(join(root, "release-BACKGROUND-ACTIVE"), "");
  const activeReport = await fixtureLog("BACKGROUND-ACTIVE-REPORT");
  await waitFor("provider report runs", async () =>
    (await chat(target.id, activeBackground.threadId)).activeTurnId === activeReport.turnId ? true : undefined,
  );
  assert.equal(await stopStatus("stop-active-background", activeBackground.threadId), "stopping");
  await fixtureLog("BACKGROUND-ACTIVE-UNSUBSCRIBE");
  assert.ok(
    (await fixtureEntries()).some(
      ({ tag, turnId, threadId }) =>
        tag === "INTERRUPT" && turnId === activeReport.turnId && threadId === activeReport.threadId,
    ),
  );
  const activeOrigin = (await fixtureLog("active-background")).turnId;
  assert.deepEqual(await launchResults(activeOrigin), []);
  assert.equal(await stopStatus("repeat-active-background", activeBackground.threadId), "stopping");
  await writeFile(join(root, "unload-BACKGROUND-ACTIVE"), "");
  await waitFor("the active background stop result", async () =>
    (await launchResults(activeOrigin)).find(({ text }) => text === sourceText("status.agent.agentTaskStopped")),
  );
  assert.equal((await launchResults(activeOrigin)).length, 1);
  assert.equal((await chat(target.id)).activeTurnId, targetMain.turnId);
  report.checks.backgroundStopWaitsForUnload = true;

  const saveMailbox = database.applyMailboxChanges.bind(database);
  let writes = 0;
  database.applyMailboxChanges = (...args) => {
    if (args[3] === "mailbox.agent-task-result" && ++writes === 1) throw new Error("Fixture failed the wake-up write.");
    return saveMailbox(...args);
  };
  const failed = await start("failed", "FAIL FAILED", target.id);
  const failedResult = await resultIn(sourceText("status.agent.agentTaskFailed"));
  database.applyMailboxChanges = saveMailbox;
  assert.equal(writes, 2);
  assert.equal(failedResult.turnId, (await fixtureLog("failed")).turnId);
  assert.equal((await launchResults(failedResult.turnId ?? "")).length, 1);
  report.checks.atomicResultRetry = true;
  await waitFor("the parent to process a failure", async () =>
    mailbox.getDelivery(failedResult.id)?.delivery.status === "completed" ? true : undefined,
  );
  assert.equal((await task(target.id, failed.threadId))?.outcome, "failed");
  report.checks.reasonlessFailure = true;

  const planHolder = await start("plan-holder", "HOLD PLAN-HOLDER");
  const planHolderWork = await fixtureLog("PLAN-HOLDER");
  const plan = await start("plan", "PLAN PLAN");
  const plannedTurnRequest = (await fixtureLog("plan")).turnId;
  const plannedTurn = await fixtureLog("PLAN");
  let resumedPlan = false;
  agents.on("event", (event) => {
    if (event.type !== "agent-task-conversation" || event.taskId !== plan.threadId) return;
    if (event.snapshot.messages.some(({ id }) => id === `${plannedTurn.turnId}:plan-continuation`)) taskLimit = 1;
    const active = event.snapshot.activeTurnId;
    if (active && active !== plannedTurn.turnId) resumedPlan = true;
  });
  await writeFile(join(root, "release-PLAN"), "");
  await waitFor("plan continuation held between turns", async () =>
    taskLimit === 1 && (await chat(caller.id, plan.threadId)).activeTurnId === null ? true : undefined,
  );
  assert.equal(await stop("stop-plan", plan.threadId), true);
  const stoppedPlan = await waitFor("plan stop result", async () =>
    (await launchResults(plannedTurnRequest)).find(({ text }) => text === sourceText("status.agent.agentTaskStopped")),
  );
  assert.equal(stoppedPlan.senderAgentId, caller.id);
  assert.equal((await chat(caller.id, planHolder.threadId)).activeTurnId, planHolderWork.turnId);
  assert.equal(mailbox.launchedTaskDelivery(plan.threadId)?.delivery.status, "cancelled");
  taskLimit = 2;
  await writeFile(join(root, "release-PLAN-HOLDER"), "");
  await resultIn("RESULT PLAN-HOLDER");
  assert.equal((await chat(caller.id, plan.threadId)).activeTurnId, null);
  assert.equal(resumedPlan, false);
  report.checks.queuedPlanCancellation = true;

  await writeFile(holdNextThread, "PRESTART-THREAD");
  const prestart = await start("prestart", "RUN PRESTART", target.id);
  await fixtureLog("PRESTART-THREAD");
  assert.equal(await stopStatus("stop-prestart", prestart.threadId), "stopping");
  await writeFile(join(root, "release-PRESTART-THREAD"), "");
  await waitFor("the pre-start cancellation", async () =>
    mailbox.launchedTaskDelivery(prestart.threadId)?.delivery.status === "cancelled" ? true : undefined,
  );
  assert.ok(!(await fixtureEntries()).some(({ tag }) => tag === "PRESTART"));
  report.checks.stopBeforeSubmission = true;

  const unconfirmed = new Set<string>();
  agents.on("failure", ({ code, agentId }) => {
    if (code === "delivery_start_unconfirmed" && agentId) unconfirmed.add(agentId);
  });
  const late = await start("late", "LATE LATE", target.id);
  const lateWork = await fixtureLog("LATE");
  await waitFor("the provider start timeout", async () => (unconfirmed.has(target.id) ? true : undefined));
  assert.equal(mailbox.launchedTaskDelivery(late.threadId)?.delivery.status, "starting");
  assert.equal(await stopStatus("stop-late", late.threadId), "stopping");
  await writeFile(join(root, "release-LATE"), "");
  await waitFor("the interrupted late launch", async () =>
    mailbox.launchedTaskDelivery(late.threadId)?.delivery.status === "interrupted" ? true : undefined,
  );
  const interrupts = (await fixtureEntries()).filter(
    ({ tag, threadId }) => tag === "INTERRUPT" && threadId === lateWork.threadId,
  );
  assert.deepEqual(
    interrupts.map(({ turnId }) => turnId),
    [lateWork.turnId],
  );
  const lateOrigin = (await fixtureLog("late")).turnId;
  await waitFor("the late launch stop result", async () =>
    (await launchResults(lateOrigin)).find(({ text }) => text === sourceText("status.agent.agentTaskStopped")),
  );
  assert.equal((await chat(target.id)).activeTurnId, targetMain.turnId);
  report.checks.lateStartCancellation = true;

  await writeFile(holdNextThread, "POLICY-THREAD");
  await start("policy", "RUN POLICY", target.id);
  await fixtureLog("POLICY-THREAD");
  autoApproving.add(target.id);
  await writeFile(join(root, "release-POLICY-THREAD"), "");
  const policyResult = await resultIn(sourceText("error.team.agentNotFound"));
  assert.equal(policyResult.turnId, (await fixtureLog("policy")).turnId);
  autoApproving.delete(target.id);
  report.checks.changedEligibilityReported = true;

  await writeFile(holdNextThread, "SANDBOX-THREAD");
  await start("sandbox", "RUN SANDBOX", target.id);
  await fixtureLog("SANDBOX-THREAD");
  await runCauseEffect(agents.updateAgent({ agentId: target.id, access: "workspace" }));
  await writeFile(join(root, "release-SANDBOX-THREAD"), "");
  assert.equal((await fixtureLog("SANDBOX")).sandbox, "workspaceWrite");
  await resultIn("RESULT SANDBOX");
  report.checks.currentSandboxPolicy = true;
  const beforeSwitch = await targetTaskIds();
  await send(
    caller.id,
    command("workspace-switch", "start_agent_task", {
      agentId: target.id,
      brief: "RUN INVALID",
      provider: "opencode",
      model: acpTarget.model,
    }),
  );
  const denied = (await fixtureLog("workspace-switch")).result;
  assert.equal(denied?.success, false);
  assert.ok(
    denied?.contentItems[0]?.text.includes(sourceText("error.agent.threadProviderNeedsMoreAccess")),
    JSON.stringify(denied),
  );
  assert.deepEqual(await targetTaskIds(), beforeSwitch);
  report.checks.workspaceSwitchDenied = true;

  const empty = await start("empty-acp", "EMPTY-ACP", acpTarget.id);
  const emptyReason = sourceText("error.provider.opencodeNoAnswer");
  const emptyResult = await resultIn(emptyReason);
  assert.equal(emptyResult.turnId, (await fixtureLog("empty-acp")).turnId);
  assert.equal(mailbox.launchedTaskDelivery(empty.threadId)?.delivery.status, "failed");
  assert.equal(mailbox.launchedTaskDelivery(empty.threadId)?.delivery.error, emptyReason);
  assert.equal((await task(acpTarget.id, empty.threadId))?.outcome, "failed");
  const notice = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: caller.id },
      recipientAgentIds: [acpTarget.id],
      text: "EMPTY-ACP: ordinary no-reply notice",
      expectsReply: false,
    }),
  );
  await send(acpTarget.id, "Dispatch the queued notice.");
  await waitFor("the empty no-reply notice completes", async () =>
    mailbox.deliveryForMessage(notice.messageId, acpTarget.id)?.delivery.status === "completed" ? true : undefined,
  );
  report.checks.acpEmptyLaunchFails = true;

  const backgroundHandoff = await start("background-handoff", "BACKGROUND BACKGROUND-HANDOFF", target.id);
  await waitForBackground(backgroundHandoff.threadId);

  await runCauseEffect(agents.updateAgent({ agentId: caller.id, computerUse: false }));
  await send(caller.id, command("host-limit", "start_agent_task", { brief: "HOLD DENIED", agentId: target.id }));
  assert.equal((await fixtureLog("host-limit")).result?.success, false);
  report.checks.hostPermissionLimit = true;

  const legacyId = await legacyStart("legacy", "RUN LEGACY");
  await waitFor("legacy task result", async () =>
    (await chat(caller.id, legacyId)).messages.find(({ text }) => text === "RESULT LEGACY"),
  );
  assert.ok(!(await chat(caller.id)).messages.some(({ text }) => text === "RESULT LEGACY"));
  report.checks.legacyResultStaysInTask = true;

  await writeFile(join(root, "release-TARGET-MAIN"), "");
  await waitFor("target main idle", async () => ((await chat(target.id)).activeTurnId === null ? true : undefined));
  let handoffLimitReached = false;
  agents.on("event", (event) => {
    if (event.type === "usage-limit-reached") handoffLimitReached = true;
  });
  await writeFile(join(root, "release-BACKGROUND-HANDOFF"), "");
  await fixtureLog("BACKGROUND-HANDOFF-HISTORY");
  assert.equal(await stopStatus("stop-background-handoff", backgroundHandoff.threadId), "stopping");
  await fixtureLog("BACKGROUND-HANDOFF-UNSUBSCRIBE");
  const handoffOrigin = (await fixtureLog("background-handoff")).turnId;
  assert.deepEqual(await launchResults(handoffOrigin), []);
  await writeFile(join(root, "history-BACKGROUND-HANDOFF"), "");
  await waitFor("the report handoff settles", async () => (handoffLimitReached ? true : undefined));
  assert.equal(mailbox.launchedTaskDelivery(backgroundHandoff.threadId)?.delivery.status, "completed");
  await writeFile(join(root, "unload-BACKGROUND-HANDOFF"), "");
  await waitFor("the handoff stop result", async () =>
    (await launchResults(handoffOrigin)).find(({ text }) => text === sourceText("status.agent.agentTaskStopped")),
  );
  assert.equal(mailbox.launchedTaskDelivery(backgroundHandoff.threadId)?.delivery.status, "cancelled");
  assert.equal((await launchResults(handoffOrigin)).length, 1);
  assert.equal((await fixtureEntries()).filter(({ tag }) => tag === "BACKGROUND-HANDOFF").length, 1);
  report.checks.backgroundHandoffCancellation = true;
  const codingAgent = await create("Coding");
  const memberId = team.listMembers().find(({ username }) => username === member.username)?.id;
  assert.ok(memberId);
  codingMemberId = memberId;
  const started = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, {
    agentId: codingAgent.id,
    text: "RUN CODING-FIXTURE",
  });
  assert.ok(isAgentTask(started));
  await fixtureLog("CODING-FIXTURE");
  const jobs = join(codingAgent.workspacePath, ".openbot", "coding-jobs");
  await mkdir(jobs, { recursive: true });
  // A paused registration on disk with no account port in this host process.
  await writeFile(
    join(jobs, `${started.id}.json`),
    JSON.stringify({
      taskId: started.id,
      repository: "example/project",
      task: "Fixture task",
      context: codingContext,
      machine: codingMachineId,
      phase: "paused",
      accountScoped: true,
      creatorMemberId: codingMemberId,
    }),
  );
  const message = {
    agentId: codingAgent.id,
    taskId: started.id,
    clientMessageId: "resume-once",
    text: "RUN CODING-RESUMED",
  };
  const refused = await call(AGENT_TASKS_ROUTES.send, 500, ownerToken, message);
  assert.deepEqual(refused, { error: sourceText("error.backend.codingJobResumeFailed") });
  assert.deepEqual(codingRequests, []);
  const [resumeReceipt, retryReceipt] = await Promise.all([
    call(AGENT_TASKS_ROUTES.send, 202, token, message),
    call(AGENT_TASKS_ROUTES.send, 202, token, message),
  ]);
  assert.deepEqual(resumeReceipt, retryReceipt);
  assert.deepEqual(codingRequests, ["/machines/start", `/machines/${codingMachineId}/bash`]);
  await fixtureLog("CODING-RESUMED");
  assert.equal((await chat(codingAgent.id, started.id)).messages.filter(({ text }) => text === message.text).length, 1);
  report.checks.scopedCodingTaskMessageRetries = true;
  codingMemberId = undefined;
  await send(codingAgent.id, command("scoped-computer-revoked", "computer_list", {}), started.id);
  const deniedTool = (await fixtureLog("scoped-computer-revoked")).result;
  assert.equal(deniedTool?.success, false);
  assert.match(deniedTool?.contentItems[0]?.text ?? "", /could not resume this coding job/);
  assert.deepEqual(codingRequests, ["/machines/start", `/machines/${codingMachineId}/bash`]);
  report.checks.scopedCodingToolsNeverUseHostKey = true;
  codingMemberId = memberId;
  const keyAgent = await create("ComputerKey");
  await send(keyAgent.id, command("member-computer-list", "computer_list", {}));
  assert.equal((await fixtureLog("member-computer-list")).result?.success, true);
  codingMemberAdministers = true;
  await send(keyAgent.id, command("admin-computer-list", "computer_list", {}));
  assert.equal((await fixtureLog("admin-computer-list")).result?.success, true);
  assert.deepEqual(listedWith, ["Bearer scoped-fixture", "Bearer host-fixture-key"]);
  report.checks.computerKeyForAdminsAccountForMembers = true;

  const activityAgent = await create("Activity");
  const activityTask = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, {
    agentId: activityAgent.id,
    text: "ACTIVITY SIDE-ACTIVITY",
  });
  assert.ok(isAgentTask(activityTask));
  const readActivityTask = async () =>
    (await tasks(activityAgent.id, ownerToken)).find(({ id }) => id === activityTask.id);
  const waitForActivity = (activity: "thinking" | "testing" | "working") =>
    waitFor(`side task activity ${activity}`, async () => {
      const current = await readActivityTask();
      return current?.activity === activity ? current : undefined;
    });
  const thinking = await waitForActivity("thinking");
  assert.ok(thinking.activeTurnId);
  assert.equal(thinking.progress, null);
  await writeFile(join(root, "release-SIDE-ACTIVITY-test"), "");
  const testing = await waitForActivity("testing");
  assert.equal(testing.activeTurnId, thinking.activeTurnId);
  await writeFile(join(root, "release-SIDE-ACTIVITY-review"), "");
  assert.equal((await waitForActivity("working")).activeTurnId, thinking.activeTurnId);
  await writeFile(join(root, "release-SIDE-ACTIVITY"), "");
  const finished = await waitFor("the activity task to finish", async () => {
    const current = await readActivityTask();
    return current?.outcome === "completed" && current.activeTurnId === null ? current : undefined;
  });
  assert.equal(finished.activity, undefined);
  assert.equal(finished.progress, null);
  report.checks.sideTaskActivityFollowsProviderWork = true;

  const startHeld = async (tag: string) => {
    const started = await call(AGENT_TASKS_ROUTES.start, 200, token, { agentId: target.id, text: `HOLD ${tag}` });
    assert.ok(isAgentTask(started));
    await fixtureLog(tag);
    return started.id;
  };
  const siblingId = await startHeld("MODEL-SIBLING");
  const switchingId = await startHeld("MODEL-CURRENT");
  const update = { agentId: target.id, taskId: switchingId };
  const pick = { provider: "codex", model: "gpt-6.3-astra", reasoningEffort: "xhigh" };
  const setRuntime = (choice: TeamProtocolV2Json, status = 200) =>
    call(AGENT_THREAD_PENDING_RUNTIME_ROUTES.update, status, token, choice);
  const runtimes = async (taskId: string) => {
    const body = { agentId: target.id };
    const [active, pending, list] = await Promise.all([
      call(AGENT_THREAD_RUNTIME_ROUTES.list, 200, token, body),
      call(AGENT_THREAD_PENDING_RUNTIME_ROUTES.list, 200, token, body),
      call(AGENT_TASKS_ROUTES.list, 200, token, body),
    ]);
    assert.ok(isAgentTasksSnapshot(list) && isAgentThreadRuntimes(active));
    return withPendingThreadRuntimes(withAgentThreadRuntimes(list, active), pending).tasks.find(
      (task) => task.id === taskId,
    );
  };
  const originalTurn = (await runtimes(switchingId))?.activeTurnId;
  assert.ok(originalTurn);
  await call(AGENT_THREAD_RUNTIME_ROUTES.update, 409, token, { ...update, ...pick });
  await access("view");
  await setRuntime({ ...update, ...pick }, 403);
  await access("chat");
  await setRuntime({ ...update, ...pick, model: "fixture-unavailable-model" }, 409);
  await setRuntime({ ...update, ...pick, reasoningEffort: "low" });
  await setRuntime({ ...update, reasoningEffort: "xhigh" });
  assert.deepEqual((await runtimes(switchingId))?.pendingRuntime, pick);
  assert.equal((await runtimes(switchingId))?.activeTurnId, originalTurn);
  assert.equal((await runtimes(siblingId))?.pendingRuntime, undefined);
  const persistedChoice = database.connection
    .prepare("SELECT pending_runtime FROM projection_agent_threads WHERE thread_id = ?")
    .get(switchingId);
  assert.deepEqual(JSON.parse(String(persistedChoice?.pending_runtime)), pick);

  await setRuntime({ ...update, cancelPending: true });
  assert.equal((await runtimes(switchingId))?.pendingRuntime, undefined);
  await setRuntime({ ...update, ...pick });
  await send(target.id, "HOLD MODEL-NEXT", switchingId);
  assert.ok(!(await fixtureEntries()).some((entry) => entry.tag === "MODEL-NEXT"));
  await writeFile(join(root, "release-MODEL-CURRENT"), "");
  const next = await fixtureLog("MODEL-NEXT");
  assert.equal(next.model, pick.model);
  assert.equal(next.effort, pick.reasoningEffort);
  assert.deepEqual((await runtimes(switchingId))?.runtime, pick);
  assert.ok((await runtimes(siblingId))?.activeTurnId);
  assert.equal(store.get(target.id)?.model, target.model);

  await setRuntime({ ...update, inherit: true });
  assert.equal((await runtimes(switchingId))?.pendingRuntime, null);
  await setRuntime({ ...update, cancelPending: true });
  assert.deepEqual((await runtimes(switchingId))?.runtime, pick);
  await setRuntime({ ...update, inherit: true });
  await send(target.id, "RUN MODEL-INHERITED", switchingId);
  await writeFile(join(root, "release-MODEL-NEXT"), "");
  assert.equal((await fixtureLog("MODEL-INHERITED")).model, target.model);
  assert.equal((await runtimes(switchingId))?.runtime, null);
  assert.equal((await runtimes(switchingId))?.pendingRuntime, undefined);
  await writeFile(join(root, "release-MODEL-SIBLING"), "");
  report.checks.queuedThreadRuntimeAppliesBeforeNextMessage = true;
  report.checks.queuedThreadRuntimeSupportsReplacementCancellationAndInheritance = true;
  report.checks.queuedThreadRuntimeKeepsSiblingAndMainModelAndOldApiBehavior = true;

  await runCauseEffect(agents.updateAgent({ agentId: target.id, access: "full" }));
  const handoffId = await startHeld("MODEL-HANDOFF");
  const thread = (await task(target.id, handoffId))?.threadId;
  assert.ok(thread);
  assert.ok(database.activeProviderSession(thread, "codex"));
  await setRuntime({ agentId: target.id, taskId: handoffId, provider: "opencode", model: "opencode/big-pickle" });
  await send(target.id, "Continue this thread on the new provider.", handoffId);
  await writeFile(join(root, "release-MODEL-HANDOFF"), "");
  const received = await fixtureLog("MODEL-HANDOFF-RECEIVED");
  assert.equal(received.model, "opencode/big-pickle");
  assert.ok(received.text?.includes("Continue this thread on the new provider."));
  await waitFor("the handoff delivery to finish", async () => {
    const current = await task(target.id, handoffId);
    return current?.state === "idle" && current.outcome === "completed" ? current : undefined;
  });
  assert.equal(database.activeProviderSession(thread, "codex"), null);
  assert.ok(database.activeProviderSession(thread, "opencode"));
  report.checks.queuedThreadRuntimeHandsOffToAnotherProvider = true;

  // Switching an agent's provider while a task runs queues the change, applies it immediately to new
  // threads, supports undo while busy, and finishes the handover without dropping the new thread's session.
  const pendingBot = await create("PendingModelBot");
  await runCauseEffect(agents.updateAgent({ agentId: pendingBot.id, access: "full" }));
  const heldPendingTask = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, {
    agentId: pendingBot.id,
    text: "HOLD AGENT-PENDING-RUNNING",
  });
  assert.ok(isAgentTask(heldPendingTask));
  await fixtureLog("AGENT-PENDING-RUNNING");
  assert.ok(database.activeProviderSession(heldPendingTask.threadId, "codex"));
  await call(AGENT_PENDING_RUNTIME_ROUTES.update, 200, ownerToken, {
    agentId: pendingBot.id,
    provider: "opencode",
    model: "opencode/big-pickle",
  });
  assert.equal(store.get(pendingBot.id)?.provider, "codex");
  assert.equal(store.get(pendingBot.id)?.pendingRuntime?.provider, "opencode");
  assert.equal(store.get(pendingBot.id)?.pendingRuntime?.model, "opencode/big-pickle");
  // Undo while busy clears pendingRuntime without disturbing the running task.
  await call(AGENT_PENDING_RUNTIME_ROUTES.update, 200, ownerToken, {
    agentId: pendingBot.id,
    provider: pendingBot.provider,
    model: pendingBot.model,
    reasoningEffort: pendingBot.reasoningEffort,
  });
  assert.equal(store.get(pendingBot.id)?.pendingRuntime, undefined);
  // Queue the switch again and start a new thread while the first task is still held on codex.
  await call(AGENT_PENDING_RUNTIME_ROUTES.update, 200, ownerToken, {
    agentId: pendingBot.id,
    provider: "opencode",
    model: "opencode/big-pickle",
  });
  const freshQueuedTask = await call(AGENT_TASKS_ROUTES.start, 200, ownerToken, {
    agentId: pendingBot.id,
    text: "Start new thread on queued agent provider.",
  });
  assert.ok(isAgentTask(freshQueuedTask));
  const newThreadLog = await fixtureLog("QUEUED-AGENT-NEW-THREAD");
  assert.equal(newThreadLog.model, "opencode/big-pickle");
  await waitFor("the new thread on queued agent provider to finish", async () => {
    const current = (await tasks(pendingBot.id, ownerToken)).find((item) => item.id === freshQueuedTask.id);
    return current?.state === "idle" && current.outcome === "completed" ? current : undefined;
  });
  assert.ok(database.activeProviderSession(freshQueuedTask.threadId, "opencode"));
  // Release the running task: the agent finishes switching and preserves the new thread's opencode session.
  await writeFile(join(root, "release-AGENT-PENDING-RUNNING"), "");
  await waitFor("the queued agent provider change to apply after running work finishes", async () => {
    const current = store.get(pendingBot.id);
    return current?.provider === "opencode" && current.pendingRuntime === undefined ? current : undefined;
  });
  assert.equal(database.activeProviderSession(heldPendingTask.threadId, "codex"), null);
  assert.ok(database.activeProviderSession(freshQueuedTask.threadId, "opencode"));
  report.checks.queuedAgentRuntimeAppliesToNewThreadsAndFinishesCleanly = true;

  // An action that a bot proposed for another person of a shared room: the owner's card, the task, its result.
  const roomOwner = { id: "test-owner", name: "Owner" };
  const roomId = `channel-${crypto.randomUUID()}`;
  const roomBot = await create("Roombot");
  const cards: AgentApproval[] = [];
  agents.on("event", (event) => {
    if (event.type === "approval") cards.push(event.approval);
  });
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: "room-create",
        channelId: roomId,
        draft: {
          name: "room",
          title: "Room",
          instructions: "",
          members: [{ agentId: roomBot.id }],
          leadAgentId: roomBot.id,
        },
      },
      roomOwner,
    ),
  );
  await runCauseEffect(
    agents.channels.setBridge(roomId, () => ({
      roomId: "r_fixture",
      roomName: "Room",
      servers: [],
      paused: false,
      key: "fixture",
      startAfter: 0,
      sentAfter: 0,
      room: {
        role: "owner",
        me: { id: "me", name: "Owner", tag: "" },
        settings: SHARED_ROOM_DEFAULT_SETTINGS,
        people: [],
        connection: "ok",
        features: [],
        joinedThrough: 0,
      },
    })),
  );
  const roomTexts = () => agents.channels.store.messages(roomId).map((entry) => entry.message.text);
  const { proposals } = agents.channels.shared;
  assert.ok(proposals);
  const propose = async (tag: string) => {
    const proposal = proposals.propose(roomId, roomBot, { kind: "person", person: "Guest" }, `RUN ${tag}`);
    assert.ok(proposal);
    const count = cards.length;
    const done = Effect.runPromise(proposal);
    const card = await waitFor("the action card", async () => cards[count]);
    assert.equal(card.command, `RUN ${tag}`);
    assert.ok(!(await fixtureEntries()).some((entry) => entry.tag === tag), "The action ran before the approval.");
    return { card, done };
  };
  const roomAction = await propose("ROOM-ACTION");
  await runCauseEffect(agents.respondToApproval({ requestId: roomAction.card.requestId, decision: "accept" }));
  await roomAction.done;
  const ran = await fixtureLog("ROOM-ACTION");
  assert.ok(ran.text?.includes("The owner of this server approved the one action below."));
  assert.ok(ran.text && !ran.text.includes("Guest"), "The task names nothing of the room.");
  const resultCard = await waitFor("the result card", async () =>
    cards.find((card) => sharedRoomApproval(card) === "result"),
  );
  assert.equal(resultCard.command, "RESULT ROOM-ACTION");
  assert.ok(!roomTexts().includes("RESULT ROOM-ACTION"));
  // Another member of the server can use the agent, and does not see the action or its result.
  await call(AGENT_ACCESS_ROUTES.set, 200, ownerToken, {
    revision: revision++,
    everyone: { [caller.id]: "chat", [target.id]: "chat", [acpTarget.id]: "chat", [roomBot.id]: "chat" },
    roles: [],
  });
  const listed = async (reader: string) => {
    const snapshot = await call(AGENT_TASKS_ROUTES.list, 200, reader, { agentId: roomBot.id });
    assert.ok(isAgentTasksSnapshot(snapshot));
    return snapshot.tasks;
  };
  const [ownerTask, ...others] = await listed(ownerToken);
  assert.ok(ownerTask && others.length === 0);
  assert.deepEqual(await listed(token), []);
  const named = { agentId: roomBot.id, taskId: ownerTask.id };
  await call(AGENT_TASKS_ROUTES.read, 200, ownerToken, named);
  for (const route of [AGENT_TASKS_ROUTES.read, AGENT_TASKS_ROUTES.stop, AGENT_TASKS_ROUTES.reopen])
    await call(route, 404, token, named);
  await call(AGENT_TASKS_ROUTES.send, 404, token, { ...named, text: "What was the result?" });
  assert.ok(agents.channels.store.ownerThread(ownerTask.threadId));
  // The answers that name no thread in the request do not have it either.
  const secret = "RESULT ROOM-ACTION";
  const find = (reader: string) =>
    call(THREAD_MESSAGE_SEARCH_ROUTES.search, 200, reader, { query: secret, agentId: null, cursor: null });
  const total = z.object({ total: z.number(), results: z.array(z.unknown()) });
  assert.equal(total.parse(await find(ownerToken)).total, 1);
  assert.deepEqual(total.parse(await find(token)), { total: 0, results: [] });
  const conversation = await call(AGENT_TASKS_ROUTES.read, 200, ownerToken, named);
  assert.ok(isConversationSnapshot(conversation));
  const result = conversation.messages.find(({ text }) => text === secret);
  assert.ok(result);
  await call(MESSAGE_PINS_ROUTES.set, 200, ownerToken, { ...named, messageId: result.id, pinned: true });
  const pins = async (reader: string) =>
    JSON.stringify(await call(MESSAGE_PINS_ROUTES.list, 200, reader, { agentId: roomBot.id }));
  assert.ok((await pins(ownerToken)).includes(secret));
  assert.ok(!(await pins(token)).includes(secret));
  // The agent does not read it for a member who asks in the main chat, by words or by id.
  const asks: [string, Record<string, string>][] = [
    ["HISTORY-WORDS", { query: secret }],
    ["HISTORY-LIST", {}],
    ["HISTORY-ID", { taskId: ownerTask.id }],
  ];
  for (const [tag, args] of asks) {
    await send(roomBot.id, command(tag, "history_search", args));
    const answer = (await fixtureLog(tag)).result;
    assert.equal(answer?.success, tag !== "HISTORY-ID", tag);
    // The search finds the question itself in this chat, and no other text of the session.
    assert.ok(!JSON.stringify(answer).includes(ownerTask.id) || tag === "HISTORY-WORDS", tag);
    assert.ok(!JSON.stringify(answer).includes("RUN ROOM-ACTION"), tag);
  }
  // A branch of it, and a task that an approved action starts, are for the owner only too.
  const branch = await runCauseEffect(
    agents.branchTask(
      { agentId: roomBot.id, taskId: ownerTask.id, messageId: result.id, requestId: "room-branch" },
      roomOwner.id,
    ),
  );
  assert.ok(branch);
  const approve = async (action: string) => {
    const nested = proposals.propose(roomId, roomBot, { kind: "person", person: "Guest" }, action);
    assert.ok(nested);
    const count = cards.length;
    const done = Effect.runPromise(nested);
    const card = await waitFor("the nested action card", async () =>
      cards.slice(count).find((item) => item.command === action),
    );
    await runCauseEffect(agents.respondToApproval({ requestId: card.requestId, decision: "accept" }));
    await done;
  };
  await approve(command("ROOM-PARENT", "start_task", { title: "Child", brief: "RUN ROOM-CHILD" }));
  await fixtureLog("ROOM-CHILD");
  assert.equal((await listed(ownerToken)).length, 4);
  assert.deepEqual(await listed(token), []);
  // It can message a teammate in a new thread for the owner only, and not in a chat that members read.
  const request = { recipientAgentIds: [target.id], text: "RUN ROOM-TEAMMATE" };
  await approve(command("ROOM-MESSAGE", "send_message", request));
  assert.equal((await fixtureLog("ROOM-MESSAGE")).result?.success, false);
  await approve(command("ROOM-THREAD", "send_message", { ...request, newThread: true }));
  assert.equal((await fixtureLog("ROOM-THREAD")).result?.success, true);
  await fixtureLog("ROOM-TEAMMATE");
  const teammate = (await tasks(target.id, ownerToken)).filter(({ id }) => id.startsWith("openbot-thread-owner-"));
  assert.equal(teammate.length, 1);
  assert.ok(!(await tasks(target.id)).some(({ id }) => id === teammate[0]?.id));
  // Any member can ask an agent in its main chat to list these threads or to message one.
  for (const [tag, asker, tool, args] of [
    ["OPEN-THREADS", roomBot.id, "read_agent", {}],
    ["OPEN-THREADS-TEAMMATE", target.id, "read_agent", { agentId: roomBot.id }],
    ["OPEN-THREADS-ALL", target.id, "list_agents", {}],
  ] as const) {
    await send(asker, command(tag, tool, args));
    const answer = (await fixtureLog(tag)).result;
    assert.equal(answer?.success, true, tag);
    assert.ok(!JSON.stringify(answer).includes("openbot-thread-owner-"), tag);
  }
  const askResult = { recipientAgentIds: [roomBot.id], text: "RUN ROOM-REPEAT", taskId: ownerTask.id };
  await send(target.id, command("ROOM-ASK-RESULT", "send_message", askResult));
  assert.equal((await fixtureLog("ROOM-ASK-RESULT")).result?.success, false);
  assert.ok(!(await fixtureEntries()).some(({ tag }) => tag === "ROOM-REPEAT"));
  // What it learns does not go in the memories of the agent or in a channel, which members read.
  await approve(command("ROOM-REMEMBER", "remember", { text: "May revenue was 12." }));
  assert.equal((await fixtureLog("ROOM-REMEMBER")).result?.success, false);
  await approve(command("ROOM-CHANNEL", "send_to_channel", { channelId: roomId, text: "May revenue was 12." }));
  const posted = (await fixtureLog("ROOM-CHANNEL")).result;
  assert.ok(posted?.success === false && posted.contentItems[0]?.text.includes("does not work in this task"));
  report.checks.approvedRoomActionIsHiddenFromOtherMembers = true;
  assert.ok(!(await chat(roomBot.id)).messages.some(({ text }) => text === "RESULT ROOM-ACTION"));
  await runCauseEffect(agents.respondToApproval({ requestId: resultCard.requestId, decision: "accept" }));
  await waitFor("the shared result", async () => (roomTexts().includes("RESULT ROOM-ACTION") ? true : undefined));
  assert.equal((await fixtureEntries()).filter(({ tag }) => tag === "ROOM-ACTION").length, 1);
  report.checks.approvedRoomActionRunsOnceAndSharesOnlyOnApproval = true;

  const declined = await propose("ROOM-DECLINED");
  await runCauseEffect(agents.respondToApproval({ requestId: declined.card.requestId, decision: "decline" }));
  await declined.done;
  assert.ok(!(await fixtureEntries()).some((entry) => entry.tag === "ROOM-DECLINED"));
  report.checks.declinedRoomActionNeverRuns = true;

  // A cloud computer with no time left today: the chat gets a card with the reset time of the service.
  // In the agent's own chat, the owner of this computer also gets a one-time routine that continues.
  const sleeper = await create("Sleeper");
  hostComputerKey = null;
  computerOwnerId = "computer-owner";
  const startResult = async (tag: string) => {
    const result = (await fixtureLog(tag)).result;
    assert.equal(result?.success, false, tag);
    return result?.contentItems[0]?.text ?? "";
  };
  // As the desktop app sends it: with the person signed in on this computer as the sender.
  const ownerSends = (tag: string) =>
    runCauseEffect(
      agents.sendMessage(
        {
          agentId: sleeper.id,
          text: command(tag, "computer_start", { context: timeUpContext }),
          attachmentDraftIds: [],
        },
        { id: "computer-owner", name: "Owner" },
      ),
    );
  const timeUpCards = async () =>
    (await runCauseEffect(agents.readConversation(sleeper.id))).messages.flatMap((message) => {
      const event = computerTimeUpEvent(message);
      return event ? [event] : [];
    });

  await ownerSends("TIME-UP");
  const timeUpResult = await startResult("TIME-UP");
  assert.ok(timeUpResult.includes(COMPUTER_TIME_UP_CONTINUES), timeUpResult);
  const [routine] = agents.listRoutines(sleeper.id);
  assert.ok(routine);
  assert.equal(routine.active, true);
  assert.equal(routine.missedPolicy, "run-once");
  assert.equal(routine.timezone, "UTC");
  assert.deepEqual(routine.trigger.schedule, { kind: "once", date: "2030-01-02", time: "00:01" });
  assert.ok(routine.instruction.includes(timeUpContext));
  assert.deepEqual(await timeUpCards(), [{ resetsAt: timeUpReset, saved: false, routineId: routine.id }]);
  await ownerSends("TIME-UP-AGAIN");
  assert.ok((await startResult("TIME-UP-AGAIN")).includes(COMPUTER_TIME_UP_CONTINUES));
  assert.equal(agents.listRoutines(sleeper.id).length, 1, "one computer has one routine");
  report.checks.usedUpTimePostsACardAndOneRoutineForTheOwner = true;

  // Another person has another computer and allowance, and a routine would not use them.
  await runCauseEffect(agents.deleteRoutine({ agentId: sleeper.id, routineId: routine.id }));
  computerOwnerId = "someone-else";
  codingMemberId = team.listMembers().find(({ username }) => username === member.username)?.id;
  codingMemberAdministers = false;
  await call(AGENT_ACCESS_ROUTES.set, 200, ownerToken, {
    revision: revision++,
    everyone: { [sleeper.id]: "chat" },
    roles: [],
  });
  await send(sleeper.id, command("TIME-UP-MEMBER", "computer_start", { context: timeUpContext }));
  assert.ok((await startResult("TIME-UP-MEMBER")).includes(COMPUTER_TIME_UP_ASK));
  assert.equal(agents.listRoutines(sleeper.id).length, 0);
  assert.equal((await timeUpCards()).at(-1)?.routineId, null);
  report.checks.usedUpTimeForAnotherPersonPromisesNothing = true;
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  failures.push(error);
}
try {
  await runCauseEffect(server.stop()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  await codingComputer.stop(true);
  database.close();
  await mkdir(OUT, { recursive: true });
  const evidence = JSON.stringify(report, null, 2);
  await writeFile(join(OUT, "report.json"), `${evidence}\n`);
  process.stdout.write(`${evidence}\n`);
} catch (error) {
  failures.push(error);
}
if (failures.length > 0) throw failures[0];
