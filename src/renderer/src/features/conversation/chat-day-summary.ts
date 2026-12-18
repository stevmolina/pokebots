import type {
  AgentMessage,
  AgentMessageMarkerModel,
  ChatActionMarkerModel,
  RoutineRunMarkerModel,
} from "@pokebots/ui/data";

type RoutineRunIssue = "failed" | "interrupted" | "cancelled";
type AgentMessageIssue = "failed" | "interrupted" | "cancelled" | "unavailable";
type DaySummaryEntry = { id: string; marker: RoutineRunMarkerModel | AgentMessageMarkerModel };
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

/** The key of a day summary in the reader's open state. */
export function daySummaryToggleKey(marker: DaySummaryMarker): string {
  return `day:${marker.day}:${marker.entries[0]?.id ?? ""}`;
}

/** The row id of an entry inside an open day summary. The summary row has the id of its first entry. */
export function daySummaryEntryId(messageId: string): string {
  return `${messageId}:day-entry`;
}

/**
 * Draws each entry of an open day summary as a row under the summary. A summary starts closed.
 * The messages of a routine run stay with `placeRoutineRunTurns`: an open run is not in the summary.
 */
export function expandDaySummaries(
  rows: readonly AgentMessage[],
  sourceRows: readonly AgentMessage[],
  openDays: ReadonlyMap<string, boolean>,
): AgentMessage[] {
  const sourceById = new Map(sourceRows.map((row) => [row.id, row]));
  return rows.flatMap((row) => {
    const summary = row.actionMarker?.kind === "day-summary" ? row.actionMarker : null;
    if (!summary) return [row];
    const expanded = openDays.get(daySummaryToggleKey(summary)) ?? false;
    const summaryRow = { ...row, actionMarker: { ...summary, expanded } };
    if (!expanded) return [summaryRow];
    return [
      summaryRow,
      ...summary.entries.flatMap((entry) => {
        const source = sourceById.get(entry.id);
        if (!source) return [];
        return [{ ...source, id: daySummaryEntryId(entry.id), animate: false, actionMarker: entry.marker }];
      }),
    ];
  });
}
