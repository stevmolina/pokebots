import { type ChatSectionItem, type ChatState, chatState, settledSection } from "@pokebots/team-client/chat-state";
import type { ThreadHeaderProps, ThreadItem } from "./thread-types";

/** One chat of a bot, with what the shared `chatState` rule reads. */
export interface SessionChat extends ChatSectionItem {
  session: ThreadItem;
  state: ChatState;
}

/** The chats of one bot in the sections of its Chats tab and its header switcher. */
export interface SessionChats {
  /** The chats that are not settled, the newest change first. A new chat with no message comes before them. */
  open: SessionChat[];
  /** All settled chats, the newest change first. */
  settled: SessionChat[];
}

/** The last change of a session, in milliseconds. A value that does not parse counts as never. */
function changedAt(session: ThreadItem): number {
  return Date.parse(session.updatedAt) || 0;
}

function sessionChat(session: ThreadItem, closed: boolean, settlement: ThreadHeaderProps["settlement"]): SessionChat {
  const chat: ChatSectionItem = {
    // All the sessions are of one bot on one server, so the session id is enough.
    key: session.id,
    changedAt: changedAt(session),
    phase: session.phase ?? "idle",
    unread: (session.unread ?? 0) > 0,
    // As on a sidebar row: a turn that failed with no output still needs the user until a settle.
    endedSeen: false,
    settled: settlement?.settledBy.get(session.id),
    closed,
  };
  return { ...chat, session, state: chatState(chat) };
}

/** Puts the chats of a bot in their sections. The state of each chat comes from the shared rule only. */
export function sessionChats(props: Pick<ThreadHeaderProps, "sessions" | "archived" | "settlement">): SessionChats {
  const drafts = props.sessions.filter((session) => session.kind === "draft");
  const chats = [
    ...props.sessions
      .filter((session) => session.kind !== "draft")
      .map((session) => sessionChat(session, false, props.settlement)),
    ...props.archived.map((session) => sessionChat(session, true, props.settlement)),
  ];
  return {
    open: [
      ...drafts.map((session) => sessionChat(session, false, undefined)),
      ...chats
        .filter((chat) => chat.state !== "settled")
        .sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key)),
    ],
    settled: settledSection(chats, Number.POSITIVE_INFINITY),
  };
}

/** The states that ask the user to look at a chat: it waits for the user, or it has output to read. */
export function asksForUser(state: ChatState): boolean {
  return state === "needsYou" || state === "doneUnread";
}
