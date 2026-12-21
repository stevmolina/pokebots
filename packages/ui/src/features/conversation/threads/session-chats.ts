import {
  type CHAT_LIST_SECTIONS,
  type ChatSectionItem,
  type ChatState,
  chatListSections,
  chatState,
} from "@pokebots/team-client/chat-state";
import type { ThreadHeaderProps, ThreadItem } from "./thread-types";

/** One chat of a bot, with what the shared `chatState` rule reads. `state` gives the marks of its row. */
export interface SessionChat extends ChatSectionItem {
  session: ThreadItem;
  state: ChatState;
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
    // A new chat with no message is the first chat of Recent.
    changedAt: session.kind === "draft" ? Number.MAX_SAFE_INTEGER : changedAt(session),
    phase: session.phase ?? "idle",
    unread: (session.unread ?? 0) > 0,
    // As on a sidebar row: a turn that failed with no output still needs the user until a settle.
    endedSeen: false,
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
  const rows = (section: ChatListSection) => sections[section].map(({ chat, state }) => ({ ...chat, state }));
  return { working: rows("working"), done: rows("done"), recent: rows("recent"), settled: rows("settled") };
}

/** The states that ask the user to look at a chat: it waits for the user, or it has output to read. */
export function asksForUser(state: ChatState): boolean {
  return state === "needsYou" || state === "doneUnread";
}
