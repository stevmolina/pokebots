/**
 * Safe example chat for the day-clutter previews.
 *
 * Option A reads this module. The instructions are in `chat-day-options-fixture.md`.
 * The rows are fictional. They contain no personal data, accounts, or private text.
 */

import type { AgentMessage } from "@pokebots/ui/data";

/** A local day in the example. Index 0 of the clock is the day start. Rows start at index 1. */
export type ChatDayId = "yesterday" | "today";

/** A task is one routine run. An agent message is one agent text row. Human rows stay in the chat. */
export type ChatDayRole = "task" | "agent-message" | "human";

export interface ChatDayOptionsRow {
  day: ChatDayId;
  role: ChatDayRole;
  /** True only for the one failed task. Option C leaves that row in the chat. */
  failed: boolean;
  /** The failure sentence. The chat marker does not read it. Option A and the drawer do. */
  error?: string;
  message: AgentMessage;
}

export const CHAT_DAY_OPTIONS_COUNTS = {
  yesterday: { tasks: 5, agentMessages: 25, failures: 0, humanMessages: 0 },
  today: { tasks: 1, agentMessages: 68, failures: 1, humanMessages: 2 },
} as const;

const STEP_MS = 15_000;

const YESTERDAY_TASKS = [
  ["inbox-sweep", "Inbox sweep"],
  ["calendar-scan", "Calendar scan"],
  ["source-check", "Source check"],
  ["draft-digest", "Draft digest"],
  ["follow-up-list", "Follow-up list"],
] as const;

const FAILURE = {
  id: "morning-check",
  name: "Morning check",
  error: "The source index did not answer.",
} as const;

const NOTES = [
  "The draft is filed in the project folder.",
  "The calendar has no conflict.",
  "The source list is unchanged.",
  "The follow-up is queued for the next day.",
  "The summary line is ready.",
] as const;

/**
 * A time on yesterday or today, in the local zone.
 * Index 0 is 09:00 and is free for a day divider. Row 1 is 15 seconds later.
 * The whole day stays inside one hour, so the chat draws one day marker.
 */
export function chatDayOptionsClock(day: ChatDayId, index: number): Date {
  const date = new Date();
  date.setHours(9, 0, 0, 0);
  if (day === "yesterday") date.setDate(date.getDate() - 1);
  return new Date(date.getTime() + index * STEP_MS);
}

function stamp(day: ChatDayId, index: number): { createdAt: string; time: string } {
  const date = chatDayOptionsClock(day, index);
  return {
    createdAt: date.toISOString(),
    time: date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  };
}

function note(day: ChatDayId, number: number): string {
  const line = NOTES[(number - 1) % NOTES.length] ?? NOTES[0];
  const when = day === "yesterday" ? "Yesterday" : "Today";
  return `${when} note ${number}. ${line}`;
}

function taskRow(
  day: ChatDayId,
  index: number,
  id: string,
  name: string,
  failed: boolean,
  error?: string,
): ChatDayOptionsRow {
  const at = stamp(day, index);
  const runId = `run-${id}`;
  return {
    day,
    role: "task",
    failed,
    ...(error === undefined ? {} : { error }),
    message: {
      id: `task-${id}`,
      author: "agent",
      body: error ?? "",
      time: at.time,
      createdAt: at.createdAt,
      kind: "action-marker",
      routine: {
        routineId: `routine-${id}`,
        runId,
        name,
        scheduledFor: at.createdAt,
      },
      actionMarker: {
        kind: "routine-run",
        sourceAgentId: "chief",
        routineId: `routine-${id}`,
        runId,
        routineName: name,
        status: failed ? "failed" : "succeeded",
        timestamp: at.createdAt,
        ...(failed
          ? {
              previousTransitions: [
                { status: "running", timestamp: chatDayOptionsClock(day, index - 1).toISOString() },
                { status: "failed", timestamp: at.createdAt },
              ],
            }
          : {}),
      },
    },
  };
}

function agentRow(day: ChatDayId, index: number, number: number): ChatDayOptionsRow {
  const at = stamp(day, index);
  return {
    day,
    role: "agent-message",
    failed: false,
    message: {
      id: `agent-${day}-${number}`,
      author: "agent",
      body: note(day, number),
      actionMarker: {kind:"agent-message",direction:"outgoing",sourceAgentId:"chief",targetDeliveries:[{agentId:"research",status:"completed"}],status:"completed",timestamp:at.createdAt,messageId:`agent-${day}-${number}`,replyToMessageId:null,expectsReply:false},
      time: at.time,
      createdAt: at.createdAt,
      kind: "action-marker",
    },
  };
}

