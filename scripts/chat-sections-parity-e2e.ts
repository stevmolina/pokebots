// Puts the same chats through the sections of the desktop sidebar (`groupSidebarChats`) and of the phone
// (`agentChats`, `visitedChats`, `mobileActivityItems`, `mobileSettledItems`), and checks that both give
// the same section for each case. The time of an own chat comes to the phone from a runtime snapshot.
// Run: bun scripts/chat-sections-parity-e2e.ts
// Writes .openbot-build/chat-sections-parity-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type ChatVisits, chatVisitsAfter } from "@pokebots/team-client/chat-state";
import { groupSidebarChats, type SidebarChatGroup } from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import type { SidebarThreadPhase } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";

type VisitState = Parameters<typeof groupSidebarChats>[2] extends ReadonlyMap<string, infer Visit> | undefined
  ? Visit extends { openedState: infer State }
    ? State
    : never
  : never;
interface PhoneChat {
  key: string;
  task: { id: string } | null;
}
interface PhoneItem {
  kind: string;
  id: string;
}
interface PhoneBot {
  id: string;
  serverId: string;
  updatedAt: string;
}
/** The inputs of `agentChats`; the phone type is `ChatFacts`. */
interface PhoneFacts {
  [fact: string]: (...args: never[]) => unknown;
}

// Load the modules at runtime to keep the mobile app out of the Node type checker.
const load = (path: string) =>
  import(pathToFileURL(resolve(import.meta.dirname, "../apps/mobile/src/features/workspace/model", path)).href);
const {
  agentChats,
  mainMessageTimes,
  visitedChats,
}: {
  agentChats: (agents: readonly PhoneBot[], facts: PhoneFacts) => PhoneChat[];
  mainMessageTimes: (latest: readonly { agentId: string; createdAt: string }[]) => Record<string, number>;
  visitedChats: (chats: readonly PhoneChat[], visits: ChatVisits, now: number) => PhoneChat[];
} = await load("chats.ts");
const {
  mobileActivityItems,
  mobileSettledItems,
}: {
  mobileActivityItems: (chats: readonly PhoneChat[], closed: ReadonlySet<string>) => PhoneItem[];
  mobileSettledItems: (chats: readonly PhoneChat[], closed: boolean, pages: number) => PhoneItem[];
} = await load("chat-sections.ts");

const HOUR = 60 * 60_000;
const SIDEBAR_GROUPS = ["needsYou", "working", "done", "snoozed", "settled"] as const;
const now = Date.parse("2026-12-22T12:00:00.000Z");
const iso = (hours: number) => new Date(now - hours * HOUR).toISOString();

type Section = SidebarChatGroup | "none";

const HEADINGS: Record<string, Section> = {
  needsYou: "needsYou",
  doneUnread: "done",
  working: "working",
  snoozed: "snoozed",
};

interface Case {
  name: string;
  /** The bot's own chat. Else a side thread. */
  main?: boolean;
  phase: SidebarThreadPhase;
  /** Hours since the last message. Undefined for a chat with no conversation. */
  age?: number;
  unread?: boolean;
  settled?: "user" | "idle";
  snoozed?: boolean;
  /** The member opened the chat and left it now. */
  opened?: boolean;
  /** The host sent no message time to the phone yet. */
  noTime?: boolean;
  expected: Section;
}

const cases: Case[] = [];
for (const main of [false, true]) {
  const chat = main ? "main chat" : "side chat";
  const add = (name: string, rest: Omit<Case, "name" | "main">) =>
    cases.push({ name: `${chat}, ${name}`, main, ...rest });
  // The own chat of a bot has no `done` phase: it rests as `idle`.
  const rest = main ? "idle" : "done";
  add("read, finished 2h ago", { phase: rest, age: 2, expected: "done" });
  add("read, finished 30h ago", { phase: rest, age: 30, expected: "settled" });
  add("unread, finished 2h ago", { phase: rest, age: 2, unread: true, expected: "done" });
  add("unread, finished 30h ago", { phase: rest, age: 30, unread: true, expected: "done" });
  add("settled by user", { phase: rest, age: 2, settled: "user", expected: "settled" });
  add("settled by host", { phase: rest, age: 30, settled: "idle", expected: "settled" });
  add("waiting", { phase: "waiting", age: 1, expected: "needsYou" });
  add("working", { phase: "working", age: 1, expected: "working" });
  add("unread, snoozed", { phase: rest, age: 2, unread: true, snoozed: true, expected: "snoozed" });
  add("working, snoozed", { phase: "working", age: 1, snoozed: true, expected: "snoozed" });
  add("waiting, snoozed", { phase: "waiting", age: 1, snoozed: true, expected: "snoozed" });
  add("settled, snoozed", { phase: rest, age: 2, settled: "user", snoozed: true, expected: "settled" });
  add("opened then read, 2h ago", { phase: rest, age: 2, opened: true, expected: "done" });
}
cases.push(
  { name: "side chat, failed, unread", phase: "failed", age: 2, unread: true, expected: "done" },
  { name: "side chat, failed, read", phase: "failed", age: 2, expected: "done" },
  { name: "side chat, failed, opened then read", phase: "failed", age: 2, opened: true, expected: "done" },
  { name: "side chat, failed, read, 30h ago", phase: "failed", age: 30, expected: "settled" },
  { name: "side chat, failed, settled by user", phase: "failed", age: 2, settled: "user", expected: "settled" },
  { name: "side chat, failed, snoozed", phase: "failed", age: 2, snoozed: true, expected: "snoozed" },
  { name: "side chat, limit holds it, unread", phase: "limited", age: 2, unread: true, expected: "working" },
  { name: "side chat, limit holds it, read", phase: "limited", age: 2, expected: "working" },
  { name: "main chat, failed, unread", main: true, phase: "failed", age: 2, unread: true, expected: "done" },
  { name: "main chat, failed, read", main: true, phase: "failed", age: 2, expected: "done" },
  { name: "bot with no conversation", main: true, phase: "idle", expected: "none" },
  { name: "bot with no conversation, opened", main: true, phase: "idle", opened: true, expected: "none" },
);

