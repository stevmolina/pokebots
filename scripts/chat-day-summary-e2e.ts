// Checks the desktop chat day summary without a window.
// Steps: 1. One local day folds closed completed routines and closed completed messages between
// agents into one row, and leaves the conversation in place; 2. a second local day is a second
// row; 3. running work stays; 4. closed failures of one routine and one outcome share one row,
// and a single failure stays one row; 5. an unread message splits the day; 6. an open item stays
// out of the summary; 7. an open summary draws each entry under the summary row; 8. the Activity
// pane reads only the compaction of the open chat; 9. finished runs of many days with nothing between
// them share one row, a failed run joins with its messages, and a conversation, running work and the
// unread divider end the row; 10. an open row stays open when a run joins it; 11. a change to a routine
// joins the runs beside it, and changes with no run stay rows with no date above them.
// `bun scripts/chat-day-summary-e2e.ts`. Writes .openbot-build/chat-day-summary-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentContextState } from "@pokebots/contracts/ipc";
import type {
  AgentMessage,
  AgentMessageMarkerModel,
  ChatActionMarkerModel,
  RoutineRunMarkerModel,
} from "@pokebots/ui/data";
import { activityCompaction } from "../src/renderer/src/features/conversation/activity-compaction";
import {
  daySummaryEntryId,
  expandDaySummaries,
  groupChatTimelineMarkers,
  joinRoutineStreaks,
  localDayKey,
  printsOwnDate,
  toggleDaySummaryEntries,
} from "../src/renderer/src/features/conversation/chat-day-summary";

const OUT = resolve(import.meta.dirname, "../.openbot-build/chat-day-summary-e2e");
const report: { passed: boolean; checks: string[]; error?: string } = { passed: false, checks: [] };

function at(year: number, month: number, day: number, hour: number): string {
  return new Date(year, month - 1, day, hour).toISOString();
}

function text(id: string, when: string): AgentMessage {
  return { id, author: "you", body: "hello", time: when, createdAt: when };
}

function run(
  id: string,
  when: string,
  status: RoutineRunMarkerModel["status"],
  options?: { routineId?: string; expanded?: boolean },
): AgentMessage {
  const marker: RoutineRunMarkerModel = {
    kind: "routine-run",
    sourceAgentId: null,
    routineId: options?.routineId ?? "routine-a",
    runId: id,
    routineName: "Morning",
    status,
    timestamp: when,
    ...(options?.expanded === undefined ? {} : { expanded: options.expanded }),
  };
  return { id, author: "agent", body: "", time: when, createdAt: when, actionMarker: marker };
}

function agentMessage(
  id: string,
  when: string,
  status: AgentMessageMarkerModel["status"],
  options?: { expanded?: boolean; incomingFile?: boolean },
): AgentMessage {
  const marker: AgentMessageMarkerModel = {
    kind: "agent-message",
    direction: options?.incomingFile ? "incoming" : "outgoing",
    sourceAgentId: "self",
    targetDeliveries: [{ agentId: "other", status: "completed" }],
    status,
    timestamp: when,
    messageId: id,
    replyToMessageId: null,
    expectsReply: false,
    ...(options?.expanded === undefined ? {} : { expanded: options.expanded }),
  };
  return {
    id,
    author: "agent",
    body: "",
    time: when,
    createdAt: when,
    actionMarker: marker,
    ...(options?.incomingFile
      ? {
          exchange: {
            direction: "incoming" as const,
            messageId: id,
            senderAgentId: "other",
            recipientAgentIds: ["self"],
            replyToMessageId: null,
            deliveries: [],
          },
          attachments: [
            {
              id: "file-1",
              name: "note.txt",
              size: 4,
              kind: "file" as const,
              mimeType: "text/plain",
              previewKind: "text" as const,
              previewUrl: null,
            },
          ],
        }
      : {}),
  };
}

function marker(row: AgentMessage): ChatActionMarkerModel | undefined {
  return row.actionMarker;
}

