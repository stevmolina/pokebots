// Checks that a new thread opens at once on a bad link, and that its start never makes two threads.
// On a joined server, one stall of the link held `tasks:start` and `tasks:read` for 7 to 24 seconds, and
// the user waited in the new thread view for the answer.
//
// It drives the real renderer state (the thread lists, the thread tabs, the message box, the pending
// messages and the row merge) as the desktop, a joined server and the web client use it. The port is a
// stand-in host that keeps each `clientMessageId` once, as `AgentService.startTask` does. Its answers
// wait until the script gives them, and its link can drop. No app, server or network starts.
//
// Run: bun --conditions=browser scripts/instant-thread-start-e2e.ts
// `--renderer=<dir>` drives another copy of `src/renderer/src`, such as the one of an older commit.
// Writes .openbot-build/instant-thread-start-e2e/report.json and exits non-zero on a failure.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  AgentEvent,
  AgentTask,
  AgentTaskRuntime,
  AgentTasksSnapshot,
  ConversationSnapshot,
  DraftAttachment,
  UpdateAgentTaskRuntimeInput,
} from "@pokebots/contracts/ipc";
import { AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { TEAM_MESSAGE_CLIENT_ID_CAPABILITY } from "@pokebots/contracts/team-protocol/current";
import { createPokebotsLogger } from "@pokebots/logging";
import { plugin } from "bun";
import { createMemo, createRoot, createSignal, flush } from "solid-js";

const rendererArgument = process.argv.find((argument) => argument.startsWith("--renderer="))?.slice(11);
const RENDERER = resolve(rendererArgument ?? resolve(import.meta.dirname, "../src/renderer/src"));
const OUT = resolve(import.meta.dirname, "../.openbot-build/instant-thread-start-e2e");
const logger = createPokebotsLogger("instant-thread-start-e2e");

const values = new Map<string, string>();
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
};
const pageHide = new Set<() => void>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: storage,
  sessionStorage: storage,
  location: new URL("http://localhost/"),
  requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
  addEventListener: (type: string, listener: () => void) => type === "pagehide" && pageHide.add(listener),
  removeEventListener: (_type: string, listener: () => void) => pageHide.delete(listener),
});

const errorToasts: string[] = [];
// The toasts and the sounds need a window with a page. The script reads what an error toast says.
plugin({
  name: "instant-thread-start-e2e-window",
  setup(build) {
    const toast = Object.assign(() => 0, { warning: () => 0, error: () => 0, dismiss: () => 0 });
    build.module("@pokebots/ui", () => ({ loader: "object", exports: { toast, TOAST_DURATION: 5000 } }));
    // These two components draw a page. No message here has a mention or a skill to expand.
    build.module(resolve(import.meta.dirname, "../packages/ui/src/features/conversation/ComposerEditor.tsx"), () => ({
      loader: "object",
      exports: { expandComposerMentions: (text: string) => text, changedRange: () => null },
    }));
    build.module(resolve(import.meta.dirname, "../packages/ui/src/components/SkillPreview.tsx"), () => ({
      loader: "object",
      exports: { skillExamplePrompt: (text: string) => text },
    }));
    build.module(resolve(RENDERER, "action-toast.ts"), () => ({
      loader: "object",
      exports: {
        actionToast: { success: () => 0, warning: () => 0, error: (text: string) => errorToasts.push(text) },
      },
    }));
    build.module(resolve(RENDERER, "action-sounds.ts"), () => ({
      loader: "object",
      exports: { playActionSound: () => undefined, primeActionSounds: () => undefined },
    }));
  },
});