const preference = (test: Case) => ({
  serverDecides: true,
  ...(test.settled ? { settledAt: now - (test.age ?? 0) * HOUR, settledBy: test.settled } : {}),
  ...(test.snoozed ? { snoozed: { at: now - HOUR, until: now + HOUR } } : {}),
});

function desktop(test: Case): Section {
  const groups = groupSidebarChats(
    [
      {
        key: "chat",
        activity: {
          phase: test.phase,
          // With no conversation, the desktop has only the time of the bot profile.
          eventAt: now - (test.age ?? 1) * HOUR,
          eventAtIsFallback: test.age === undefined,
          unread: !!test.unread,
        },
        preference: preference(test),
      },
    ],
    now,
    test.opened ? visitsOf("chat", "quiet") : undefined,
  );
  const found = Object.entries(groups).filter(([, rows]) => rows.length > 0);
  assert.ok(found.length <= 1, `${test.name}: desktop gives more than one section`);
  return SIDEBAR_GROUPS.find((group) => group === found[0]?.[0]) ?? "none";
}

function visitsOf(key: string, state: VisitState): ChatVisits {
  return chatVisitsAfter(chatVisitsAfter(new Map(), { key, state }, now), undefined, now);
}

function phone(test: Case, visitState: VisitState = "quiet"): Section {
  const id = test.main ? "main" : "task";
  const task = {
    id: "task",
    threadId: "thread",
    state: test.phase === "working" ? "running" : test.phase === "limited" ? "queued" : "idle",
    hold: test.phase === "limited" ? "usage-limit" : null,
    queuedMessages: [],
    outcome: test.phase === "done" || test.phase === "failed" ? (test.phase === "done" ? "completed" : "failed") : null,
    updatedAt: iso(test.age ?? 1),
  };
  const messageAt = mainMessageTimes(
    test.main && test.age !== undefined && !test.noTime ? [{ agentId: "bot", createdAt: iso(test.age) }] : [],
  );
  const visits = test.opened ? visitsOf(`server:bot:${id}`, visitState) : new Map();
  const chats = visitedChats(
    agentChats([{ id: "bot", serverId: "server", updatedAt: iso(1) }], {
      live: () => true,
      tasks: () => (test.main ? [] : [task]),
      activity: () =>
        test.main && (test.phase === "working" || test.phase === "waiting")
          ? { working: test.phase === "working", wait: test.phase === "waiting" ? "question" : undefined }
          : undefined,
      taskWait: () => (test.phase === "waiting" ? "question" : undefined),
      background: () => false,
      failed: () => !!test.main && test.phase === "failed",
      unread: (_agent: PhoneBot, chatId: string) => !!test.unread && chatId === id,
      settledBy: (_server: string, _agent: string, chatId: string) =>
        chatId === id && test.settled ? (test.settled === "user" ? "user" : "host") : undefined,
      reopenedAt: () => undefined,
      snoozedUntil: (_agent: PhoneBot, chatId: string) => (test.snoozed && chatId === id ? now + HOUR : undefined),
      mainMessageAt: () => messageAt.bot,
    }),
    visits,
    now,
  ).filter((chat) => (chat.task === null) === !!test.main);
  // Open every section, so each chat has its row.
  const items = [...mobileActivityItems(chats, new Set(["snoozed:open"])), ...mobileSettledItems(chats, false, 1)];
  const sections: Section[] = [];
  let heading: Section = "none";
  for (const item of items) {
    if (item.kind === "activity") heading = HEADINGS[item.id] ?? "none";
    else if (item.kind === "settled") heading = "settled";
    else if (item.kind === "chat") sections.push(heading);
  }
  assert.ok(sections.length <= 1, `${test.name}: the phone gives more than one row`);
  return sections[0] ?? "none";
}

const rows: { case: string; desktop: Section | null; phone: Section; expected: Section }[] = [];
for (const test of cases) {
  rows.push({ case: test.name, desktop: desktop(test), phone: phone(test), expected: test.expected });
}

// A main chat with no message time, as before the first snapshot: a read or a visit does not move it in or
// out of Done. Only the phone has this case.
for (const [name, extra, visitState, expected] of [
  ["read", {}, "quiet", "none"],
  ["read and opened", { opened: true }, "quiet", "none"],
  ["unread", { unread: true }, "quiet", "done"],
  ["unread, opened then read", { opened: true }, "doneUnread", "done"],
] as const) {
  const test: Case = {
    name: `main chat, no time, ${name}`,
    main: true,
    noTime: true,
    phase: "idle",
    age: 2,
    expected,
    ...extra,
  };
  rows.push({ case: test.name, desktop: null, phone: phone(test, visitState), expected });
}

const failures = rows.filter(
  (row) => row.phone !== row.expected || (row.desktop !== null && row.desktop !== row.expected),
);
const output = resolve(import.meta.dirname, "../.openbot-build/chat-sections-parity-e2e");
await mkdir(output, { recursive: true });
await writeFile(join(output, "report.json"), `${JSON.stringify({ passed: failures.length === 0, rows }, null, 2)}\n`);
assert.deepEqual(failures, [], "The phone and the desktop give different sections.");
process.stdout.write(`chat sections parity: ${rows.length} cases passed\n`);
