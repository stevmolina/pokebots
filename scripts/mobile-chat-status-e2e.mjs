// Run with Bun. Drive the phone's real task query, activity reducer and chat list with synthetic host events.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createChatQueryClient } from "../apps/mobile/scripts/chat-query-client.ts";
import { reduceAgentActivity } from "../apps/mobile/src/features/workspace/model/agent-activity.ts";
import { agentChats, settleAction, visitedChats } from "../apps/mobile/src/features/workspace/model/chats.ts";
import { queryKeys } from "../apps/mobile/src/features/workspace/model/query-keys.ts";
import { applyTaskEvent } from "../apps/mobile/src/features/workspace/model/task-cache.ts";

const now = Date.now();
const agent = { id: "agent", serverId: "host", updatedAt: new Date(now).toISOString() };
const scope = ["synthetic", "member", 1];
const { client } = createChatQueryClient();
const key = queryKeys.agentTasks(scope, agent.serverId, agent.id);
const turn = { agentId: agent.id, threadId: "main", turnId: "turn" };
const task = {
  id: "side",
  agentId: agent.id,
  threadId: "side",
  state: "running",
  activeTurnId: "other",
  origin: "user",
  updatedAt: agent.updatedAt,
  queuedMessages: [],
};
let activities = {};
function receive(event) {
  activities = reduceAgentActivity(activities, event);
  applyTaskEvent(client, scope, agent.serverId, event);
}
function list(tasks) {
  receive({ type: "agent-tasks-changed", snapshot: { agentId: agent.id, tasks, limit: 5 } });
}
const report = [];
function check(step, live, expected, wait) {
  const chats = agentChats([agent], {
    live: () => live,
    tasks: () => client.getQueryData(key).tasks,
    activity: () => ({ working: activities[agent.id]?.phase === "working", wait }),
    taskWait: () => wait,
    background: () => false,
    unread: () => false,
    settledBy: () => undefined,
    reopenedAt: () => undefined,
    snoozedUntil: () => undefined,
    mainMessageAt: () => now,
  });
  const rows = visitedChats(chats, new Map(), now);
  const places = rows.map((row) => row.place);
  report.push({ step, live, places });
  assert.deepEqual(places, expected, step);
  if (!live) for (const row of rows) assert.equal(settleAction(row), null);
}
receive({ type: "turn-started", ...turn });
list([task]);
const running = ["working", "working"];
check("online", true, running);
check("connection lost", false, running);
check("question while away", false, ["needsYou", "needsYou"], "question");
check("reconnected", true, running);
receive({ type: "turn-completed", ...turn, turnId: "previous", status: "completed" });
check("late completion", true, running);
receive({ type: "turn-completed", ...turn, status: "completed" });
list([{ ...task, state: "idle", outcome: "completed", activeTurnId: null }]);
check("completed", true, ["doneUnread", "doneUnread"]);
check("offline after completion", false, ["doneUnread", "doneUnread"]);
receive({ type: "turn-started", ...turn, turnId: "new" });
list([{ ...task, activeTurnId: "next" }]);
check("new run", true, running);
list([]);
check("deleted session", false, ["working"]);
client.clear();
const folder = new URL("../.openbot-build/mobile-chat-status/", import.meta.url);
await mkdir(folder, { recursive: true });
await writeFile(new URL("report.json", folder), JSON.stringify(report, null, 2));
console.log("PASS", report.length, "chat status transitions");
