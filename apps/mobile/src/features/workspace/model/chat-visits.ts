import { THREAD_VISIT_HOLD_MS } from "@pokebots/contracts/ipc";
import { CHAT_DONE_MS, type ChatState, type ChatVisits, chatVisitsAfter } from "@pokebots/team-client/chat-state";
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

/** The step of the clock for the chats that go from Done to Settled by their age. */
const AGE_STEP_MS = CHAT_DONE_MS / 96;

/**
 * `now` while a visit still holds a settle of the host, else the start of the current 15 minutes. A list
 * gives it to its memo, so the list changes each minute only while a hold runs. A hold ends at the latest at
 * the leave time plus the hold time.
 */
export function visitClock(visits: ChatVisits, now: number): number {
  for (const visit of visits.values()) {
    if (visit.leftAt !== undefined && now < visit.leftAt + THREAD_VISIT_HOLD_MS) return now;
  }
  return Math.floor(now / AGE_STEP_MS) * AGE_STEP_MS;
}
