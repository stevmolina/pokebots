import { THREAD_SETTLE_IDLE_MS } from "@pokebots/contracts/ipc";
import { type ChatState, type ChatVisits, chatVisitsAfter } from "@pokebots/team-client/chat-state";
import { create } from "zustand";

/**
 * The visits of this phone, in memory: the chat that the member has open, and when the member left the
 * other chats. The lists give them to the shared rule, so a chat does not move while the member reads it.
 */
export const useChatVisits = create<{ visits: ChatVisits }>(() => ({ visits: new Map() }));

/** Records the open chat. Call it when a chat screen gets focus and when the state of its chat changes. */
export function openChatVisit(key: string, state: ChatState): void {
  const { visits } = useChatVisits.getState();
  const next = chatVisitsAfter(visits, { key, state }, Date.now());
  if (next !== visits) useChatVisits.setState({ visits: next });
}

/** Gives the leave time to the chat with this key, when it is the open chat. */
export function leaveChatVisit(key: string): void {
  const { visits } = useChatVisits.getState();
  const visit = visits.get(key);
  if (!visit || visit.leftAt !== undefined) return;
  useChatVisits.setState({ visits: chatVisitsAfter(visits, undefined, Date.now()) });
}

/**
 * `now` while a visit still holds a settle of the host, else 0. A list gives it to its memo, so the list
 * changes each minute only while a hold runs. A host settle comes at the last change plus the idle time or
 * later, so a hold ends by the leave time plus the idle time at the latest.
 */
export function visitClock(visits: ChatVisits, now: number): number {
  for (const visit of visits.values()) {
    if (visit.leftAt !== undefined && now < visit.leftAt + THREAD_SETTLE_IDLE_MS) return now;
  }
  return 0;
}