// The renderer modules load by URL, so the Node type check of the scripts does not follow them into JSX.
// Each interface names the part that this script uses.
interface Draft {
  text: string;
  attachments: DraftAttachment[];
  replyToMessageId: string | null;
}
type Drafts = Record<string, Draft>;
interface Row {
  id: string;
  body: string;
}
interface HostRow extends Row {
  author: "you" | "agent";
  time: string;
}
interface ServerState {
  id: string;
  ready: boolean;
  retrySafe?: boolean;
}
interface PendingStore {
  list(key: string): readonly { clientMessageId: string; state: string; text: string; error: string | null }[];
  syncServers(servers: readonly ServerState[]): void;
  pendingRows(): Record<string, unknown[]>;
  retry(
    key: string,
    id: string,
    delivery: (send: { text: string; clientMessageId: string }) => Promise<{ messageId: string }>,
  ): void;
}
interface Tasks {
  loadTasks(agentId: string): Promise<boolean>;
  reload(): void;
  updateTaskRuntime(input: UpdateAgentTaskRuntimeInput): Promise<boolean>;
  applyEvent(
    event: Extract<
      AgentEvent,
      { type: "agent-tasks-changed" | "agent-task-conversation" | "agent-task-conversation-delta" }
    >,
  ): void;
  openTask(agentId: string, taskId: string): void;
  showConversations(taskIds: readonly string[]): void;
  conversation(taskId: string): ConversationSnapshot | undefined;
}
interface Tabs {
  setDraftRunOn(agentId: string, value: string | null): void;
  activeId(agentId: string): string;
  startNew(agentId: string): void;
  open(agentId: string, id: string): void;
  forgetAgent(agentId: string): void;
}
interface Threads {
  open: AgentTask | null | undefined;
  starting?: { id: string; title: string; failed: boolean };
  viewId?: string;
  header: { activeId: string; sessions: { id: string; title: string; status: { kind: string } }[] };
  runtime?: {
    current: AgentTaskRuntime | null;
    pending?: AgentTaskRuntime | null;
    onUndo?: () => void;
    onChange(runtime: AgentTaskRuntime): Promise<boolean>;
  };
}
interface Composer {
  openDraftKey(): string | undefined;
  draft(key: string): Draft;
  setText(key: string | undefined, text: string): void;
  send(threads: Threads, typed: string): Promise<boolean>;
  claimImport(requestId: string, serverId: string): boolean;
  releaseImport(requestId: string): string | undefined;
  addFiles(key: string, serverId: string, files: readonly DraftAttachment[]): void;
  editPendingSend(key: string, clientMessageId: string): void;
  dismissPendingSend(key: string, clientMessageId: string): void;
  retryPendingSend(key: string, clientMessageId: string): void;
}
interface View {
  messages(): readonly Row[];
  pendingSends: { status(id: string): { state: string } | undefined; rowKey(message: Row): string };
}

const load = (path: string) => import(pathToFileURL(resolve(RENDERER, "features", path)).href);
const { createAgentTasks }: { createAgentTasks(options: object): Tasks } = await load(
  "agent-tasks/agent-tasks-state.ts",
);
const { createAgentThreadTabs }: { createAgentThreadTabs(options: object): Tabs } = await load(
  "agent-threads/agent-thread-tabs.ts",
);
const { conversationThreads }: { conversationThreads(input: object): Threads } = await load(
  "agent-threads/conversation-threads.ts",
);
const { createThreadComposerActions }: { createThreadComposerActions(deps: object): Composer } = await load(
  "conversation/stores/thread-composer-actions.ts",
);
const {
  createPendingSendStore,
}: {
  createPendingSendStore(options: {
    checkGraceMs: number;
    offlineWatchdogMs: number;
    restored?: Record<string, unknown[]>;
  }): PendingStore;
} = await load("conversation/stores/pending-send-store.ts");
const { createThreadPendingView }: { createThreadPendingView(options: object): View } = await load(
  "conversation/stores/thread-pending-sends.ts",
);
const {
  readStoredComposerDrafts,
  writeComposerDraftsOnChange,
}: {
  readStoredComposerDrafts(): { threads: Drafts; pending: Record<string, { text: string }[]> };
  writeComposerDraftsOnChange(owner: object): void;
} = await load("conversation/composer-draft-storage.ts");

const SERVER = "server-1";
const AGENT = "agent-1";
const OTHER_AGENT = "agent-2";
const WATCHDOG_MS = 40;
const draftKey = (threadId: string, agentId = AGENT) => `${SERVER}:${agentId}\0${threadId}`;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** One frame: the microtasks and the drawing of the state, with no network answer. */
async function frame(): Promise<void> {
  await new Promise<void>((done) => setImmediate(done));
  flush();
  await new Promise<void>((done) => setImmediate(done));
  flush();
}

class HostError extends Error {
  constructor(
    message: string,
    readonly reference: string,
  ) {
    super(message);
  }
}
const dropped = () => new HostError("The server disconnected.", "http/503/remote_disconnected");
const timedOut = () => new HostError("The request took too long.", "http/504/remote_timeout");
const refused = () => new HostError("This thread cannot start now.", "http/409/thread_limit");
const RUNTIME = (model: string): AgentTaskRuntime => ({ provider: "claude", model, reasoningEffort: "high" });

interface StartInput {
  runOn?: string;
  agentId: string;
  text: string;
  clientMessageId: string;
  runtime?: AgentTaskRuntime;
  attachmentDraftIds?: string[];
}
interface SendInput {
  agentId: string;
  taskId: string;
  text: string;
  clientMessageId: string;
}
interface Call<Input> {
  input: Input;
  /** The host does the work and its answer arrives. */
  answer(): void;
  /** The host does the work and the link takes the answer. */
  lose(error?: Error): void;
  /** The host does nothing. */
  refuse(error?: Error): void;
}

