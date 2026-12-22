import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import type { SidebarAgentState, SidebarChatItem, SidebarThreadEntry } from "./sidebar-types";

/** An ISO time as milliseconds, or 0 when it is absent or not a time. */
function timeOf(value: string | null | undefined): number {
  if (!value) return 0;
  const at = Date.parse(value);
  return Number.isNaN(at) ? 0 : at;
}

/** The last activity of a chat: an agent's last message or work, a channel's last message. */
function chatTime(item: SidebarChatItem): number {
  return timeOf(
    item.kind === "agent" ? item.agent.updatedAt : (item.channel.lastMessage?.at ?? item.channel.createdAt),
  );
}

/**
 * The chats of the chat list, newest first. The host moves the time of an agent for its own chat and for its
 * side threads, so the order is the same before and after the client loads the threads of an agent. A click,
 * a read or a load does not move a chat. Chats with the same time keep the order of the layout.
 */
export function sidebarRecentChats(chats: readonly SidebarChatItem[]): SidebarChatItem[] {
  return chats
    .map((item, index) => ({ item, index, at: chatTime(item) }))
    .sort((left, right) => right.at - left.at || left.index - right.index)
    .map((entry) => entry.item);
}

/** What an agent waits for, and the thread that the user answers it in. */
export interface SidebarAgentWait {
  state: Extract<SidebarAgentState, { kind: "waiting" }>;
  threadId: string;
}

/**
 * The wait of an agent: the wait of its own chat, else the first side thread that waits. A row shows
 * it in place of the last message, and a click opens that thread.
 */
export function sidebarAgentWait(
  agentId: string,
  state: SidebarAgentState | undefined,
  threads: readonly SidebarThreadEntry[] = [],
): SidebarAgentWait | undefined {
  if (state?.kind === "waiting") return { state, threadId: MAIN_THREAD_ID };
  const entry = threads.find((thread) => thread.agentId === agentId && thread.state.kind === "waiting");
  return entry?.state.kind === "waiting" ? { state: entry.state, threadId: entry.threadId } : undefined;
}
