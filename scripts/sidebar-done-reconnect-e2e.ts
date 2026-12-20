// Replays a server start through the real sidebar helpers: a saved frame first, then the live list.
// The sections come from the shared chat rule. Empty chats must stay out of Working, real chats keep
// their own time and order, and settle, unsettle and undo move a chat between the sections.
// Run: bun scripts/sidebar-done-reconnect-e2e.ts
// Writes .openbot-build/sidebar-done-reconnect-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ChatState } from "@pokebots/team-client/chat-state";
import { sidebarChatState } from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadSettlePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";

// Load the renderer module at runtime to keep its JSX dependencies out of the Node type checker.
const {
  sidebarMainThreadActivity,
}: {
  sidebarMainThreadActivity: (input: {
    state: undefined;
    updatedAt: string;
    lastMessageAt?: string;
    messages: readonly { author: string; body?: string; status?: string; createdAt: string }[];
    userAuthor: "you";
    queue: readonly [];
    workId?: string;
    unread: boolean;
  }) => SidebarThreadActivity;
} = await import(
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/sidebar/sidebar-active-threads.ts")).href
);

const MINUTE = 60_000;
const now = Date.parse("2026-12-11T21:15:00.000Z");
const ago = (minutes: number) => new Date(now - minutes * MINUTE).toISOString();
// The profile of an agent that was last edited long ago. It holds no chat time.
const profileUpdatedAt = "2026-11-10T12:00:00.000Z";

// Three chats that never had a message, and three real ones.
const empty = ["slack-orchestrator", "agency-proposal", "finance"];
const real: Record<string, number> = { portfolio: 36, picanthon: 43, chief: 59 };
const ids = [...empty, ...Object.keys(real)];

type Source = "web" | "desktop";

/** One agent as the sidebar reads it. `live` is false for the saved frame, which holds no chat time. */
function readAgent(id: string, live: boolean, source: Source, extra: { workId?: string; reply?: string } = {}) {
  const minutes = real[id];
  const chatAt = extra.reply ?? (live && minutes !== undefined ? ago(minutes) : undefined);
  return sidebarMainThreadActivity({
    state: undefined,
    updatedAt: profileUpdatedAt,
    // The web client and the all-machines view read the time of the latest message.
    ...(source === "web" && chatAt ? { lastMessageAt: chatAt } : {}),
    // The desktop reads the latest message that the runtime snapshot put in the chat.
    messages:
      source === "desktop" && chatAt
        ? [{ author: "assistant", status: "completed", createdAt: chatAt, body: "hi" }]
        : [],
    userAuthor: "you",
    queue: [],
    ...(extra.workId ? { workId: extra.workId } : {}),
    unread: false,
  });
}

interface Row {
  key: string;
  activity: SidebarThreadActivity;
  preference: SidebarThreadPreference;
}

/**
 * The keys of each state, the newest change first, as the sidebar lists them: Working holds the chats
 * that need the user, work or have an unread reply; Settled holds the settled ones; a quiet chat shows
 * only under its bot.
 */
function shelves(rows: Row[]): Partial<Record<ChatState, string[]>> {
  const placement: Partial<Record<ChatState, string[]>> = {};
  const sorted = [...rows].sort(
    (a, b) =>
      Math.max(b.activity.eventAt, b.activity.startedAt ?? 0) -
        Math.max(a.activity.eventAt, a.activity.startedAt ?? 0) || a.key.localeCompare(b.key),
  );
  for (const row of sorted) {
    const state = sidebarChatState(row);
    placement[state] = [...(placement[state] ?? []), row.key];
  }
  return placement;
}

/** The sidebar keeps the shown activity of each row and feeds it back with the next read. */
function advance(shown: Map<string, SidebarThreadActivity>, next: Map<string, SidebarThreadActivity>, at: number) {
  for (const [id, activity] of next) shown.set(id, sidebarThreadActivity(activity, shown.get(id), at));
}

const toRows = (shown: Map<string, SidebarThreadActivity>, preferences: Record<string, SidebarThreadPreference> = {}) =>
  [...shown].map(([key, activity]) => ({ key, activity, preference: preferences[key] ?? {} }));

const report = new Map<string, unknown>();

