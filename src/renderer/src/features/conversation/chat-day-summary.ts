import type {
  AgentMessage,
  AgentMessageMarkerModel,
  ChatActionMarkerModel,
  RoutineLifecycleMarkerModel,
  RoutineRunMarkerModel,
} from "@pokebots/ui/data";
import { type RoutineRunOpenState, routineRunToggleKey } from "./routine-run-timeline";

type RoutineRunIssue = "failed" | "interrupted" | "cancelled";
type AgentMessageIssue = "failed" | "interrupted" | "cancelled" | "unavailable";
type DaySummaryEntry = {
  id: string;
  marker: RoutineRunMarkerModel | AgentMessageMarkerModel | RoutineLifecycleMarkerModel;
};
type DaySummaryMarker = Extract<ChatActionMarkerModel, { kind: "day-summary" }>;

const RUN_ISSUES: readonly RoutineRunIssue[] = ["failed", "interrupted", "cancelled"];
const AGENT_ISSUES: readonly AgentMessageIssue[] = ["failed", "interrupted", "cancelled", "unavailable"];

/** The local calendar day of an ISO time, as `YYYY-MM-DD`, or null when the time cannot be read. */
export function localDayKey(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function messageDay(message: AgentMessage, timestamp: string): string {
  return localDayKey(message.createdAt) ?? localDayKey(timestamp) ?? "";
}

function isRunIssue(status: string): status is RoutineRunIssue {
  return RUN_ISSUES.some((issue) => issue === status);
}

function isAgentIssue(status: string): status is AgentMessageIssue {
  return AGENT_ISSUES.some((issue) => issue === status);
}

/** A message with attachments draws them under its marker, so it keeps a row of its own. */
function incomingAttachments(message: AgentMessage): boolean {
  return message.exchange?.direction === "incoming" && (message.attachments?.length ?? 0) > 0;
}

interface Held<Entry> {
  index: number;
  entries: Entry[];
}

/**
 * Pulls later matches of one key onto the first match's row. Rows that do not match stay where they
 * are. A new unread message starts a new set of keys, so the unread divider keeps a row.
 * With `wrapSingle`, one match is already the group row. Without it, one match stays the original row.
 */
function foldByKey<Entry>(
  messages: readonly AgentMessage[],
  firstUnreadMessageId: string | null | undefined,
  wrapSingle: boolean,
  take: (message: AgentMessage) => { key: string; entry: Entry } | null,
  emit: (first: AgentMessage, entries: Entry[]) => AgentMessage,
): AgentMessage[] {
  const rows: AgentMessage[] = [];
  const open = new Map<string, Held<Entry>>();
  for (const message of messages) {
    if (message.id === firstUnreadMessageId) open.clear();
    const taken = take(message);
    if (!taken) {
      rows.push(message);
      continue;
    }
    const held = open.get(taken.key);
    if (!held) {
      const entries = [taken.entry];
      rows.push(wrapSingle ? emit(message, entries) : message);
      open.set(taken.key, { index: rows.length - 1, entries });
      continue;
    }
    held.entries.push(taken.entry);
    const first = rows[held.index];
    if (first) rows[held.index] = emit(first, held.entries);
  }
  return rows;
}

/**
 * Joins closed failures of one routine and one outcome on one local day into one row. The row keeps
 * the id of the first run. One failure stays its own row. An open run stays its own row, because its
 * messages follow that row. A conversation between two failures stays where it is.
 */
function groupFailureRunMarkers(
  messages: readonly AgentMessage[],
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  return foldByKey(
    messages,
    firstUnreadMessageId,
    false,
    (message) => {
      const marker = message.actionMarker;
      if (marker?.kind !== "routine-run" || marker.expanded === true || !isRunIssue(marker.status)) return null;
      return {
        key: `${messageDay(message, marker.timestamp)}:${marker.routineId}:${marker.status}`,
        entry: { id: message.id, marker },
      };
    },
    (first, entries) => {
      const last = entries.at(-1)?.marker;
      if (!last || !isRunIssue(last.status)) return first;
      return {
        ...first,
        actionMarker: {
          kind: "routine-run-group",
          routineId: last.routineId,
          routineName: last.routineName,
          runs: entries,
          timestamp: last.timestamp,
          issue: last.status,
        },
      };
    },
  );
}

/**
 * Joins closed messages between agents that share one failure outcome on one local day. One message
 * stays its own row. An open message stays its own row, because its text shows under that row.
 */
function groupFailureAgentMessages(
  messages: readonly AgentMessage[],
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  return foldByKey(
    messages,
    firstUnreadMessageId,
    false,
    (message) => {
      const marker = message.actionMarker;
      if (
        marker?.kind !== "agent-message" ||
        marker.expanded === true ||
        !isAgentIssue(marker.status) ||
        incomingAttachments(message)
      )
        return null;
      return {
        key: `${messageDay(message, marker.timestamp)}:${marker.status}`,
        entry: { id: message.id, marker },
      };
    },
    (first, entries) => {
      const last = entries.at(-1)?.marker;
      if (!last || !isAgentIssue(last.status)) return first;
      return {
        ...first,
        actionMarker: {
          kind: "agent-message-group",
          messages: entries,
          timestamp: last.timestamp,
          issue: last.status,
        },
      };
    },
  );
}

/**
 * Joins the closed completed routine runs and the closed completed messages between agents of one
 * local day into one row. The row keeps the id of the first item. A conversation, a failure, and
 * work that is still running stay where they are. An open item stays its own row.
 */
function groupChatDaySummaries(
  messages: readonly AgentMessage[],
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  return foldByKey<DaySummaryEntry>(
    messages,
    firstUnreadMessageId,
    true,
    (message) => {
      const marker = message.actionMarker;
      if (!marker || ("expanded" in marker && marker.expanded === true)) return null;
      if (marker.kind === "routine-run" && marker.status === "succeeded") {
        return { key: messageDay(message, marker.timestamp), entry: { id: message.id, marker } };
      }
      if (marker.kind === "agent-message" && marker.status === "completed" && !incomingAttachments(message)) {
        return { key: messageDay(message, marker.timestamp), entry: { id: message.id, marker } };
      }
      return null;
    },
    (first, entries) => daySummaryMessage(first, entries),
  );
}

function daySummaryMessage(first: AgentMessage, entries: DaySummaryEntry[]): AgentMessage {
  const last = entries.at(-1);
  const timestamp = last?.marker.timestamp ?? "";
  return {
    ...first,
    actionMarker: {
      kind: "day-summary",
      day: messageDay(first, timestamp),
      entries,
      timestamp,
    },
  };
}

/**
 * The marker groups of one chat: failure runs, failure messages between agents, then the daily
 * summary. Skill installs are grouped around this result. A context compaction is not a row.
 * The stored messages stay unchanged.
 */
export function groupChatTimelineMarkers(
  messages: readonly AgentMessage[],
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  return groupChatDaySummaries(
    groupFailureAgentMessages(groupFailureRunMarkers(messages, firstUnreadMessageId), firstUnreadMessageId),
    firstUnreadMessageId,
  );
}

type TimelineEntry = DaySummaryEntry & { index: number };

/** The routine runs, routine changes and agent messages that one row stands for, or null for any other row. */
function quietEntries(row: AgentMessage): DaySummaryEntry[] | null {
  const marker = row.actionMarker;
  if (marker?.kind === "day-summary") return marker.entries;
  if (marker?.kind === "routine-run-group") return marker.runs;
  if (marker?.kind === "routine-run" && (marker.status === "succeeded" || isRunIssue(marker.status)))
    return [{ id: row.id, marker }];
  if (marker?.kind === "routine-lifecycle") return [{ id: row.id, marker }];
  return null;
}

/**
 * Joins finished routine work with nothing between it into one row, across days, so a chat that only
 * runs routines does not draw a date and a line for each day. A failed run joins with its messages,
 * and the row counts it. A change to a routine joins the runs beside it. Changes with no run between
 * them stay rows of their own, because they answer a request in the chat. Any other row ends the group: a conversation, work that is still running,
 * and the first unread message, so the unread divider keeps a row. One row on its own stays as it is.
 * Use it on the rows of `groupChatTimelineMarkers`; `sourceRows` are the rows that it grouped.
 */
export function joinRoutineStreaks(
  rows: readonly AgentMessage[],
  sourceRows: readonly AgentMessage[],
  turns: ReadonlyMap<string, readonly AgentMessage[]>,
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  const sourceIndex = new Map(sourceRows.map((row, index) => [row.id, index]));
  const joined: AgentMessage[] = [];
  let streak: { rows: AgentMessage[]; heads: AgentMessage[]; entries: TimelineEntry[] } | null = null;
  const close = () => {
    if (!streak) return;
    const first = streak.heads[0];
    const entries = streak.entries.toSorted((a, b) => a.index - b.index).map(({ id, marker }) => ({ id, marker }));
    const hasWork = entries.some(({ marker }) => marker.kind !== "routine-lifecycle");
    if (first && hasWork && streak.heads.length > 1) joined.push(daySummaryMessage(first, entries));
    else joined.push(...streak.rows);
    streak = null;
  };
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
    const entries = quietEntries(row);
    if (!entries || row.id === firstUnreadMessageId) close();
    if (!entries) {
      joined.push(row);
      continue;
    }
    // The messages of an open run follow its row, and move into the group with it.
    const marker = row.actionMarker;
    const own = new Set(
      marker?.kind === "routine-run" && marker.expanded ? turns.get(marker.runId)?.map((message) => message.id) : [],
    );
    const messages: AgentMessage[] = [];
    for (let next = rows[index + 1]; next && own.has(next.id); next = rows[index + 1]) {
      messages.push(next);
      index += 1;
    }
    if (messages.some((message) => message.id === firstUnreadMessageId)) {
      close();
      joined.push(row, ...messages);
      continue;
    }
    streak ??= { rows: [], heads: [], entries: [] };
    streak.rows.push(row, ...messages);
    streak.heads.push(row);
    streak.entries.push(...entries.map((entry) => ({ ...entry, index: sourceIndex.get(entry.id) ?? 0 })));
  }
  close();
  return joined;
}

