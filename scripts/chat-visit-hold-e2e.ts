// Replays the visits of one member through the real chat lists: the shared rule of the bot list and the
// phone (`chatListSections`) and the real grouping of the left workspace sidebar (`groupSidebarChats`).
// A chat keeps its section and place when the member opens it, reads it and leaves it. A settle of the host
// shows only when the idle time after the leave is over. A chat that the member read goes to Settled after a
// day. A click never changes the order of the rows, also not the order of the bots in the folders.
// Run: bun scripts/chat-visit-hold-e2e.ts
// Writes .openbot-build/chat-visit-hold-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { THREAD_VISIT_HOLD_MS } from "@pokebots/contracts/ipc";
import {
  CHAT_DONE_MS,
  type ChatState,
  type ChatVisits,
  chatListSections,
  chatPlaceState,
  chatState,
  chatVisitsAfter,
} from "@pokebots/team-client/chat-state";
import {
  groupSidebarChats,
  type SidebarChatGroup,
  type SidebarChatSource,
  sidebarChatItem,
} from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import {
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarThreadActivity,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";

// Load the module at runtime to keep the JSX of its type imports out of the Node type checker.
interface BotChat {
  kind: "agent";
  id: string;
  agent: { updatedAt: string };
}
const { sidebarRecentChats }: { sidebarRecentChats: (chats: readonly BotChat[]) => BotChat[] } = await import(
  pathToFileURL(resolve(import.meta.dirname, "../packages/ui/src/features/sidebar/sidebar-recent-chats.ts")).href
);

const MINUTE = 60_000;
const start = Date.parse("2026-12-21T09:00:00.000Z");
const at = (minutes: number) => start + minutes * MINUTE;

/** The sidebar sections in display order. */
const SIDEBAR_GROUPS = [
  "needsYou",
  "done",
  "working",
  "snoozed",
  "settled",
] as const satisfies readonly SidebarChatGroup[];

/** The key of a chat as the sidebar makes it: the server, the agent and the thread. */
const chatKey = (serverId: string, agentId: string, threadId: string) => JSON.stringify([serverId, agentId, threadId]);

const done = (minutes: number, unread: boolean): SidebarThreadActivity => ({
  phase: "done",
  eventAt: at(minutes),
  unread,
});

/** One bot with five chats on a host that decides the settles (`thread-settlement-v1`). */
function botChats(): Map<string, SidebarChatSource> {
  const chats: [string, SidebarThreadActivity, SidebarThreadPreference][] = [
    ["main", done(-5, true), {}],
    ["report", done(-3, true), {}],
    ["notes", done(-20, false), {}],
    ["old", done(-120, false), { settledAt: at(-60), settledBy: "idle" }],
    ["draft", done(-200, false), {}],
  ];
  return new Map(
    chats.map(([thread, activity, preference]) => {
      const key = chatKey("server-1", "agent-1", thread);
      return [key, { key, activity, preference: { serverDecides: true, ...preference } }];
    }),
  );
}

interface Place {
  section: SidebarChatGroup | undefined;
  index: number;
  /** The state for the marks of the row: `doneUnread` shows the unread mark. */
  mark: ChatState | undefined;
}

/** One member on one device: the chats, the open chat and the visits, as the sidebar keeps them. */
class Member {
  visits: ChatVisits = new Map();
  open: string | undefined;
  constructor(readonly chats: Map<string, SidebarChatSource>) {}

  /** What the sidebar memo does when the open chat or its state changes. */
  sync(now: number) {
    const source = this.open ? this.chats.get(this.open) : undefined;
    const item = source && sidebarChatItem(source);
    this.visits = chatVisitsAfter(
      this.visits,
      item && { key: item.key, state: chatPlaceState(item, this.visits.get(item.key), now) },
      now,
    );
  }

  openChat(key: string | undefined, now: number) {
    this.open = key;
    this.sync(now);
  }

  change(
    key: string,
    patch: { activity?: Partial<SidebarThreadActivity>; preference?: SidebarThreadPreference },
    now: number,
  ) {
    const source = this.chats.get(key);
    assert.ok(source, `chat ${key} exists`);
    this.chats.set(key, {
      ...source,
      activity: { ...source.activity, ...patch.activity },
      preference: { ...source.preference, ...patch.preference },
    });
    this.sync(now);
  }

  /** The place of a chat in the shared list. */
  shared(key: string, now: number): Place {
    const sections = chatListSections([...this.chats.values()].map(sidebarChatItem), now, this.visits);
    for (const section of ["working", "done", "settled"] as const) {
      const index = sections[section].findIndex((row) => row.chat.key === key);
      if (index >= 0) return { section, index, mark: sections[section][index]?.state };
    }
    return { section: undefined, index: -1, mark: undefined };
  }

  /** The place of a chat in the left workspace sidebar. */
  sidebar(key: string, now: number): Place {
    const groups = groupSidebarChats([...this.chats.values()], now, this.visits);
    for (const group of SIDEBAR_GROUPS) {
      const index = groups[group].findIndex((row) => row.key === key);
      if (index < 0) continue;
      // As the row does: the state of the visited chat gives the marks.
      const item = groups[group][index];
      return { section: group, index, mark: item && chatState(item) };
    }
    return { section: undefined, index: -1, mark: undefined };
  }

  /** The place in both lists. The two lists must agree on the section. */
  place(key: string, now: number): { shared: Place; sidebar: Place } {
    const shared = this.shared(key, now);
    const sidebar = this.sidebar(key, now);
    assert.equal(sidebar.section, shared.section, `${key}: the sidebar and the shared list agree`);
    return { shared, sidebar };
  }
}

const report = new Map<string, unknown>();
const MAIN = chatKey("server-1", "agent-1", "main");
const OLD = chatKey("server-1", "agent-1", "old");
const NOTES = chatKey("server-1", "agent-1", "notes");

// 1. A Done chat that the member opens and reads keeps its section and index, without the unread mark.
const member = new Member(botChats());
let now = at(0);
const before = member.place(MAIN, now);
assert.equal(before.shared.section, "done");
assert.equal(before.shared.mark, "doneUnread");
member.openChat(MAIN, now);
now = at(1);
member.change(MAIN, { activity: { unread: false } }, now);
const read = member.place(MAIN, now);
report.set("read", read);
assert.equal(read.shared.section, "done", "1: a read Done chat stays in Done while open");
assert.equal(read.shared.index, before.shared.index, "1: same index in the shared list");
assert.equal(read.sidebar.index, before.sidebar.index, "1: same index in the sidebar");
assert.equal(read.shared.mark, "quiet", "1: no unread mark in the shared list");
assert.equal(read.sidebar.mark, "quiet", "1: no unread mark in the sidebar");

// 2. The host settles it while it is open: it does not go to Settled.
now = at(31);
member.change(MAIN, { preference: { settledAt: at(31), settledBy: "idle" } }, now);
const hostSettled = member.place(MAIN, now);
report.set("hostSettledWhileOpen", hostSettled);
assert.notEqual(hostSettled.shared.section, "settled", "2: a host settle does not show while open");
assert.equal(hostSettled.shared.section, "done", "2: it stays in Done");

// 3. A settle by the member while it is open shows at once (on a copy, so the replay goes on).
{
  const copy = new Member(new Map(member.chats));
  copy.visits = member.visits;
  copy.open = member.open;
  copy.change(MAIN, { preference: { settledAt: at(32), settledBy: "user" } }, at(32));
  const own = copy.place(MAIN, at(32));
  report.set("memberSettledWhileOpen", own);
  assert.equal(own.shared.section, "settled", "3: the member's own settle shows at once");
}

// 4. The member leaves at L (opens another chat): the chat keeps its section and index, with no mark.
const leave = at(40);
member.openChat(NOTES, leave);
const left = member.place(MAIN, leave);
report.set("afterLeave", left);
assert.equal(left.shared.section, "done", "4: after the leave the chat is still in Done");
assert.equal(left.shared.index, before.shared.index, "4: the same index in the shared list");
assert.equal(left.shared.mark, "quiet", "4: no unread mark");

// 5. The host settle shows only when the idle time after the leave is over.
const early = member.place(MAIN, leave + THREAD_VISIT_HOLD_MS - MINUTE);
const late = member.place(MAIN, leave + THREAD_VISIT_HOLD_MS + MINUTE);
report.set("holdEnd", { early, late });
assert.notEqual(early.shared.section, "settled", "5: not settled 1 minute before the end of the hold");
assert.equal(late.shared.section, "settled", "5: settled 1 minute after the end of the hold");

// 6. A chat opened from Settled stays in Settled while open and after the leave.
now = at(50);
assert.equal(member.place(OLD, now).shared.section, "settled");
member.openChat(OLD, now);
const openSettled = member.place(OLD, now);
member.openChat(NOTES, at(51));
const leftSettled = member.place(OLD, at(51));
report.set("settledVisit", { open: openSettled, left: leftSettled });
assert.equal(openSettled.shared.section, "settled", "6: a Settled chat stays in Settled while open");
assert.equal(leftSettled.shared.section, "settled", "6: and after the leave");

// 7. New work on a visited chat puts it in Working.
now = at(60);
member.change(MAIN, { activity: { phase: "working", eventAt: now, workId: "turn-2" } }, now);
const working = member.place(MAIN, now);
report.set("newWork", working);
assert.equal(working.shared.section, "working", "7: new work puts a visited chat in Working");

// The visit key holds the server and the agent: the main chat of the same agent id on another server
// does not get the hold of this one.
{
  const other = chatKey("server-2", "agent-1", "main");
  const chats = botChats();
  chats.set(other, { key: other, activity: done(-4, true), preference: { serverDecides: true } });
  const two = new Member(chats);
  two.openChat(MAIN, at(0));
  two.change(other, { activity: { unread: false } }, at(1));
  two.change(other, { preference: { settledAt: at(2), settledBy: "idle" } }, at(2));
  assert.equal(two.place(other, at(2)).shared.section, "settled", "keys: a settle on another server is not held");
}

// 8. The member opens and reads every row of Working and Done, one after the other. No row moves.
{
  const chats = botChats();
  const add = (thread: string, activity: SidebarThreadActivity) => {
    const key = chatKey("server-1", "agent-1", thread);
    chats.set(key, { key, activity, preference: { serverDecides: true } });
  };
  add("build", { phase: "working", eventAt: at(-1), startedAt: at(-30), unread: false });
  add("review", { phase: "working", eventAt: at(-2), startedAt: at(-10), unread: false });
  add("question", { phase: "waiting", eventAt: at(-90), unread: false });
  const reader = new Member(chats);
  const order = (time: number) => {
    const groups = groupSidebarChats([...reader.chats.values()], time, reader.visits);
    return Object.fromEntries(SIDEBAR_GROUPS.map((group) => [group, groups[group].map((row) => row.key)]));
  };
  const first = order(at(0));
  report.set("order", first);
  const thread = (key: string | undefined) => key && JSON.parse(key)[2];
  assert.deepEqual(first.needsYou?.map(thread), ["question"]);
  assert.deepEqual(first.working?.map(thread), ["review", "build"]);
  let minute = 0;
  for (const key of [...(first.needsYou ?? []), ...(first.done ?? []), ...(first.working ?? [])]) {
    minute += 1;
    reader.openChat(key, at(minute));
    const activity = reader.chats.get(key)?.activity;
    assert.ok(activity);
    // The messages of the chat load after the click, so the client learns its phase and that it was read.
    const loaded = sidebarThreadActivity({ ...activity, unread: false }, activity, at(minute));
    reader.change(key, { activity: loaded }, at(minute));
    assert.deepEqual(order(at(minute)), first, `8: a click on ${thread(key)} moves no row`);
  }
  // The steps of the work do not swap the rows either.
  const build = chatKey("server-1", "agent-1", "build");
  reader.change(build, { activity: { eventAt: at(minute), step: "editing" } }, at(minute));
  assert.deepEqual(order(at(minute)), first, "8: a step of the work moves no row");
}

// Requests move out of Working until answered. A failure is finished work, and a limit holds work.
for (const waitReason of ["question", "approval", "takeover"] as const) {
  const groups = (phase: SidebarThreadActivity["phase"]) =>
    groupSidebarChats(
      [{ key: MAIN, activity: { phase, waitReason, eventAt: now, unread: true }, preference: {} }],
      now,
    );
  const waiting = groups("waiting");
  assert.equal(waiting.needsYou.length, 1);
  assert.equal(waiting.working.length, 0);
  for (const phase of ["working", "failed", "limited", "done"] as const) {
    const next = groups(phase);
    assert.equal(next.needsYou.length, 0);
    assert.equal(next[phase === "done" || phase === "failed" ? "done" : "working"].length, 1);
  }
}

// 9. A load that shows that a chat ended long ago is not an event. The end of work is.
{
  const idle: SidebarThreadActivity = { phase: "idle", eventAt: at(-60), unread: false };
  assert.equal(
    sidebarThreadActivity({ ...idle, phase: "done" }, idle, at(0)).eventAt,
    at(-60),
    "9: a load is no event",
  );
  // The messages that load after a click show a later end of the last turn. The row keeps its time.
  const known: SidebarThreadActivity = { phase: "done", eventAt: at(-60), unread: false };
  const loaded = { ...known, eventAt: at(-50), userAt: at(-55) };
  const opened = sidebarThreadActivity(loaded, known, at(0), true);
  const after = sidebarThreadActivity(loaded, opened, at(1));
  for (const row of [opened, after])
    assert.equal(
      sidebarChatItem({ key: "row", activity: row, preference: {} }).changedAt,
      at(-60),
      "9: loaded history",
    );
  assert.equal(sidebarThreadActivity({ ...loaded, eventAt: at(2) }, after, at(2)).eventAt, at(2), "9: a new message");
  const work: SidebarThreadActivity = { ...idle, phase: "working" };
  assert.equal(sidebarThreadActivity({ ...idle, phase: "done" }, work, at(0)).eventAt, at(0), "9: an end is an event");
}

// 10. A chat that the member read goes to Settled a day after its last change. An unread chat stays in Done.
{
  const old = new Member(botChats());
  const time = at(-20) + CHAT_DONE_MS;
  assert.equal(old.place(NOTES, time - MINUTE).shared.section, "done", "10: a read chat is in Done for a day");
  assert.equal(old.place(NOTES, time).shared.section, "settled", "10: then it is in Settled");
  assert.equal(old.place(MAIN, time + CHAT_DONE_MS).shared.section, "done", "10: an unread chat stays in Done");
  old.openChat(NOTES, time);
  assert.equal(old.place(NOTES, time).shared.section, "settled", "10: a click does not move it out of Settled");
  old.change(NOTES, { preference: { reopenedAt: time } }, time);
  assert.equal(old.place(NOTES, time).shared.section, "done", "10: the member brings it back to Done");
}

// 11. A bot with no conversation has no row in the sections.
{
  const empty = chatKey("server-1", "agent-2", "main");
  const source: SidebarChatSource = {
    key: empty,
    activity: { ...done(0, false), phase: "idle", eventAtIsFallback: true },
    preference: { serverDecides: true },
  };
  const visits = chatVisitsAfter(new Map(), { key: empty, state: "quiet" }, at(0));
  for (const items of Object.values(groupSidebarChats([source], at(0), visits))) assert.deepEqual(items, []);
}

// 12. The bots in the folders: the last message gives the order, whatever the client knows of their threads.
{
  const bot = (id: string, minutes: number): BotChat => ({
    kind: "agent",
    id,
    agent: { updatedAt: new Date(at(minutes)).toISOString() },
  });
  const ids = (chats: BotChat[]) => sidebarRecentChats(chats).map((chat) => chat.id);
  assert.deepEqual(ids([bot("a", -3), bot("b", -1), bot("c", -2)]), ["b", "c", "a"], "12: the newest message first");
  assert.deepEqual(ids([bot("a", 0), bot("b", -1), bot("c", -2)]), ["a", "b", "c"], "12: a new message moves a bot");
}

const output = resolve(import.meta.dirname, "../.openbot-build/chat-visit-hold-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "report.json"),
  `${JSON.stringify({ passed: true, ...Object.fromEntries(report) }, null, 2)}\n`,
);
process.stdout.write(`Passed. After leave: ${JSON.stringify(report.get("afterLeave"))}\n`);