function humanRow(id: string, author: "you" | "agent", body: string, index: number): ChatDayOptionsRow {
  const at = stamp("today", index);
  return {
    day: "today",
    role: "human",
    failed: false,
    message: { id, author, body, time: at.time, createdAt: at.createdAt, kind: "text" },
  };
}

function yesterdayRows(): ChatDayOptionsRow[] {
  const rows: ChatDayOptionsRow[] = [];
  let index = 1;
  let number = 1;
  for (const [id, name] of YESTERDAY_TASKS) {
    rows.push(taskRow("yesterday", index, id, name, false));
    index += 1;
    for (let offset = 0; offset < 5; offset += 1) {
      rows.push(agentRow("yesterday", index, number));
      index += 1;
      number += 1;
    }
  }
  return rows;
}

function todayRows(): ChatDayOptionsRow[] {
  const rows: ChatDayOptionsRow[] = [];
  let index = 1;
  for (let number = 1; number <= CHAT_DAY_OPTIONS_COUNTS.today.agentMessages; number += 1) {
    rows.push(agentRow("today", index, number));
    index += 1;
  }
  rows.push(taskRow("today", index, FAILURE.id, FAILURE.name, true, FAILURE.error));
  index += 1;
  rows.push(humanRow("human-question", "you", "Did the morning check finish?", index));
  index += 1;
  rows.push(humanRow("human-reply", "agent", "The morning check failed. The source index did not answer.", index));
  return rows;
}

/** Oldest first. Yesterday, then today. */
export const CHAT_DAY_OPTIONS_ROWS: readonly ChatDayOptionsRow[] = [...yesterdayRows(), ...todayRows()];

/** The messages the real chat renderer accepts, in order, with no preview rows added. */
export function chatDayOptionsMessages(): AgentMessage[] {
  return CHAT_DAY_OPTIONS_ROWS.map((row) => row.message);
}

/** The routine ids of the example tasks. Pass them as `availableRoutineIds`. */
export function chatDayOptionsRoutineIds(): string[] {
  return CHAT_DAY_OPTIONS_ROWS.flatMap((row) => {
    const marker = row.message.actionMarker;
    return marker?.kind === "routine-run" ? [marker.routineId] : [];
  });
}

/** Rows of one day, oldest first. */
export function chatDayOptionsByDay(day: ChatDayId): ChatDayOptionsRow[] {
  return CHAT_DAY_OPTIONS_ROWS.filter((row) => row.day === day);
}

function assertChatDayOptionsFixture(rows: readonly ChatDayOptionsRow[]): void {
  for (const day of ["yesterday", "today"] as const) {
    const expected = CHAT_DAY_OPTIONS_COUNTS[day];
    const dayRows = rows.filter((row) => row.day === day);
    const tasks = dayRows.filter((row) => row.role === "task");
    const agentMessages = dayRows.filter((row) => row.role === "agent-message");
    const humanMessages = dayRows.filter((row) => row.role === "human");
    const failures = tasks.filter((row) => row.failed);
    if (tasks.length !== expected.tasks) {
      throw new Error(`${day} tasks: expected ${expected.tasks}, got ${tasks.length}`);
    }
    if (agentMessages.length !== expected.agentMessages) {
      throw new Error(`${day} agent messages: expected ${expected.agentMessages}, got ${agentMessages.length}`);
    }
    if (humanMessages.length !== expected.humanMessages) {
      throw new Error(`${day} human messages: expected ${expected.humanMessages}, got ${humanMessages.length}`);
    }
    if (failures.length !== expected.failures) {
      throw new Error(`${day} failures: expected ${expected.failures}, got ${failures.length}`);
    }
  }
  const failure = rows.find((row) => row.failed);
  if (failure?.error !== FAILURE.error) throw new Error("The failed task has no error sentence.");
  if (failure?.day !== "today" || failure.role !== "task") throw new Error("The only failure must be today's task.");
  let previous = 0;
  for (const row of rows) {
    const time = Date.parse(row.message.createdAt ?? "");
    if (!Number.isFinite(time) || time <= previous) throw new Error(`Row ${row.message.id} is out of order.`);
    previous = time;
  }
}

assertChatDayOptionsFixture(CHAT_DAY_OPTIONS_ROWS);
