// Replays one member on two servers through the real sidebar functions: the activity of a chat
// (`sidebarMainThreadActivity`), the memory of the sidebar across a change of server
// (`createSidebarRowMemory`, `holdSidebarChatVisits`), the message times of the window
// (`rememberMainMessageTimes`) and the grouping (`groupSidebarChats`). The Done section must hold the same
// bots after each click, read, load and change of server.
// Run: bun scripts/sidebar-done-stability-e2e.ts
// Writes .openbot-build/sidebar-done-stability-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentTask } from "@pokebots/contracts/ipc";
import { chatPlaceState, chatVisitsAfter } from "@pokebots/team-client/chat-state";
import {
  createSidebarRowMemory,
  holdSidebarChatVisits,
  type ShownSidebarRow,
} from "@pokebots/ui/features/sidebar/sidebar-chat-memory";
import {
  groupSidebarChats,
  type SidebarChatSource,
  sidebarChatItem,
} from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import {
  type SidebarThreadActivity,
  sidebarThreadActivity,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { mainMessageTime, rememberMainMessageTimes } from "../src/renderer/src/features/sidebar/main-message-times";

interface MainThreadInput {
  state: { kind: "unread"; count: number } | undefined;
  updatedAt: string;
  failed?: boolean;
  lastMessageAt?: string | undefined;
  backgroundWorkSince?: number | undefined;
  messages: readonly {
    author: string;
    createdAt: string;
    body: string;
    turnId?: string;
    status?: string;
    subagents?: { status: string }[];
  }[];
  userAuthor: "you";
  queue: readonly [];
  unread: boolean;
}

// Load the module at runtime to keep the JSX of its type imports out of the Node type checker.
const { sidebarMainThreadActivity }: { sidebarMainThreadActivity: (input: MainThreadInput) => SidebarThreadActivity } =
  await import(
    pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/sidebar/sidebar-active-threads.ts")).href
  );

const HOUR = 3_600_000;
const now = Date.now();
const ago = (hours: number) => new Date(now - hours * HOUR).toISOString();

/** Each bot finished 2 hours ago. A1 and B1 are unread. `new` never had a conversation. */
const BOTS = [
  { id: "A1", server: "A" },
  { id: "A2", server: "A" },
  { id: "A3", server: "A" },
  { id: "new", server: "A" },
  { id: "B1", server: "B" },
  { id: "B2", server: "B" },
  { id: "C1", server: "C" },
  { id: "D1", server: "D" },
] as const;
const unread = new Set<string>(["A1", "B1"]);
const failed = new Set<string>();

/** One view of one server, as the sidebar holds it until the member changes the server. */
function openServer(server: string) {
  const memory = createSidebarRowMemory();
  const loaded = new Set<string>();
  let open: string | undefined;
  const bots = BOTS.filter((bot) => bot.server === server);
  const groups = () => {
    const shown = new Map();
    const rows: SidebarChatSource[] = bots.map(({ id }) => {
      const key = JSON.stringify([server, id, "main"]);
      const next = sidebarMainThreadActivity({
        state: unread.has(id) ? { kind: "unread", count: 1 } : undefined,
        updatedAt: ago(1),
        lastMessageAt: mainMessageTime(server, id),
        failed: failed.has(id),
        messages: loaded.has(id) && id !== "new" ? [{ author: "agent", body: "Done.", createdAt: ago(2) }] : [],
        userAuthor: "you",
        queue: [],
        unread: unread.has(id),
      });
      const activity = sidebarThreadActivity(next, memory.previous(server, key, next)?.activity, now, open === id);
      shown.set(key, { serverId: server, display: { activity, title: id, reconnectAt: undefined } });
      return { key: id, activity, preference: { serverDecides: true } };
    });
    memory.keep(shown);
    const current = rows.find((row) => row.key === open);
    const visits = holdSidebarChatVisits((previous) =>
      chatVisitsAfter(
        previous,
        current && {
          key: current.key,
          state: chatPlaceState(sidebarChatItem(current), previous.get(current.key), now),
        },
        now,
      ),
    );
    return groupSidebarChats(rows, now, visits);
  };
  return {
    groups,
    open: (id: string) => {
      open = id;
    },
    /** The runtime snapshot of the server: it names the last message, then the chat loads it. */
    snapshot: () => {
      rememberMainMessageTimes(
        server,
        bots.filter((bot) => bot.id !== "new").map((bot) => ({ agentId: bot.id, createdAt: ago(2) })),
      );
    },
    load: (id: string) => loaded.add(id),
  };
}

const steps: { step: string; done: string[] }[] = [];
const seen = new Map<string, string[]>();
function check(server: string, view: ReturnType<typeof openServer>, step: string): void {
  const done = view
    .groups()
    .done.map((row) => row.key)
    .sort();
  steps.push({ step, done });
  const expected = seen.get(server);
  if (expected) assert.deepEqual(done, expected, `${step}: Done holds the same bots`);
  seen.set(server, done);
}

// The background server sends its snapshot too: the window hears it before the member opens that server.
let a = openServer("A");
a.snapshot();
openServer("B").snapshot();
check("A", a, "start on server A");
a.open("A1");
unread.delete("A1");
check("A", a, "click A1: read before its messages load");
a.load("A1");
check("A", a, "A1 messages load");
a.open("A2");
check("A", a, "click A2");
a.load("A2");
check("A", a, "A2 messages load");

let b = openServer("B");
b.open("B1");
check("B", b, "click B1: change to server B");
unread.delete("B1");
check("B", b, "B1 read before its messages load");
b.load("B1");
check("B", b, "B1 messages load");

a = openServer("A");
a.open("A3");
check("A", a, "click A3: change back to server A");
a.load("A3");
check("A", a, "A3 messages load");

b = openServer("B");
check("B", b, "change back to server B before any load");

assert.deepEqual(seen.get("A"), ["A1", "A2", "A3"], "a bot with no conversation has no row");
assert.deepEqual(seen.get("B"), ["B1", "B2"]);

// Server C sends no snapshot here: only the loaded messages give its time, so only the row memory keeps it.
const c = openServer("C");
c.load("C1");
check("C", c, "open server C and load C1");
check("C", openServer("C"), "change back to server C before any snapshot or load");
assert.deepEqual(seen.get("C"), ["C1"]);

// A failed chat stays at the top of Working until the member reads it.
failed.add("A2");
unread.add("A2");
a = openServer("A");
a.snapshot();
assert.equal(a.groups().working[0]?.key, "A2", "an unread failure is in Working");
unread.delete("A2");
a.open("A2");
assert.ok(
  a.groups().done.some((row) => row.key === "A2"),
  "a read failure is in Done",
);
assert.deepEqual(a.groups().working, [], "a read failure leaves Working");

// Opening history must not make a past run live again. The host reports current work separately.
function replay(history: MainThreadInput["messages"], backgroundWorkSince?: number, hasUnread = false) {
  const activity = sidebarMainThreadActivity({
    state: undefined,
    updatedAt: ago(1),
    lastMessageAt: ago(2),
    messages: history,
    failed: false,
    backgroundWorkSince,
    userAuthor: "you",
    queue: [],
    unread: hasUnread,
  });
  return groupSidebarChats([{ key: "history", activity, preference: { serverDecides: true } }], now);
}
const history = [
  { author: "agent", body: "", turnId: "old", createdAt: ago(3), subagents: [{ status: "running" }] },
  { author: "agent", body: "Done.", turnId: "new", createdAt: ago(2), status: "completed" },
];
assert.equal(replay([]).done.length, 1);
assert.equal(replay(history).done.length, 1, "opening an old subagent message must keep the chat in Done");
assert.equal(replay(history, now).working.length, 1, "live background work moves the chat to Working");
assert.equal(replay(history).done.length, 1, "finished background work returns to Done");

const oldFailure = [{ author: "agent", body: "", createdAt: ago(3), status: "failed" }];
assert.equal(replay(oldFailure, undefined, true).done.length, 1, "an old failure cannot override the host");

// Read acknowledgement can arrive before the first snapshot or history page.
unread.add("D1");
const cold = openServer("D");
check("D", cold, "unread before snapshot");
assert.deepEqual(seen.get("D"), ["D1"]);
cold.open("D1");
unread.delete("D1");
check("D", cold, "read before snapshot");
check("D", openServer("D"), "reopen before snapshot");
cold.snapshot();
check("D", cold, "first snapshot after read");

// Side threads report their update before history gives the actual start of the turn.
const {
  sidebarTaskActivity,
}: {
  sidebarTaskActivity: (
    task: AgentTask,
    options: { unread: number; messages: MainThreadInput["messages"] },
  ) => { activity: SidebarThreadActivity };
} = await import(
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/agent-threads/sidebar-agent-threads.ts"))
    .href
);

function runningTask(id: string, updatedAt: string): AgentTask {
  return {
    id,
    agentId: "agent",
    threadId: id,
    origin: "user",
    title: id,
    state: "running",
    outcome: null,
    hold: null,
    activeTurnId: id,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: ago(12),
    updatedAt,
    closedAt: null,
  };
}

const first = runningTask("first", ago(2));
const second = runningTask("second", ago(5));
const workingSteps: { step: string; working: string[] }[] = [];
let memory = createSidebarRowMemory();
function checkWorking(step: string, expected: string[], open?: string) {
  const serverId = "side";
  const shown = new Map<string, ShownSidebarRow>();
  const rows = [second, first].map((task) => {
    const key = task.id;
    const createdAt = task.activeTurnId === task.id ? task.createdAt : task.updatedAt;
    const messages =
      open === key && task.activeTurnId ? [{ turnId: task.activeTurnId, author: "user", createdAt, body: "Go" }] : [];
    const next = sidebarTaskActivity(task, { unread: 0, messages }).activity;
    const activity = sidebarThreadActivity(next, memory.previous(serverId, key, next)?.activity, now, open === key);
    shown.set(key, { serverId, display: { activity, title: key, reconnectAt: undefined } });
    return { key, activity, preference: { serverDecides: true } };
  });
  memory.keep(shown);
  const { working } = groupSidebarChats(rows, now);
  const ids = working.map((row) => row.key);
  assert.deepEqual(ids, expected, step);
  workingSteps.push({ step, working: ids });
  return working;
}

const initial = ["first", "second"];
const reversed = ["second", "first"];
checkWorking("before history", initial);
const opened = checkWorking("load the earlier start", initial, first.id);
assert.equal(opened[0]?.activity.startedAt, Date.parse(first.createdAt));
checkWorking("open the other thread", initial, second.id);
memory = createSidebarRowMemory();
checkWorking("return without history", initial);
second.updatedAt = ago(1);
checkWorking("a progress update keeps the order", initial);
// The history page can include a follow-up that predates the last progress update.
second.createdAt = ago(1.5);
checkWorking("a past follow-up does not move the thread", initial, second.id);
checkWorking("close the history page", initial);
second.queuedMessages.push({ deliveryId: "follow-up", text: "Continue", createdAt: ago(0.5) });
checkWorking("a new user message moves the thread up", reversed, second.id);
second.queuedMessages = [];
checkWorking("unloading the message keeps the order", reversed);
first.activeTurnId = "next";
first.updatedAt = ago(0.25);
checkWorking("a new turn moves the first thread up", initial, first.id);
memory = createSidebarRowMemory();
second.activeTurnId = "away";
second.updatedAt = ago(0.1);
const returned = checkWorking("a new turn while away uses its host time", reversed);
assert.equal(returned[0]?.changedAt, Date.parse(second.updatedAt));

const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-done-stability-e2e");
await mkdir(output, { recursive: true });
await writeFile(join(output, "report.json"), `${JSON.stringify({ passed: true, steps, workingSteps }, null, 2)}\n`);
process.stdout.write(`Passed. ${steps.length + workingSteps.length} steps.\n`);