/** A stand-in host. Each start, send, read and model change waits for the script. A list read does not. */
function createHost() {
  const byClientId = new Map<string, AgentTask>();
  const messages = new Map<string, { id: string; text: string }[]>();
  const starts: Call<StartInput>[] = [];
  const sends: Call<SendInput>[] = [];
  const reads: Call<{ agentId: string; taskId: string }>[] = [];
  const runtimes: Call<UpdateAgentTaskRuntimeInput>[] = [];
  let lists: (() => void)[] | undefined;
  function call<Input, Result>(calls: Call<Input>[], input: Input, work: () => Result): Promise<Result> {
    return new Promise((done, fail) => {
      calls.push({
        input,
        answer: () => done(work()),
        lose: (error = dropped()) => {
          work();
          fail(error);
        },
        refuse: (error = refused()) => fail(error),
      });
    });
  }
  function start(input: StartInput): AgentTask {
    const known = byClientId.get(input.clientMessageId);
    if (known) return known;
    const id = `task-${byClientId.size + 1}`;
    const task: AgentTask = {
      id,
      agentId: input.agentId,
      threadId: `thread-${id}`,
      title: input.text,
      origin: "user",
      state: "running",
      outcome: null,
      hold: null,
      activeTurnId: "turn-1",
      progress: null,
      error: null,
      queuedMessages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      closedAt: null,
      firstMessageId: `${id}-message-1`,
      ...(input.runtime ? { runtime: input.runtime } : {}),
    };
    byClientId.set(input.clientMessageId, task);
    messages.set(id, [{ id: `${id}-message-1`, text: input.text }]);
    return task;
  }
  const sent = new Set<string>();
  let listReads = 0;
  const snapshot = (agentId: string): AgentTasksSnapshot => ({
    agentId,
    limit: 4,
    tasks: [...byClientId.values()].filter((task) => task.agentId === agentId).map((task) => ({ ...task })),
  });
  return {
    starts,
    sends,
    reads,
    runtimes,
    listReads: () => listReads,
    snapshot,
    tasks: () => [...byClientId.values()],
    texts: (taskId: string) => (messages.get(taskId) ?? []).map((message) => message.text),
    /** The next list reads wait, and answer with the list from when they arrived. */
    holdLists: () => {
      lists = [];
    },
    answerLists: () => {
      for (const answer of lists ?? []) answer();
      lists = undefined;
    },
    port: {
      listTasks: (agentId: string) => {
        listReads += 1;
        const list = snapshot(agentId);
        return lists ? new Promise((done) => lists?.push(() => done(list))) : Promise.resolve(list);
      },
      startTask: (input: StartInput) => call(starts, input, () => ({ ...start(input) })),
      sendToTask: (input: SendInput) =>
        call(sends, input, () => {
          if (!sent.has(input.clientMessageId)) {
            sent.add(input.clientMessageId);
            const held = messages.get(input.taskId) ?? [];
            messages.set(input.taskId, [
              ...held,
              { id: `${input.taskId}-message-${held.length + 1}`, text: input.text },
            ]);
          }
          return null;
        }),
      readTask: (input: { agentId: string; taskId: string }) =>
        call(reads, input, () => ({
          agentId: input.agentId,
          threadId: `thread-${input.taskId}`,
          revision: (messages.get(input.taskId) ?? []).length,
          activeTurnId: "turn-1",
          messages: (messages.get(input.taskId) ?? []).map((message) => ({
            ...message,
            author: "user",
            status: "completed",
            createdAt: new Date().toISOString(),
          })),
        })),
      updateTaskRuntime: (input: UpdateAgentTaskRuntimeInput) =>
        call(runtimes, input, () => {
          const task = [...byClientId.values()].find((entry) => entry.id === input.taskId);
          const { provider, model, reasoningEffort } = input;
          if (task && input.cancelPending) delete task.pendingRuntime;
          // As the host does: a running thread takes the change after its turn.
          else if (task && provider && model && reasoningEffort)
            task[task.activeTurnId ? "pendingRuntime" : "runtime"] = { provider, model, reasoningEffort };
        }),
    },
  };
}