/**
 * The summaries that the reader opened or closed, by entry id. A summary gains entries when a run
 * ends or an older page loads, and it keeps the choice through any entry it still has.
 */
export type DaySummaryOpenState = ReadonlyMap<string, boolean>;

/** The open state after the reader toggles a summary. */
export function toggleDaySummaryEntries(open: DaySummaryOpenState, marker: DaySummaryMarker): DaySummaryOpenState {
  const next = new Map(open);
  for (const entry of marker.entries) next.set(entry.id, marker.expanded !== true);
  return next;
}

/** A summary starts closed, unless the reader already opened a run that is now in it. */
function daySummaryOpen(marker: DaySummaryMarker, open: DaySummaryOpenState, openRuns: RoutineRunOpenState): boolean {
  const choices = marker.entries.flatMap((entry) => open.get(entry.id) ?? []);
  if (choices.length > 0) return choices.includes(true);
  return marker.entries.some(
    (entry) => entry.marker.kind === "routine-run" && openRuns.get(routineRunToggleKey(entry.marker)) === true,
  );
}

const DAY_ENTRY_SUFFIX = ":day-entry";

/** The row id of an entry inside an open day summary. The summary row has the id of its first entry. */
export function daySummaryEntryId(messageId: string): string {
  return `${messageId}${DAY_ENTRY_SUFFIX}`;
}

