import { normalizedSearchText } from "./global-search-text";

/*
 * The modes of the search palette, without their view. One palette opens in three modes:
 * - `global`: bots, sessions, channels, messages, files, routines and actions.
 * - `scoped`: the sessions of one bot. A chip in the input shows the bot.
 * - `newSession`: only bots. Enter starts a new session with the bot.
 * The state moves through the pure functions below, so the keys can be tested without a DOM.
 */

export type SearchPaletteMode = "global" | "scoped" | "newSession";

/** A session of a bot: a side thread, or the bot's own chat (`main`). */
export interface SearchPaletteSession {
  id: string;
  agentId: string;
  title: string;
  /** The last message, when it is known. A thread that was never opened can have none loaded. */
  lastMessage?: string | undefined;
  /** An ISO date. An empty or unreadable value sorts last. */
  updatedAt: string;
  /** The bot's own chat, not a side thread. */
  main?: boolean | undefined;
}

export interface SearchPaletteState {
  mode: SearchPaletteMode;
  /** Set only in `scoped` mode. */
  scopeAgentId?: string | undefined;
  query: string;
}

type SearchPaletteRowKind = "agent" | "session" | "channel" | "message" | "file" | "routine" | "action";

/** What the keys need to know of a result row. */
export interface SearchPaletteRow {
  kind: SearchPaletteRowKind;
  /** The bot that the row belongs to, when it has one. */
  agentId?: string | undefined;
}

/** The most sessions that the empty global palette lists. */
export const RECENT_SESSION_LIMIT = 8;

/**
 * The state of a palette that just opened. `scoped` with no active bot opens in `global` mode, as
 * there is no bot to scope to.
 */
export function openSearchPalette(mode: SearchPaletteMode, activeAgentId?: string): SearchPaletteState {
  if (mode === "scoped") {
    return activeAgentId ? { mode: "scoped", scopeAgentId: activeAgentId, query: "" } : { mode: "global", query: "" };
  }
  return { mode, query: "" };
}

/** Locks the scope to one bot and clears the query. A new-session palette lists bots only, so it keeps its mode. */
export function lockScope(state: SearchPaletteState, agentId: string): SearchPaletteState {
  if (state.mode === "newSession") return state;
  return { mode: "scoped", scopeAgentId: agentId, query: "" };
}

/** Backspace in an empty input removes the scope chip. It does nothing while the input holds text. */
export function backspaceOnEmpty(state: SearchPaletteState): SearchPaletteState {
  if (state.mode !== "scoped" || state.query !== "") return state;
  return { mode: "global", query: "" };
}

/** The bot that Tab locks the scope to: a bot row, or a session, message or file row of a bot. */
export function scopeTarget(row: SearchPaletteRow | undefined): string | undefined {
  if (!row) return undefined;
  switch (row.kind) {
    case "agent":
    case "session":
    case "message":
    case "file":
      return row.agentId;
    default:
      return undefined;
  }
}

/**
 * Tab on a row of the global palette. The new state when the row locks the scope, or undefined when
 * Tab keeps its old use, which is to cycle the filters.
 */
export function tabOnRow(state: SearchPaletteState, row: SearchPaletteRow | undefined): SearchPaletteState | undefined {
  if (state.mode !== "global") return undefined;
  const agentId = scopeTarget(row);
  return agentId === undefined ? undefined : lockScope(state, agentId);
}

/** The bot that ⌘Enter starts a new session with: any row that belongs to a bot. */
export function cmdEnterTarget(row: SearchPaletteRow | undefined): string | undefined {
  if (!row) return undefined;
  switch (row.kind) {
    case "agent":
    case "session":
    case "message":
    case "file":
    case "routine":
      return row.agentId;
    default:
      return undefined;
  }
}

function sessionTime(session: SearchPaletteSession): number {
  return Date.parse(session.updatedAt) || 0;
}

/** Newest first. Sessions with the same time keep their order. */
function newestFirst(sessions: readonly SearchPaletteSession[]): SearchPaletteSession[] {
  return sessions
    .map((session, index) => ({ session, index, time: sessionTime(session) }))
    .sort((left, right) => right.time - left.time || left.index - right.index)
    .map(({ session }) => session);
}

/** Whether the title or the last message of a session has the query. An empty query matches all. */
export function matchSession(session: SearchPaletteSession, query: string): boolean {
  const needle = normalizedSearchText(query);
  if (!needle) return true;
  return (
    normalizedSearchText(session.title).includes(needle) ||
    normalizedSearchText(session.lastMessage ?? "").includes(needle)
  );
}

/** The sessions that match the query, newest first. */
export function matchingSessions(sessions: readonly SearchPaletteSession[], query: string): SearchPaletteSession[] {
  return newestFirst(sessions.filter((session) => matchSession(session, query)));
}

/** The sessions of one bot that match the query, newest first. */
export function sessionsForScope(
  sessions: readonly SearchPaletteSession[],
  agentId: string,
  query: string,
): SearchPaletteSession[] {
  return matchingSessions(
    sessions.filter((session) => session.agentId === agentId),
    query,
  );
}

/** The newest sessions across all bots. */
export function recentSessions(
  sessions: readonly SearchPaletteSession[],
  limit = RECENT_SESSION_LIMIT,
): SearchPaletteSession[] {
  return newestFirst(sessions).slice(0, limit);
}

const LAST_MESSAGE_LIMIT = 300;

/** The thread of a bot, as the host lists it. */
interface PaletteTaskInput {
  id: string;
  title: string;
  state: string;
  updatedAt: string;
}

/**
 * The sessions of one bot: its own chat, then each side thread that is not
 * closed and is not waiting for its delete. `lastMessage` reads the text of a thread whose
 * conversation is loaded, and returns undefined for one that is not.
 */
export function sessionsOfAgent(input: {
  agentId: string;
  /** The bot's own chat: the title to show, its last message and the date of its last activity. */
  main: { title: string; lastMessage?: string | undefined; updatedAt?: string | null | undefined };
  tasks: readonly PaletteTaskInput[];
  hidden: ReadonlySet<string>;
  lastMessage: (taskId: string) => string | undefined;
}): SearchPaletteSession[] {
  const sessions: SearchPaletteSession[] = [
    {
      id: "main",
      agentId: input.agentId,
      title: input.main.title,
      lastMessage: input.main.lastMessage?.trim() || undefined,
      updatedAt: input.main.updatedAt ?? "",
      main: true,
    },
  ];
  for (const task of input.tasks) {
    if (task.state === "closed" || input.hidden.has(task.id)) continue;
    const last = input.lastMessage(task.id)?.trim();
    sessions.push({
      id: task.id,
      agentId: input.agentId,
      title: task.title,
      lastMessage: last ? last.slice(0, LAST_MESSAGE_LIMIT) : undefined,
      updatedAt: task.updatedAt,
    });
  }
  return sessions;
}

/**
 * Tells a real pointer move from a row that slides under a resting pointer. When the list changes
 * under a pointer that did not move, the browser can send a move with the same coordinates, and the
 * row under it would take the highlight from the top match. The first move only records where the
 * pointer is, as a pointer that rested there when the palette opened has not moved either.
 */
export function createPointerMoveGuard(): (x: number, y: number) => boolean {
  let last: { x: number; y: number } | undefined;
  return (x, y) => {
    const moved = last !== undefined && (last.x !== x || last.y !== y);
    last = { x, y };
    return moved;
  };
}