/** The renderer as one window has it: the state of the open server, and what outlives a server switch. */
function createWindow(options: { capabilities?: string[] } = {}) {
  values.clear();
  errorToasts.length = 0;
  const host = createHost();
  const capabilities = options.capabilities ?? [TEAM_MESSAGE_CLIENT_ID_CAPABILITY, AGENT_THREAD_RUNTIME_CAPABILITY];
  const stops: (() => void)[] = [];
  const always = () => true;
  const never = () => false;
  const [agentId, setAgentId] = createSignal(AGENT);
  const [connection, setConnection] = createSignal(1);
  const [threadDrafts, setThreadDrafts] = createSignal<Drafts>({});
  const [pastePreviews, setPastePreviews] = createSignal<readonly never[]>([]);

  /** The state of the server on screen. The app makes it again on each server switch. */
  function openServer() {
    return createRoot((dispose) => {
      const tasks = createAgentTasks({
        port: () => host.port,
        activeAgentId: agentId,
        queuedMessageMovable: never,
        available: always,
        editable: always,
        readable: never,
        branchable: never,
        filesAccepted: always,
        repliable: always,
        messageDeletable: never,
        pageable: never,
        aroundReadable: never,
        runtimeSettable: always,
        refreshPendingRuntime: always,
        placeable: () => capabilities.includes(AGENT_THREAD_PLACEMENT_CAPABILITY),
        autoPlaceable: () => capabilities.includes(AGENT_THREAD_AUTO_CAPABILITY),
        reloadKey: connection,
      });
      const tabs = createAgentThreadTabs({ serverId: () => SERVER, activeAgentId: agentId, tasks });
      return { tasks, tabs, dispose };
    });
  }
  const [server, setServer] = createSignal(openServer());
  stops.push(() => server().dispose());

  const app = createRoot((dispose) => {
    const pendingSends = createPendingSendStore({ checkGraceMs: 0, offlineWatchdogMs: WATCHDOG_MS });
    const threads = createMemo(() =>
      conversationThreads({
        serverId: SERVER,
        reconnecting: false,
        onOpenIndependent: () => undefined,
        agent: { id: agentId(), updatedAt: "2026-01-01T00:00:00.000Z" },
        mainTitle: "Main",
        mainChat: () => ({ status: { kind: "idle" }, phase: "idle", unread: 0 }),
        tasks: server().tasks,
        tabs: server().tabs,
        approvals: [],
        prompts: [],
        takeovers: [],
        newThreadTitle: "New thread",
        onRespondApproval: async () => true,
      }),
    );
    const composer = createThreadComposerActions({
      props: {
        get agent() {
          return { id: agentId() };
        },
        server: { id: SERVER, kind: "remote", compatibility: { capabilities } },
        get threads() {
          return { ...threads(), acceptsFiles: true, acceptsReplies: true };
        },
      },
      threadDrafts,
      setThreadDrafts,
      pastePreviews,
      setPastePreviews,
      pendingSends,
      discardAttachment: async () => undefined,
    });
    const view = createThreadPendingView({
      pendingSends,
      draftKey: () => composer.openDraftKey(),
      hostMessages: (): HostRow[] => {
        const taskId = threads().open?.id;
        const conversation = taskId ? server().tasks.conversation(taskId) : undefined;
        return (conversation?.messages ?? []).map((message) => ({
          id: message.id,
          author: message.author === "user" ? "you" : "agent",
          body: message.text,
          time: "",
        }));
      },
      queuedDeliveries: () => [],
      canEdit: always,
      onRetry: () => undefined,
      onEdit: () => undefined,
      onDismiss: () => undefined,
    });
    const nothing = () => null;
    writeComposerDraftsOnChange({
      drafts: () => ({}),
      channelDrafts: () => ({}),
      threadDrafts,
      editingAgentId: nothing,
      editingServerId: nothing,
      editingDraftBackup: nothing,
      threadQueueEdit: nothing,
      pendingRows: pendingSends.pendingRows,
    });
    return { pendingSends, threads, composer, view, dispose };
  });
  stops.push(app.dispose);

  const link = (ready: boolean) => app.pendingSends.syncServers([{ id: SERVER, ready, retrySafe: true }]);
  link(true);
  flush();
  return {
    host,
    ...app,
    server,
    link,
    /** The link is back: the server list shows it, and the lists read again. */
    reconnect() {
      link(true);
      setConnection((current) => current + 1);
      flush();
    },
    /** A progress line of the open agent's threads, as a joined server sends it: with no model of a thread. */
    progress(line: string) {
      const list = host.snapshot(AGENT);
      const tasks = list.tasks.map(({ runtime: _runtime, pendingRuntime: _pending, ...task }) => ({
        ...task,
        progress: line,
      }));
      server().tasks.applyEvent({ type: "agent-tasks-changed", snapshot: { ...list, tasks } });
      flush();
    },
    selectAgent(id: string) {
      setAgentId(id);
      flush();
    },
    /** Leaves the server and comes back to it: the state of the server is new. */
    async switchServer(between: () => Promise<void> = async () => undefined) {
      server().dispose();
      await between();
      setServer(openServer());
      flush();
    },
    key: () => app.composer.openDraftKey() ?? "",
    async type(text: string) {
      app.composer.setText(app.composer.openDraftKey(), text);
      flush();
    },
    async newThread(text: string) {
      server().tabs.startNew(agentId());
      flush();
      app.composer.setText(app.composer.openDraftKey(), text);
      flush();
    },
    /** Send, as the Enter key does. */
    async send() {
      void app.composer.send(app.threads(), app.composer.draft(app.composer.openDraftKey() ?? "").text.trim());
      await frame();
    },
    rows: () => app.view.messages().map((message) => message.body),
    session: () => app.threads().header.sessions.find((entry) => entry.id === app.threads().header.activeId),
    stop() {
      // A thread that starts belongs to the browser window, which all scenarios share.
      for (const id of [AGENT, OTHER_AGENT]) server().tabs.forgetAgent(id);
      flush();
      for (const stop of stops) stop();
    },
  };
}
type Window = ReturnType<typeof createWindow>;