function check(name: string): void {
  report.checks.push(name);
}

function runChecks(): void {
  const day = at(2026, 4, 2, 9);
  const later = at(2026, 4, 2, 11);
  const nextDay = at(2026, 4, 3, 9);
  assert.equal(localDayKey(day), "2026-04-02");
  assert.equal(localDayKey("not-a-time"), null);
  check("local day");

  const folded = groupChatTimelineMarkers([
    text("c1", day),
    run("r1", day, "succeeded"),
    text("c2", later),
    agentMessage("m1", later, "completed"),
    run("r2", later, "succeeded"),
  ]);
  assert.deepEqual(
    folded.map((row) => row.id),
    ["c1", "r1", "c2"],
  );
  const summary = marker(folded[1] ?? text("missing", day));
  assert.equal(summary?.kind, "day-summary");
  if (summary?.kind === "day-summary") {
    assert.equal(summary.day, "2026-04-02");
    assert.deepEqual(
      summary.entries.map((entry) => entry.id),
      ["r1", "m1", "r2"],
    );
  }
  check("one summary keeps the conversation");

  const days = groupChatTimelineMarkers([run("d1", day, "succeeded"), run("d2", nextDay, "succeeded")]);
  const firstDay = days[0]?.actionMarker;
  const secondDay = days[1]?.actionMarker;
  assert.equal(firstDay?.kind, "day-summary");
  assert.equal(secondDay?.kind, "day-summary");
  if (secondDay?.kind === "day-summary") assert.equal(secondDay.day, "2026-04-03");
  check("one summary per local day");

  const active = groupChatTimelineMarkers([
    run("run", day, "running"),
    run("wait", day, "needs-attention"),
    run("queue", day, "queued"),
    agentMessage("queued", day, "queued"),
    agentMessage("work", day, "in-progress"),
    agentMessage("part", day, "partial"),
  ]);
  assert.deepEqual(
    active.map((row) => marker(row)?.kind),
    ["routine-run", "routine-run", "routine-run", "agent-message", "agent-message", "agent-message"],
  );
  check("active work stays");

  const failed = groupChatTimelineMarkers([
    run("f1", day, "failed"),
    text("between", later),
    run("f2", later, "failed"),
  ]);
  assert.equal(failed.length, 2);
  const failure = marker(failed[0] ?? text("missing", day));
  assert.equal(failure?.kind, "routine-run-group");
  if (failure?.kind === "routine-run-group") {
    assert.equal(failure.issue, "failed");
    assert.deepEqual(
      failure.runs.map((entry) => entry.id),
      ["f1", "f2"],
    );
  }
  assert.equal(failed[1]?.id, "between");
  const split = groupChatTimelineMarkers([
    run("a", day, "failed", { routineId: "routine-a" }),
    run("b", day, "failed", { routineId: "routine-b" }),
    run("c", day, "interrupted", { routineId: "routine-a" }),
  ]);
  assert.deepEqual(
    split.map((row) => marker(row)?.kind),
    ["routine-run", "routine-run", "routine-run"],
  );
  const alone = groupChatTimelineMarkers([run("only", day, "cancelled")]);
  assert.equal(marker(alone[0] ?? text("missing", day))?.kind, "routine-run");
  check("failures group by routine and outcome");

  const unread = groupChatTimelineMarkers(
    [run("before", day, "succeeded"), text("divider", later), run("after", later, "succeeded")],
    "divider",
  );
  assert.deepEqual(
    unread.map((row) => row.id),
    ["before", "divider", "after"],
  );
  assert.equal(marker(unread[0] ?? text("missing", day))?.kind, "day-summary");
  assert.equal(marker(unread[2] ?? text("missing", later))?.kind, "day-summary");
  check("unread splits the day");

  const open = groupChatTimelineMarkers([
    run("open-run", day, "succeeded", { expanded: true }),
    text("turn", later),
    run("shut", later, "succeeded"),
    run("open-fail", later, "failed", { expanded: true }),
    run("shut-fail", later, "failed"),
    agentMessage("file", later, "completed", { incomingFile: true }),
    agentMessage("open-note", later, "completed", { expanded: true }),
  ]);
  assert.equal(open[0]?.id, "open-run");
  assert.equal(marker(open[0] ?? text("missing", day))?.kind, "routine-run");
  assert.equal(open[1]?.id, "turn");
  assert.equal(marker(open[2] ?? text("missing", later))?.kind, "day-summary");
  assert.equal(marker(open[3] ?? text("missing", later))?.kind, "routine-run");
  assert.equal(marker(open[4] ?? text("missing", later))?.kind, "routine-run");
  assert.equal(marker(open[5] ?? text("missing", later))?.kind, "agent-message");
  assert.equal(marker(open[6] ?? text("missing", later))?.kind, "agent-message");
  check("open items and files stay out");

  const notes = groupChatTimelineMarkers([
    agentMessage("n1", day, "failed"),
    text("talk", later),
    agentMessage("n2", later, "failed"),
    agentMessage("done", later, "completed"),
  ]);
  const noteGroup = notes[0]?.actionMarker;
  assert.equal(noteGroup?.kind, "agent-message-group");
  if (noteGroup?.kind === "agent-message-group") assert.equal(noteGroup.issue, "failed");
  assert.equal(notes[1]?.id, "talk");
  assert.equal(marker(notes[2] ?? text("missing", later))?.kind, "day-summary");
  assert.equal(groupChatTimelineMarkers.length, 2);
  check("failed messages stay outside the summary");

  const source = [run("s1", day, "succeeded"), text("keep", later), run("s2", later, "succeeded")];
  const grouped = groupChatTimelineMarkers(source);
  const summaryMarker = grouped[0]?.actionMarker;
  assert.equal(summaryMarker?.kind, "day-summary");
  if (summaryMarker?.kind === "day-summary") {
    const opened = expandDaySummaries(
      grouped,
      source,
      new Map(),
      toggleDaySummaryEntries(new Map(), summaryMarker),
      new Map(),
    );
    const openedSummary = opened[0]?.actionMarker;
    assert.equal(opened[0]?.id, "s1");
    assert.equal(openedSummary?.kind === "day-summary" ? openedSummary.expanded : false, true);
    assert.equal(opened[1]?.id, daySummaryEntryId("s1"));
    assert.equal(opened[2]?.id, daySummaryEntryId("s2"));
    assert.equal(opened[3]?.id, "keep");
    const closed = expandDaySummaries(grouped, source, new Map(), new Map(), new Map());
    const closedSummary = closed[0]?.actionMarker;
    assert.equal(closed.length, grouped.length);
    assert.equal(closedSummary?.kind === "day-summary" ? closedSummary.expanded : true, false);
  }
  check("open summary keeps details");

  const third = at(2026, 4, 4, 9);
  const reason = { ...text("reason", nextDay), author: "agent" as const };
  const streakSource = [
    run("w1", day, "succeeded"),
    run("w2", nextDay, "failed", { expanded: true }),
    reason,
    run("w3", third, "succeeded"),
  ];
  const turns = new Map([["w2", [reason]]]);
  const join = (rows: AgentMessage[], unreadId?: string) =>
    joinRoutineStreaks(groupChatTimelineMarkers(rows, unreadId), rows, turns, unreadId);
  const streak = join(streakSource);
  assert.deepEqual(
    streak.map((row) => row.id),
    ["w1"],
  );
  const streakMarker = streak[0]?.actionMarker;
  assert.equal(streakMarker?.kind, "day-summary");
  if (streakMarker?.kind === "day-summary") {
    assert.deepEqual(
      streakMarker.entries.map((entry) => entry.id),
      ["w1", "w2", "w3"],
    );
    assert.equal(streak[0] && printsOwnDate(streak[0]), true);
    const opened = toggleDaySummaryEntries(new Map(), streakMarker);
    const ids = (rows: AgentMessage[], open: typeof opened, runs = new Map<string, boolean>()) =>
      expandDaySummaries(join(rows), rows, turns, open, runs).map((row) => row.id);
    const entries = ["w1", daySummaryEntryId("w1"), daySummaryEntryId("w2"), "reason", daySummaryEntryId("w3")];
    assert.deepEqual(ids(streakSource, new Map()), ["w1"]);
    assert.deepEqual(ids(streakSource, opened), entries);
    const older = [run("w0", at(2026, 4, 1, 9), "succeeded"), ...streakSource];
    assert.deepEqual(ids(older, opened), ["w0", daySummaryEntryId("w0"), ...entries.slice(1)]);
    assert.deepEqual(ids(streakSource, new Map(), new Map([["w2", true]])), entries);
  }
  check("runs of many days share one row and keep their open state");

  const talk = [run("t1", day, "succeeded"), text("ask", nextDay), run("t2", third, "succeeded")];
  assert.deepEqual(
    join(talk).map((row) => row.id),
    ["t1", "ask", "t2"],
  );
  const busy = [run("b1", day, "succeeded"), run("b2", nextDay, "running"), run("b3", third, "succeeded")];
  assert.equal(join(busy).length, 3);
  assert.deepEqual(
    join(streakSource, "w3").map((row) => row.id),
    ["w1", "w3"],
  );
  assert.deepEqual(
    join(streakSource, "reason").map((row) => row.id),
    ["w1", "w2", "reason", "w3"],
  );
  assert.deepEqual(
    join([run("lone", day, "failed")]).map((row) => marker(row)?.kind),
    ["routine-run"],
  );
  check("conversation, running work and unread end the row");

  const change = (id: string, when: string): AgentMessage => ({
    ...text(id, when),
    author: "agent",
    body: "",
    actionMarker: {
      kind: "routine-lifecycle",
      action: "updated",
      sourceAgentId: null,
      routineId: "routine-a",
      routineName: "Morning",
      status: "completed",
      timestamp: when,
    },
  });
  const edited = join([run("e1", day, "succeeded"), change("e2", nextDay), change("e3", third)]);
  assert.deepEqual(
    edited.map((row) => row.id),
    ["e1"],
  );
  const editedMarker = edited[0]?.actionMarker;
  assert.equal(editedMarker?.kind, "day-summary");
  if (editedMarker?.kind === "day-summary") assert.equal(editedMarker.entries.length, 3);
  const changes = join([text("request", day), change("k1", day), change("k2", nextDay), text("answer", nextDay)]);
  assert.deepEqual(
    changes.map((row) => row.id),
    ["request", "k1", "k2", "answer"],
  );
  assert.deepEqual(changes.map(printsOwnDate), [false, true, true, false]);
  check("routine changes join the runs beside them");

  const startedAt = Date.parse("2026-04-02T15:00:00.000Z");
  const state: AgentContextState = {
    agentId: "agent-1",
    threadId: "thread-1",
    usage: null,
    compaction: { id: "compact-1", startedAt, status: "completed", beforeTokens: 10, afterTokens: 4 },
  };
  const agent = { id: "agent-1", threadId: "thread-1" };
  assert.equal(activityCompaction(null, state), null);
  assert.equal(activityCompaction({ id: "other", threadId: "thread-1" }, state), null);
  assert.equal(activityCompaction({ id: "agent-1", threadId: "other" }, state), null);
  assert.equal(activityCompaction(agent, { ...state, compaction: null }), null);
  assert.deepEqual(activityCompaction(agent, state), {
    status: "completed",
    timestamp: new Date(startedAt).toISOString(),
    beforeTokens: 10,
    afterTokens: 4,
  });
  check("activity reads this chat");
}

let failure: unknown;
try {
  runChecks();
  report.passed = true;
} catch (error) {
  failure = error;
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
if (failure) {
  process.exitCode = 1;
  throw failure;
}
process.stdout.write("chat-day-summary-e2e passed\n");
