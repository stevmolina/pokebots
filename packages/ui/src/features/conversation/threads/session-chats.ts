import {
  type CHAT_LIST_SECTIONS,
  type ChatSectionItem,
  type ChatState,
  chatListSections,
  chatState,
  newestChatActivityFirst,
} from "@pokebots/team-client/chat-state";
import type { ThreadHeaderProps, ThreadItem } from "./thread-types";

/** One chat of a bot, with what the shared `chatState` rule reads. `state` gives the marks of its row. */
export interface SessionChat extends ChatSectionItem {
  session: ThreadItem;
  state: ChatState;
  /** The section that shows the chat. A read chat of an earlier day is in Settled, and nobody settled it. */
  section?: ChatListSection | undefined;
}

/** The name of a section of the chat list. */
export type ChatListSection = (typeof CHAT_LIST_SECTIONS)[number];

/** The chats of a bot in the sections of its Chats tab and its header switcher. */
export type SessionChats = Record<ChatListSection, SessionChat[]>;

/** The last change of a session, in milliseconds. A value that does not parse counts as never. */
function changedAt(session: ThreadItem): number {
  return Date.parse(session.updatedAt) || 0;
}

function sessionChat(session: ThreadItem, closed: boolean, settlement: ThreadHeaderProps["settlement"]): SessionChat {
  const chat: ChatSectionItem = {
    // All the sessions are of one bot on one server, so the session id is enough.
    key: session.id,
    changedAt: Math.max(changedAt(session), settlement?.reopenedAt?.get(session.id) ?? 0),
    draft: session.kind === "draft",
    phase: session.phase ?? "idle",
    unread: (session.unread ?? 0) > 0,
    settled: session.kind === "draft" ? undefined : settlement?.settledBy.get(session.id),
    closed,
  };
  return { ...chat, session, state: chatState(chat) };
}

/** All chats of a bot, open and archived, with the state from the shared rule and no visit. */
export function sessionChatList(props: Pick<ThreadHeaderProps, "sessions" | "archived" | "settlement">): SessionChat[] {
  return [
    ...props.sessions.map((session) => sessionChat(session, false, props.settlement)),
    ...props.archived.map((session) => sessionChat(session, true, props.settlement)),
  ];
}

/**
 * Puts the chats of a bot in the sections of the shared rule. `visits` keeps the open chat in its place.
 * The state of each chat is the state of its row: the shared rule with the visit.
 */
export function sessionChats(
  props: Pick<ThreadHeaderProps, "sessions" | "archived" | "settlement" | "visits">,
  now: number,
): SessionChats {
  const sections = chatListSections(sessionChatList(props), now, props.visits);
  const rows = (section: ChatListSection) => sections[section].map(({ chat, state }) => ({ ...chat, state, section }));
  return { working: rows("working"), done: rows("done"), settled: rows("settled") };
}

/**
 * The chat of this bot that the member had open before the open one, from the visits of this device.
 * Undefined before the member leaves a chat, or when that chat is gone.
 */
export function previousChat(
  chats: readonly SessionChat[],
  activeId: string,
  visits: ThreadHeaderProps["visits"],
): SessionChat | undefined {
  let last: { chat: SessionChat; leftAt: number } | undefined;
  for (const chat of chats) {
    const leftAt = visits?.get(chat.key)?.leftAt;
    if (chat.key === activeId || leftAt === undefined) continue;
    if (!last || leftAt > last.leftAt) last = { chat, leftAt };
  }
  return last?.chat;
}

/** The states that ask the user to look at a chat: it waits for the user, or it has output to read. */
export function asksForUser(state: ChatState): boolean {
  return state === "needsYou" || state === "doneUnread";
}

/** Keep the state for settle and restore, without moving a chat because its state changed. */
export function recentSessions(
  props: Pick<ThreadHeaderProps, "sessions" | "archived" | "settlement" | "visits">,
  now: number,
) {
  const { working, done, settled } = sessionChats(props, now);
  return [...working, ...done, ...settled].sort(newestChatActivityFirst);
}