/**
 * Whether a row prints its own date, so the timeline draws no date above it: a completed run, a
 * change to a routine, an entry of an open summary, and a summary of more than one day.
 */
export function printsOwnDate(message: AgentMessage): boolean {
  const marker = message.actionMarker;
  if (marker?.kind === "routine-run" && marker.status === "succeeded") return true;
  if (marker?.kind === "routine-lifecycle") return true;
  if (message.id.endsWith(DAY_ENTRY_SUFFIX)) return true;
  return marker?.kind === "day-summary" && localDayKey(marker.timestamp) !== marker.day;
}

/**
 * Draws each entry of an open day summary as a row under the summary. An open run in it is followed
 * by the messages of its turn.
 */
export function expandDaySummaries(
  rows: readonly AgentMessage[],
  sourceRows: readonly AgentMessage[],
  turns: ReadonlyMap<string, readonly AgentMessage[]>,
  openDays: DaySummaryOpenState,
  openRuns: RoutineRunOpenState,
): AgentMessage[] {
  const sourceById = new Map(sourceRows.map((row) => [row.id, row]));
  return rows.flatMap((row) => {
    const summary = row.actionMarker?.kind === "day-summary" ? row.actionMarker : null;
    if (!summary) return [row];
    const expanded = daySummaryOpen(summary, openDays, openRuns);
    const summaryRow = { ...row, actionMarker: { ...summary, expanded } };
    if (!expanded) return [summaryRow];
    return [
      summaryRow,
      ...summary.entries.flatMap((entry) => {
        const source = sourceById.get(entry.id);
        if (!source) return [];
        const messages =
          entry.marker.kind === "routine-run" && entry.marker.expanded ? (turns.get(entry.marker.runId) ?? []) : [];
        return [
          { ...source, id: daySummaryEntryId(entry.id), animate: false, actionMarker: entry.marker },
          ...messages,
        ];
      }),
    ];
  });
}
