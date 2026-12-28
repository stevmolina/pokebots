// Replays one member on two servers through the real sidebar functions: the activity of a chat
// (`sidebarMainThreadActivity`), the memory of the sidebar across a change of server
// (`createSidebarRowMemory`, `holdSidebarChatVisits`), the message times of the window
// (`rememberMainMessageTimes`) and the grouping (`groupSidebarChats`). The Done section must hold the same
// bots after each click, read, load and change of server. Only a change of the work itself moves a chat: a
// read, a selection, loaded history and a reconnect do not. A failed run is finished work, so it is in Done.
// Run: bun scripts/sidebar-done-stability-e2e.ts
// Writes .openbot-build/sidebar-done-stability-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentQueueWait, AgentTask } from "@pokebots/contracts/ipc";
import {
  type ChatVisits,
  chatFailed,
  chatPlaceState,
  chatState,
  chatVisitsAfter,
} from "@pokebots/team-client/chat-state";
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
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadDisplay,
  type SidebarThreadPreference,
  sidebarThreadActivity,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { mainMessageTime, rememberMainMessageTimes } from "../src/renderer/src/features/sidebar/main-message-times";

interface MainThreadInput {
  state: { kind: "unread"; count: number } | undefined;
  updatedAt: string;
  failed?: boolean | undefined;
  limited?: boolean | undefined;
  workId?: string | undefined;
  wait?: AgentQueueWait | undefined;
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

// A failed run is over: it is in Done before and after the member reads it, and its row shows the failure.
failed.add("A2");
unread.add("A2");
a = openServer("A");
a.snapshot();
function checkFailure(step: string) {
  check("A", a, step);
  const row = a.groups().done.find((item) => item.key === "A2");
  assert.ok(row && chatFailed(row, chatState(row)), `${step}: the row shows the failure`);
  assert.deepEqual(a.groups().working, [], `${step}: Working is empty`);
}
checkFailure("an unread failure");
a.open("A2");
unread.delete("A2");
checkFailure("click the failure: read");
a.load("A2");
checkFailure("the failure loads its messages");
a.open("A1");
checkFailure("leave the failure");
a.open("A2");
checkFailure("click the failure again");
a = openServer("A");
checkFailure("come back to the failure");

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

// The same facts of the host give the same section, whatever the member does with the chat.
const { webMainTurns }: typeof import("../src/renderer/src/features/web-client/web-main-turns") = await import(
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/web-client/web-main-turns.ts")).href
);
type HostFacts = Pick<MainThreadInput, "failed" | "limited" | "workId" | "wait" | "backgroundWorkSince">;
type Section = keyof ReturnType<typeof groupSidebarChats>;
const wait: AgentQueueWait = {
  agentId: "bot",
  taskId: null,
  deliveryId: "delivery",
  state: "queued",
  reason: "usage-limit",
  since: ago(1),
};
const ended = [{ author: "agent", body: "Done.", turnId: "old", createdAt: ago(2), status: "completed" }];
const clickSteps: { chat: string; step: string; section: Section }[] = [];

function clicks(chat: string, facts: HostFacts, section: Section, preference: SidebarThreadPreference = {}) {
  let shown: SidebarThreadDisplay | undefined;
  let visits: ChatVisits = new Map();
  let isUnread = true;
  let messages: MainThreadInput["messages"] = [];
  const show = (step: string, open: boolean, now_: HostFacts, expected: Section, reconnecting = false) => {
    const next = sidebarMainThreadActivity({
      state: undefined,
      updatedAt: ago(1),
      lastMessageAt: ago(2),
      messages,
      userAuthor: "you",
      queue: [],
      unread: isUnread,
      ...now_,
    });
    const activity = sidebarThreadActivity({ ...next, reconnecting }, shown?.activity, now, open);
    shown = retainReconnectingThread({ activity, title: "bot", reconnectAt: undefined }, shown, now);
    const source = { key: "bot", activity: shown.activity, preference: { serverDecides: true, ...preference } };
    const state = chatPlaceState(sidebarChatItem(source), visits.get("bot"), now);
    visits = chatVisitsAfter(visits, open ? { key: "bot", state } : undefined, now);
    const groups = groupSidebarChats([source], now, visits);
    const names: Section[] = ["needsYou", "working", "done", "snoozed", "settled"];
    const actual = names.filter((name) => groups[name].length > 0);
    assert.deepEqual(actual, [expected], `${chat}, ${step}`);
    clickSteps.push({ chat, step, section: expected });
  };
  show("unread", false, facts, section);
  for (const round of [1, 2, 3]) {
    show(`click ${round}`, true, facts, section);
    isUnread = false;
    show(`read ${round}`, true, facts, section);
    messages = ended;
    show(`history ${round}`, true, facts, section);
    show(`leave ${round}`, false, facts, section);
    // The host sends nothing while it is away. The row keeps what it showed.
    show(`connection lost ${round}`, false, {}, section, true);
    show(`connection back ${round}`, false, facts, section);
    messages = [];
    isUnread = round < 3;
  }
  return show;
}

const live = { workId: "turn" } as const;
const show = clicks("failed", { failed: true }, "done");
show("the member sends again", true, live, "working");
show("the new run fails", true, { failed: true }, "done");
show("the new run works", true, live, "working");
show("the new run ends", true, {}, "done");
clicks("finished", {}, "done");
clicks("running", live, "working")("the run ends", false, {}, "done");
clicks("subagent after the turn", { backgroundWorkSince: now }, "working")("the subagent ends", false, {}, "done");
clicks("agent at its limit, no work waits", { limited: true }, "done");
clicks("failed at its limit, no work waits", { limited: true, failed: true }, "done");
clicks("limit holds a message", { limited: true, wait }, "working")("the limit resets", false, live, "working");
clicks("failed, settled by the member", { failed: true }, "settled", { settledAt: now, settledBy: "user" });
clicks("failed, snoozed", { failed: true }, "snoozed", { snoozed: { at: now, until: now + HOUR } });
clicks("running, snoozed", live, "snoozed", { snoozed: { at: now, until: now + HOUR } });

// The web client gets the running turns of all agents from the host. A page that loads after a click, or the
// old page of a chat that the member left, does not decide.
const stalePage = { bot: { page: { activeTurnId: "old" } } };
assert.equal(webMainTurns({ bot: "turn" }, {}).bot, "turn", "a chat that was never opened runs");
assert.equal(webMainTurns({}, stalePage).bot, undefined, "an old page does not keep an ended turn");
assert.equal(webMainTurns(null, stalePage).bot, "old", "the page counts before the first snapshot");

const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-done-stability-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "report.json"),
  `${JSON.stringify({ passed: true, steps, workingSteps, clickSteps }, null, 2)}\n`,
);
process.stdout.write(`Passed. ${steps.length + workingSteps.length + clickSteps.length} steps.\n`);
