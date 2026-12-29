import { normalizedSearchText } from "./global-search-text";

/*
 * The modes of the search palette, without their view. One palette opens in three modes:
 * - `global`: bots, sessions, channels, messages, files, routines and actions.
 * - `scoped`: the sessions of one bot. A chip in the input shows the bot. The forward arrow opens it
 *   from a row, and the back arrow leaves it.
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
  /** What the session does now. Absent for a session at rest. */
  status?: SearchPaletteStatus | undefined;
}

/** A session that is worth a look now: it waits for the user, has a reply to read, or works. */
export const SEARCH_PALETTE_STATUSES = ["waiting", "unread", "working"] as const;
export type SearchPaletteStatus = (typeof SEARCH_PALETTE_STATUSES)[number];

export interface SearchPaletteState {
  mode: SearchPaletteMode;
  /** Set only in `scoped` mode. */
  scopeAgentId?: string | undefined;
  query: string;
  /** The query to put back when the user leaves the scope. Set when the scope opened from a row. */
  returnQuery?: string | undefined;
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
  return { mode: "scoped", scopeAgentId: agentId, query: "", returnQuery: state.query };
}

/**
 * Backspace or the back arrow in an empty input leaves the bot and puts the earlier query back. It
 * does nothing while the input holds text.
 */
export function backspaceOnEmpty(state: SearchPaletteState): SearchPaletteState {
  if (state.mode !== "scoped" || state.query !== "") return state;
  return { mode: "global", query: state.returnQuery ?? "" };
}

/** The bot that the forward arrow locks the scope to: a bot row, or a session, message or file row of a bot. */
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
 * The forward arrow (→, or ← in a right-to-left language) on a row of the global palette opens the
 * bot of the row. Undefined when the row has no bot, so the arrow moves the caret as usual.
 */
export function enterRow(state: SearchPaletteState, row: SearchPaletteRow | undefined): SearchPaletteState | undefined {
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

/** Newest first. Break ties by session id across refreshes. */
function newestFirst(sessions: readonly SearchPaletteSession[]): SearchPaletteSession[] {
  return sessions
    .map((session) => ({ session, time: sessionTime(session) }))
    .sort((left, right) => right.time - left.time || sessionKey(left.session).localeCompare(sessionKey(right.session)))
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

/**
 * The sessions that match the query: a match in the title first, then newest first. With `botName`,
 * each word may also be in the name of the bot, so `shiply launch` finds the launch chat of Shiply.
 */
export function matchingSessions(
  sessions: readonly SearchPaletteSession[],
  query: string,
  botName?: (agentId: string) => string | undefined,
): SearchPaletteSession[] {
  const needle = normalizedSearchText(query);
  const words = needle.split(/\s+/u).filter(Boolean);
  const hasWords = (session: SearchPaletteSession) => {
    const text = normalizedSearchText(`${botName?.(session.agentId) ?? ""} ${session.title}`);
    return words.every((word) => text.includes(word));
  };
  const found = newestFirst(sessions.filter((session) => matchSession(session, query) || hasWords(session)));
  const inTitle = (session: SearchPaletteSession) => normalizedSearchText(session.title).includes(needle);
  return [...found.filter(inTitle), ...found.filter((session) => !inTitle(session))];
}

/** Names one session across all bots. */
export function sessionKey(session: Pick<SearchPaletteSession, "agentId" | "id">): string {
  return `${session.agentId}:${session.id}`;
}

/** A typed filter: a sign in front of the query, or an `is:` word anywhere in it. */
interface PaletteQuery {
  /** The query without the filter words. */
  text: string;
  only?: "agents" | "channels" | "actions" | undefined;
  status?: SearchPaletteStatus | undefined;
}

const PREFIXES = { "@": "agents", "#": "channels", ">": "actions" } as const;

/**
 * Reads the filters that the user typed: `@` for bots, `#` for channels, `>` for commands, and
 * `is:waiting`, `is:unread` or `is:working` for chats in that state. A half-typed `is:` word stays
 * text until it names one state.
 */
export function parsePaletteQuery(value: string): PaletteQuery {
  let text = value.trimStart();
  let only: PaletteQuery["only"];
  for (const [prefix, target] of Object.entries(PREFIXES)) {
    if (!text.startsWith(prefix)) continue;
    only = target;
    text = text.slice(prefix.length).trimStart();
    break;
  }
  let status: SearchPaletteStatus | undefined;
  text = text.replace(/(^|\s)is:([a-z]+)(?=\s|$)/giu, (whole, _space, word: string) => {
    const found = SEARCH_PALETTE_STATUSES.find((candidate) => candidate === word.toLowerCase());
    if (!found) return whole;
    status = found;
    return " ";
  });
  return { text: text.trimStart(), only, status };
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

/**
 * The sessions to go back to. `visited` holds the keys of the sessions that this window opened, the
 * newest first. The session on screen, `open`, is left out, so the first row is the one before it and
 * Enter goes back. With a channel or another page on screen, no session is left out. Sessions that were not visited follow, newest first.
 */
export function recentSessions(
  sessions: readonly SearchPaletteSession[],
  limit = RECENT_SESSION_LIMIT,
  visited: readonly string[] = [],
  open?: string,
): SearchPaletteSession[] {
  const byKey = new Map(newestFirst(sessions).map((session) => [sessionKey(session), session]));
  if (open !== undefined) byKey.delete(open);
  const back = visited.flatMap((key) => {
    const session = byKey.get(key);
    byKey.delete(key);
    return session ? [session] : [];
  });
  return [...back, ...byKey.values()].slice(0, limit);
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
  /** What a session does now, by its id. */
  status?: ((sessionId: string) => SearchPaletteStatus | undefined) | undefined;
}): SearchPaletteSession[] {
  const sessions: SearchPaletteSession[] = [
    {
      id: "main",
      agentId: input.agentId,
      title: input.main.title,
      lastMessage: input.main.lastMessage?.trim() || undefined,
      updatedAt: input.main.updatedAt ?? "",
      main: true,
      status: input.status?.("main"),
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
      status: input.status?.(task.id),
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