const report: { name: string; ok: boolean; error?: string }[] = [];
async function scenario(name: string, run: (app: Window) => Promise<void>, options?: { capabilities?: string[] }) {
  const app = createWindow(options);
  const limit = Promise.withResolvers<never>();
  const timer = setTimeout(() => limit.reject(new Error("The scenario did not end in 10 seconds.")), 10_000);
  try {
    await frame();
    await Promise.race([run(app), limit.promise]);
    report.push({ name, ok: true });
  } catch (error) {
    report.push({ name, ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    clearTimeout(timer);
    app.stop();
  }
}
/** Waits for a state. The time limit of the scenario ends a wait that does not come true. */
async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await frame();
}
const last = <Value>(list: readonly Value[]): Value => {
  const value = list.at(-1);
  assert.ok(value !== undefined, "expected a call to the host");
  return value;
};

await scenario("chat switches read only the selected list and a reconnect checks running threads too", async (app) => {
  await app.newThread("running");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  const before = app.host.listReads();
  for (let i = 0; i < 12; i++) {
    app.selectAgent(i % 2 === 0 ? OTHER_AGENT : "agent-3");
    await frame();
  }
  const switched = app.host.listReads();
  app.reconnect();
  await frame();
  assert.equal(app.host.listReads() - switched, 2, "the active and running lists need a refresh");
  assert.equal(switched - before, 12, "every switch needs only the selected agent");
});

for (const choice of [undefined, null, "east"]) {
  await scenario(
    `first send with ${choice === undefined ? "Auto" : (choice ?? "explicit home")}`,
    async (app) => {
      await app.newThread("Write a list");
      if (choice !== undefined) {
        app.server().tabs.setDraftRunOn(AGENT, choice);
        flush();
      }
      await app.send();
      assert.equal(last(app.host.starts).input.runOn, choice === undefined ? AUTO_MACHINE_ID : (choice ?? undefined));
    },
    {
      capabilities: [
        TEAM_MESSAGE_CLIENT_ID_CAPABILITY,
        AGENT_THREAD_PLACEMENT_CAPABILITY,
        AGENT_THREAD_AUTO_CAPABILITY,
      ],
    },
  );
}

await scenario("the thread shows in the first frame, before the host answers", async (app) => {
  await app.newThread("Fix the login page");
  await app.send();
  assert.equal(app.host.starts.length, 1);
  assert.deepEqual(app.rows(), ["Fix the login page"]);
  assert.equal(last(app.host.starts).input.runOn, undefined, "older hosts get an ordinary start");
  assert.equal(app.composer.draft(app.key()).text, "", "the message box is empty");
  assert.equal(app.session()?.title, "Fix the login page", "the thread has its title");
  assert.equal(app.session()?.status.kind, "working", "the thread shows that it works");
  assert.notEqual(app.key(), draftKey("draft"), "the thread has its own message box");
});

await scenario("the real thread takes the place with no jump, no lost text and no empty view", async (app) => {
  await app.newThread("Fix the login page");
  await app.send();
  const row = app.view.messages()[0]?.id;
  const view = app.threads().viewId;
  assert.ok(row && view);
  await app.type("typed while it starts");
  last(app.host.starts).answer();
  await frame();
  assert.equal(app.threads().open?.id, "task-1");
  assert.equal(app.server().tabs.activeId(AGENT), "task-1");
  assert.equal(app.threads().viewId, view, "the view does not open again, so it does not scroll");
  assert.equal(app.composer.draft(app.key()).text, "typed while it starts");
  assert.equal(app.host.reads.length, 1, "the read of the thread runs");
  assert.deepEqual(
    app.view.messages().map((message) => message.id),
    [row],
    "the message stays while the read runs",
  );
  assert.equal(app.threads().header.sessions.length, 2, "the thread is in the list once");
  last(app.host.reads).answer();
  await frame();
  assert.deepEqual(app.rows(), ["Fix the login page"]);
  const message = app.view.messages()[0];
  assert.ok(message);
  assert.equal(message.id, "task-1-message-1");
  assert.equal(app.view.pendingSends.rowKey(message), row, "the row on screen stays the same row");
});

await scenario("a second message before the answer goes to the same thread, after the first", async (app) => {
  await app.newThread("one");
  await app.send();
  await app.type("two");
  await app.send();
  await app.type("three");
  await app.send();
  assert.deepEqual(app.rows(), ["one", "two", "three"]);
  assert.equal(app.host.starts.length, 1, "the messages behind the first start no thread");
  assert.equal(app.host.sends.length, 0);
  last(app.host.starts).answer();
  await frame();
  assert.deepEqual(
    app.host.sends.map((call) => call.input.text),
    ["two"],
  );
  assert.deepEqual(app.rows(), ["one", "two", "three"]);
  last(app.host.sends).answer();
  await frame();
  last(app.host.sends).answer();
  await frame();
  assert.equal(app.host.tasks().length, 1);
  assert.deepEqual(app.host.texts("task-1"), ["one", "two", "three"]);
});

await scenario("a lost answer and a reconnect make one thread", async (app) => {
  await app.newThread("one");
  await app.send();
  await app.type("two");
  await app.send();
  app.link(false);
  last(app.host.starts).lose();
  await frame();
  assert.deepEqual(app.rows(), ["one", "two"], "the thread and its messages stay while the link is down");
  assert.equal(app.pendingSends.list(app.key())[0]?.state, "offline");
  app.reconnect();
  await frame();
  assert.equal(app.host.starts.length, 2, "the start goes out again by itself");
  assert.equal(app.host.starts[1]?.input.clientMessageId, app.host.starts[0]?.input.clientMessageId);
  last(app.host.starts).answer();
  await frame();
  last(app.host.sends).answer();
  await frame();
  assert.equal(app.host.tasks().length, 1, "the host has one thread");
  assert.equal(app.threads().open?.id, "task-1");
  assert.deepEqual(app.host.texts("task-1"), ["one", "two"]);
});

await scenario(
  "an answer that times out with no disconnect goes out again a few times, then waits for Retry",
  async (app) => {
    await app.newThread("one");
    await app.send();
    for (const attempt of [1, 2, 3, 4]) {
      assert.equal(app.host.starts.length, attempt);
      last(app.host.starts).lose(timedOut());
      if (attempt < 4) await until(() => app.host.starts.length > attempt);
    }
    await until(() => app.pendingSends.list(app.key())[0]?.state === "failed");
    await sleep(WATCHDOG_MS + 30);
    assert.equal(app.host.starts.length, 4, "the automatic repeats end");
    const send = app.pendingSends.list(app.key())[0];
    assert.equal(send?.state, "failed");
    app.composer.retryPendingSend(app.key(), send?.clientMessageId ?? "");
    await frame();
    last(app.host.starts).answer();
    await frame();
    assert.equal(app.host.tasks().length, 1);
    assert.equal(app.threads().open?.id, "task-1");
  },
);

await scenario(
  "a host that can start two threads gets no automatic repeat",
  async (app) => {
    await app.newThread("one");
    await app.send();
    assert.deepEqual(app.rows(), ["one"]);
    app.link(false);
    last(app.host.starts).lose();
    await frame();
    app.reconnect();
    await sleep(WATCHDOG_MS + 30);
    await frame();
    assert.equal(app.host.starts.length, 1);
    assert.deepEqual(app.rows(), ["one"], "the message stays on screen");
  },
  { capabilities: [TEAM_MESSAGE_CLIENT_ID_CAPABILITY] },
);

await scenario("a refusal is not sent again, and Edit gives the text back", async (app) => {
  await app.newThread("one");
  await app.send();
  last(app.host.starts).refuse();
  await frame();
  app.link(false);
  app.reconnect();
  await sleep(WATCHDOG_MS + 30);
  await frame();
  assert.equal(app.host.starts.length, 1);
  const send = app.pendingSends.list(app.key())[0];
  assert.equal(send?.state, "failed");
  assert.equal(send?.error, "This thread cannot start now.");
  assert.equal(app.session()?.status.kind, "failed");
  const parked = draftKey("draft");
  app.composer.setText(parked, "another draft");
  app.composer.editPendingSend(app.key(), send?.clientMessageId ?? "");
  await frame();
  assert.ok(app.key().startsWith(draftKey("search:")), "Edit opens an isolated draft for this agent");
  assert.equal(app.composer.draft(parked).text, "another draft");
  assert.equal(app.composer.draft(app.key()).text, "one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  assert.equal(app.host.tasks().length, 1);
  assert.equal(app.threads().open?.id, "task-1");
});

await scenario("the user can leave the thread while it starts, and is not pulled back", async (app) => {
  await app.newThread("one");
  await app.send();
  const startId = app.threads().header.activeId;
  app.server().tabs.open(AGENT, "main");
  flush();
  assert.equal(app.threads().open, undefined);
  assert.ok(
    app.threads().header.sessions.some((entry) => entry.title === "one"),
    "the thread is in the list",
  );
  app.server().tabs.open(AGENT, startId);
  flush();
  assert.deepEqual(app.rows(), ["one"], "the thread opens again before the answer");
  app.server().tabs.open(AGENT, "main");
  flush();
  last(app.host.starts).answer();
  await frame();
  assert.equal(app.server().tabs.activeId(AGENT), "main", "the answer does not open the thread");
  // A click on a row that was drawn before the answer.
  app.server().tabs.open(AGENT, startId);
  flush();
  assert.equal(app.threads().open?.id, "task-1");
  assert.deepEqual(app.rows(), ["one"]);
});

await scenario("another agent and a second new thread do not mix with the thread that starts", async (app) => {
  await app.newThread("one");
  await app.send();
  app.selectAgent(OTHER_AGENT);
  await frame();
  assert.deepEqual(app.rows(), []);
  app.selectAgent(AGENT);
  await frame();
  assert.deepEqual(app.rows(), ["one"]);
  await app.newThread("another");
  assert.deepEqual(app.rows(), []);
  await app.send();
  assert.equal(app.host.starts.length, 2);
  app.host.starts[0]?.answer();
  await frame();
  assert.deepEqual(app.rows(), ["another"], "the first answer leaves the second thread open");
  app.host.starts[1]?.answer();
  await frame();
  assert.equal(app.threads().open?.title, "another");
  assert.equal(app.host.tasks().length, 2);
});

await scenario("a server switch during the start keeps the thread", async (app) => {
  await app.newThread("one");
  await app.send();
  await app.switchServer();
  await frame();
  assert.deepEqual(app.rows(), ["one"], "the thread shows again before the answer");
  last(app.host.starts).answer();
  await frame();
  assert.equal(app.threads().open?.id, "task-1");
  await app.newThread("two");
  await app.send();
  await app.switchServer(async () => {
    last(app.host.starts).answer();
    await frame();
  });
  await frame();
  assert.equal(app.threads().open?.title, "two");
});

await scenario("an older thread list does not remove a thread that just started", async (app) => {
  app.host.holdLists();
  void app.server().tasks.loadTasks(AGENT);
  await app.newThread("one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  assert.equal(app.threads().open?.id, "task-1");
  app.host.answerLists();
  await frame();
  assert.equal(app.threads().open?.id, "task-1");
});

const PHOTO: DraftAttachment = {
  id: "file-1",
  name: "photo.png",
  mimeType: "image/png",
  size: 10,
  kind: "image",
  previewKind: "image",
  previewUrl: null,
};
await scenario("a file that still imports does not hold the thread, and goes with its message", async (app) => {
  await app.newThread("look at this");
  assert.ok(app.composer.claimImport("import-1", SERVER));
  await app.send();
  assert.deepEqual(app.rows(), ["look at this"], "the message shows during the import");
  assert.equal(app.host.starts.length, 0, "the start waits for the file");
  await app.type("next");
  const key = app.composer.releaseImport("import-1") ?? "";
  app.composer.addFiles(key, SERVER, [PHOTO]);
  await frame();
  assert.deepEqual(last(app.host.starts).input.attachmentDraftIds, ["file-1"]);
  assert.match(last(app.host.starts).input.text, /look at this/);
  assert.equal(app.composer.draft(app.key()).text, "next", "the file does not go in the next message");
  assert.equal(app.composer.draft(app.key()).attachments.length, 0);
});

await scenario("after a restart the text of a thread that did not start is in the new thread", async (app) => {
  await app.newThread("one");
  await app.send();
  await app.type("two");
  await frame();
  for (const hide of [...pageHide]) hide();
  assert.equal(readStoredComposerDrafts().threads[draftKey("draft")]?.text, "two");
  assert.equal(readStoredComposerDrafts().pending[draftKey("draft")]?.[0]?.text, "one");
  assert.deepEqual(Object.keys(readStoredComposerDrafts().threads), [draftKey("draft")]);
});

await scenario("reopening keeps a failed send separate from the next draft until manual retry", async (app) => {
  await app.newThread("initial");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  last(app.host.reads).answer();
  await frame();
  await app.type("Z9");
  await app.send();
  const failed = last(app.host.sends);
  failed.refuse();
  await frame();
  await app.type("B2");
  for (const hide of [...pageHide]) hide();
  const saved = readStoredComposerDrafts();
  const key = app.key();
  assert.equal(saved.threads[key]?.text, "B2");
  const restored = createPendingSendStore({ checkGraceMs: 0, offlineWatchdogMs: WATCHDOG_MS, restored: saved.pending });
  restored.syncServers([{ id: SERVER, ready: false }]);
  restored.syncServers([{ id: SERVER, ready: true }]);
  await frame();
  assert.deepEqual(
    restored.list(key).map((row) => [row.state, row.text]),
    [["failed", "Z9"]],
  );
  const attempts: string[] = [];
  const retry = () =>
    restored.retry(key, failed.input.clientMessageId, async (row) => {
      attempts.push(row.text);
      assert.equal(row.clientMessageId, failed.input.clientMessageId);
      return { messageId: "accepted" };
    });
  retry();
  retry();
  await frame();
  assert.deepEqual(attempts, ["Z9"]);
  assert.equal(restored.list(key)[0]?.state, "sent");
  assert.equal(saved.threads[key]?.text, "B2");
});

await scenario("many quick model changes send the first and the last", async (app) => {
  await app.newThread("one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  for (const model of ["a", "b", "c", "d", "e"]) {
    void app.threads().runtime?.onChange(RUNTIME(model));
    flush();
    assert.equal(app.threads().runtime?.pending?.model, model, "the choice shows at once");
  }
  await frame();
  assert.equal(app.host.runtimes.length, 1, "one change is in flight");
  last(app.host.runtimes).answer();
  await frame();
  assert.equal(app.threads().runtime?.pending?.model, "e");
  last(app.host.runtimes).answer();
  await frame();
  assert.deepEqual(
    app.host.runtimes.map((call) => call.input.model),
    ["a", "e"],
  );
  assert.equal(app.threads().runtime?.pending?.model, "e");
  void app.threads().runtime?.onChange(RUNTIME("f"));
  await frame();
  last(app.host.runtimes).refuse();
  await frame();
  assert.equal(app.threads().runtime?.pending?.model, "e", "a refusal shows the old model again");
  assert.equal(errorToasts.length, 1);
});

await scenario("an undo takes the waiting model back, also behind a change on its way", async (app) => {
  await app.newThread("one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  void app.threads().runtime?.onChange(RUNTIME("a"));
  await frame();
  assert.equal(app.threads().runtime?.onUndo, undefined, "the host does not have the change yet");
  last(app.host.runtimes).answer();
  await frame();
  void app.threads().runtime?.onChange(RUNTIME("b"));
  void app.threads().runtime?.onUndo?.();
  await frame();
  last(app.host.runtimes).answer();
  await frame();
  assert.equal(last(app.host.runtimes).input.cancelPending, true);
  last(app.host.runtimes).answer();
  await frame();
  assert.equal(app.threads().runtime?.pending, undefined);
  assert.equal(app.host.tasks()[0]?.pendingRuntime, undefined);
  assert.equal(app.host.runtimes.length, 3);
});

await scenario("a late read cannot replace a reopened thread or its streamed messages", async (app) => {
  const { tasks } = app.server();
  const show = (taskId: string) => {
    tasks.showConversations([taskId]);
    tasks.applyEvent({
      type: "agent-task-conversation",
      taskId,
      snapshot: { agentId: AGENT, threadId: taskId, revision: 0, activeTurnId: "turn", messages: [] },
    });
  };
  show("first");
  tasks.openTask(AGENT, "first");
  const delayed = last(app.host.reads);
  for (let i = 0; i < 100; i++) {
    await frame();
    show(`next-${i}`);
  }
  await frame();
  assert.equal(tasks.conversation("first"), undefined, "the first chat should be out of memory");
  tasks.showConversations(["first"]);
  tasks.openTask(AGENT, "first");
  const current = last(app.host.reads);
  delayed.answer();
  await frame();
  assert.equal(tasks.conversation("first"), undefined);
  current.answer();
  await frame();
  const append = (messageId: string, delta: string, revision: number) =>
    tasks.applyEvent({
      type: "agent-task-conversation-delta",
      taskId: "first",
      agentId: AGENT,
      threadId: "thread-first",
      turnId: "turn-1",
      messageId,
      delta,
      revision,
      createdAt: "2026-12-26T00:00:00Z",
    });
  append("a", "one", 1);
  append("b", "two", 2);
  append("a", " more", 3);
  append("b", " words", 4);
  append("b", " words", 4);
  await frame();
  assert.deepEqual(
    tasks.conversation("first")?.messages.map((message) => message.text),
    ["one more", "two words"],
  );
});

await scenario("the progress lines of a running thread do not read its list each time", async (app) => {
  await app.newThread("one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  const before = app.host.listReads();
  for (let line = 0; line < 20; line += 1) app.progress(`step ${line}`);
  await frame();
  assert.equal(app.host.listReads(), before);
  assert.equal(app.threads().open?.progress, "step 19");
});

await scenario("a model change that the link lost goes out again after the reconnect", async (app) => {
  await app.newThread("one");
  await app.send();
  last(app.host.starts).answer();
  await frame();
  void app.threads().runtime?.onChange(RUNTIME("a"));
  await frame();
  app.link(false);
  last(app.host.runtimes).refuse(dropped());
  await frame();
  assert.equal(app.threads().runtime?.pending?.model, "a", "the choice stays");
  app.reconnect();
  await frame();
  assert.equal(app.host.runtimes.length, 2);
  last(app.host.runtimes).answer();
  await frame();
  assert.equal(app.threads().runtime?.pending?.model, "a");
  assert.equal(app.host.tasks()[0]?.pendingRuntime?.model, "a");
});

await scenario("a model chosen while the thread starts goes to the thread, once", async (app) => {
  await app.newThread("one");
  await app.threads().runtime?.onChange(RUNTIME("a"));
  flush();
  await app.send();
  assert.equal(last(app.host.starts).input.runtime?.model, "a");
  await app.threads().runtime?.onChange(RUNTIME("b"));
  await app.threads().runtime?.onChange(RUNTIME("c"));
  flush();
  assert.equal(app.threads().runtime?.current?.model, "c");
  last(app.host.starts).answer();
  await frame();
  assert.deepEqual(
    app.host.runtimes.map((call) => call.input.model),
    ["c"],
  );
  assert.equal(app.threads().runtime?.pending?.model, "c");
});

const failed = report.filter((entry) => !entry.ok);
mkdirSync(OUT, { recursive: true });
writeFileSync(
  resolve(OUT, rendererArgument ? "report-other-renderer.json" : "report.json"),
  `${JSON.stringify({ ok: failed.length === 0, scenarios: report }, null, 2)}\n`,
);
for (const entry of report) {
  if (entry.ok) logger.info(`passed: ${entry.name}`);
  else logger.error(`failed: ${entry.name}`, { error: entry.error ?? "" });
}
process.exit(failed.length === 0 ? 0 : 1);
