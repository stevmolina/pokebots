// Replays a server start through the real sidebar helpers: a saved frame first, then the live list.
// Empty chats must stay out of Done, and real chats keep their own time and order.
// Run: bun scripts/sidebar-done-reconnect-e2e.ts
// Writes .openbot-build/sidebar-done-reconnect-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  retainReconnectingThread,
  type SidebarShelf,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadSettlePatch,
  sidebarThreadShelfGroups,
  sidebarThreadSnoozePatch,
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

function shelves(rows: Row[], at: number): Partial<Record<SidebarShelf, string[]>> {
  const placement: Partial<Record<SidebarShelf, string[]>> = {};
  for (const group of sidebarThreadShelfGroups(rows, at)) placement[group.shelf] = group.rows.map((row) => row.key);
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
  let placement = shelves(toRows(shown), now);
  report.set(`${source}:afterLoad`, placement);
  assert.deepEqual(placement.done, ["portfolio", "picanthon", "chief"], `${source}: only real chats are in Done`);
  for (const id of empty) {
    assert.equal(shown.get(id)?.phase, "idle", `${source}: ${id} has no history`);
    assert.ok(placement.settled?.includes(id), `${source}: ${id} stays out of Done`);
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
  placement = shelves(toRows(held), now);
  assert.deepEqual(placement.done, ["portfolio", "picanthon", "chief"], `${source}: reconnect keeps the order`);
  advance(shown, read(true), now); // The live list arrives again after the reconnect.
  assert.deepEqual(shelves(toRows(shown), now).done, ["portfolio", "picanthon", "chief"]);

  // 3. A real new reply in an empty chat puts it in Done at the time of the reply.
  advance(shown, read(true, { finance: { reply: ago(1) } }), now);
  placement = shelves(toRows(shown), now);
  report.set(`${source}:afterReply`, placement);
  assert.deepEqual(placement.done, ["finance", "portfolio", "picanthon", "chief"], `${source}: a reply enters Done`);
  assert.equal(shown.get("finance")?.eventAt, now - MINUTE);

  // 4. A turn on an empty chat shows Working, and Done once it ends.
  advance(shown, read(true, { "agency-proposal": { workId: "turn-1" } }), now);
  assert.deepEqual(shelves(toRows(shown), now).working, ["agency-proposal"], `${source}: a turn shows Working`);
  advance(shown, read(true, { "agency-proposal": { reply: ago(0) } }), now + MINUTE);
  assert.equal(shelves(toRows(shown), now + MINUTE).done?.[0], "agency-proposal", `${source}: the turn ends in Done`);

  // 5. Settle, reopen, and a reply after a settle.
  const at = now + 2 * MINUTE;
  const portfolio = shown.get("portfolio");
  assert.ok(portfolio, `${source}: portfolio is shown`);
  let preference: SidebarThreadPreference = sidebarThreadSettlePatch(portfolio, at);
  assert.ok(shelves([{ key: "portfolio", activity: portfolio, preference }], at).settled?.includes("portfolio"));
  preference = { ...preference, ...sidebarThreadUnsettlePatch(at) };
  assert.ok(shelves([{ key: "portfolio", activity: portfolio, preference }], at).done?.includes("portfolio"));
  preference = sidebarThreadSettlePatch(portfolio, at);
  const replied = sidebarThreadActivity(
    readAgent("portfolio", true, source, { reply: new Date(at + MINUTE).toISOString() }),
    portfolio,
    at + MINUTE,
  );
  assert.ok(
    shelves([{ key: "portfolio", activity: replied, preference }], at + MINUTE).done?.includes("portfolio"),
    `${source}: a reply after a settle reopens the chat`,
  );
  assert.deepEqual(sidebarStaleThreadPatch({ activity: replied, settledAt: preference.settledAt, now: at + MINUTE }), {
    settledAt: undefined,
  });

  // 6. Snooze hides the chat, and a reply after the snooze wakes it.
  const snooze = sidebarThreadSnoozePatch("hour", portfolio, at);
  assert.ok(
    shelves([{ key: "portfolio", activity: portfolio, preference: snooze }], at).snoozed?.includes("portfolio"),
  );
  assert.ok(
    shelves(
      [{ key: "portfolio", activity: { ...portfolio, userAt: at + MINUTE }, preference: snooze }],
      at + MINUTE,
    ).done?.includes("portfolio"),
    `${source}: a new message wakes a snooze`,
  );
}

const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-done-reconnect-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "report.json"),
  `${JSON.stringify({ passed: true, ...Object.fromEntries(report) }, null, 2)}\n`,
);
process.stdout.write(`Passed. After load: ${JSON.stringify(report.get("web:afterLoad"))}\n`);