for (const source of ["web", "desktop"] as const) {
  const shown = new Map<string, SidebarThreadActivity>();
  const read = (live: boolean, extra: Record<string, { workId?: string; reply?: string }> = {}) =>
    new Map(ids.map((id) => [id, readAgent(id, live, source, extra[id])]));

  // 1. The saved frame, then the live list, a moment later.
  advance(shown, read(false), now - 5 * MINUTE);
  advance(shown, read(true), now - 3 * MINUTE);
  let placement = shelves(toRows(shown));
  report.set(`${source}:afterLoad`, placement);
  assert.equal(placement.working, undefined, `${source}: no chat is in Working after a load`);
  assert.deepEqual(placement.quiet?.slice(0, 3), ["portfolio", "picanthon", "chief"], `${source}: real chats first`);
  for (const id of empty) {
    assert.equal(shown.get(id)?.phase, "idle", `${source}: ${id} has no history`);
    assert.ok(placement.quiet?.includes(id), `${source}: ${id} shows only under its bot`);
    assert.equal(shown.get(id)?.eventAt, Date.parse(profileUpdatedAt), `${source}: ${id} keeps its profile time`);
  }
  for (const [id, minutes] of Object.entries(real)) {
    assert.equal(shown.get(id)?.eventAt, now - minutes * MINUTE, `${source}: ${id} keeps its chat time`);
  }

  // 2. A server that reconnects keeps what the row showed, and the order does not move.
  const held = new Map(
    [...shown].map(([id, activity]) => [
      id,
      retainReconnectingThread(
        { activity: { ...activity, reconnecting: true }, title: id, reconnectAt: undefined },
        { activity, title: id, reconnectAt: undefined },
        now,
      ).activity,
    ]),
  );
  placement = shelves(toRows(held));
  assert.deepEqual(
    placement.quiet?.slice(0, 3),
    ["portfolio", "picanthon", "chief"],
    `${source}: reconnect keeps the order`,
  );
  advance(shown, read(true), now); // The live list arrives again after the reconnect.
  assert.deepEqual(shelves(toRows(shown)).quiet?.slice(0, 3), ["portfolio", "picanthon", "chief"]);

  // 3. A real new reply in an empty chat puts it first, at the time of the reply.
  advance(shown, read(true, { finance: { reply: ago(1) } }), now);
  placement = shelves(toRows(shown));
  report.set(`${source}:afterReply`, placement);
  assert.deepEqual(placement.quiet?.slice(0, 4), ["finance", "portfolio", "picanthon", "chief"], `${source}: a reply`);
  assert.equal(shown.get("finance")?.eventAt, now - MINUTE);

  // 4. A turn on an empty chat shows in Working, and leaves it once it ends.
  advance(shown, read(true, { "agency-proposal": { workId: "turn-1" } }), now);
  assert.deepEqual(shelves(toRows(shown)).working, ["agency-proposal"], `${source}: a turn shows Working`);
  advance(shown, read(true, { "agency-proposal": { reply: ago(0) } }), now + MINUTE);
  const ended = shelves(toRows(shown));
  assert.equal(ended.working, undefined, `${source}: the turn leaves Working`);
  assert.equal(ended.quiet?.[0], "agency-proposal", `${source}: the ended turn is the newest chat`);

  // 5. Settle, unsettle, undo of a settle, and a reply after a settle.
  const at = now + 2 * MINUTE;
  const portfolio = shown.get("portfolio");
  assert.ok(portfolio, `${source}: portfolio is shown`);
  let preference: SidebarThreadPreference = sidebarThreadSettlePatch(portfolio, at);
  assert.ok(shelves([{ key: "portfolio", activity: portfolio, preference }]).settled?.includes("portfolio"));
  preference = { ...preference, ...sidebarThreadUnsettlePatch(at) };
  assert.ok(shelves([{ key: "portfolio", activity: portfolio, preference }]).quiet?.includes("portfolio"));
  const before = preference;
  preference = { ...preference, ...sidebarThreadSettlePatch(portfolio, at) };
  const undone = { ...preference, ...sidebarThreadUndoSettlePatch(before) };
  assert.ok(
    shelves([{ key: "portfolio", activity: portfolio, preference: undone }]).quiet?.includes("portfolio"),
    `${source}: undo puts the chat back`,
  );
  preference = sidebarThreadSettlePatch(portfolio, at);
  const replied = sidebarThreadActivity(
    readAgent("portfolio", true, source, { reply: new Date(at + MINUTE).toISOString() }),
    portfolio,
    at + MINUTE,
  );
  assert.ok(
    shelves([{ key: "portfolio", activity: replied, preference }]).quiet?.includes("portfolio"),
    `${source}: a reply after a settle reopens the chat`,
  );
  assert.deepEqual(sidebarStaleThreadPatch({ activity: replied, settledAt: preference.settledAt, now: at + MINUTE }), {
    settledAt: undefined,
  });

  // 6. A snooze from an older version does not hide the chat: it stays where the rule puts it.
  const snoozed: SidebarThreadPreference = { snoozed: { at, until: at + 60 * MINUTE } };
  assert.ok(
    shelves([
      { key: "portfolio", activity: { ...portfolio, phase: "working" }, preference: snoozed },
    ]).working?.includes("portfolio"),
    `${source}: a snoozed chat that works shows in Working`,
  );
}

const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-done-reconnect-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "report.json"),
  `${JSON.stringify({ passed: true, ...Object.fromEntries(report) }, null, 2)}\n`,
);
process.stdout.write(`Passed. After load: ${JSON.stringify(report.get("web:afterLoad"))}\n`);
