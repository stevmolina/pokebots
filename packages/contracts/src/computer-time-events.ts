import type { ConversationMessage } from "./ipc-conversation-messages";

export const COMPUTER_TIME_UP_ITEM_TYPE_PREFIX = "computer-time-up:";

/**
 * A cloud computer did not start because the daily time of a Pokebots account is used up. The chat shows
 * a card with the reset time of the service. All the facts are in the item type, so no client reads more.
 */
export interface ComputerTimeUpEvent {
  /** When the service gives new time, as an ISO 8601 time in UTC, to the second. */
  resetsAt: string;
  /** The computer of this work exists. It is paused and keeps its files. */
  saved: boolean;
  /** The one-time routine that continues the work after the reset. Null when nothing continues it. */
  routineId: string | null;
}

/** A routine id that keeps the item type within its 128 characters. */
function isCardRoutineId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/u.test(value);
}

export function computerTimeUpItemType(event: ComputerTimeUpEvent): string {
  const seconds = Math.floor(Date.parse(event.resetsAt) / 1000);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error("A valid reset time is required.");
  const routine = event.routineId !== null && isCardRoutineId(event.routineId) ? `:${event.routineId}` : "";
  return `${COMPUTER_TIME_UP_ITEM_TYPE_PREFIX}${seconds}:${event.saved ? "1" : "0"}${routine}`;
}

export function computerTimeUpEvent(message: ConversationMessage): ComputerTimeUpEvent | null {
  if (message.author !== "system" || message.source !== "system" || message.status !== "completed") return null;
  if (!message.itemType?.startsWith(COMPUTER_TIME_UP_ITEM_TYPE_PREFIX)) return null;
  const [seconds = "", saved = "", routineId = null, ...rest] = message.itemType
    .slice(COMPUTER_TIME_UP_ITEM_TYPE_PREFIX.length)
    .split(":");
  if (rest.length > 0 || !/^\d{1,11}$/u.test(seconds) || (saved !== "0" && saved !== "1")) return null;
  if (routineId !== null && !isCardRoutineId(routineId)) return null;
  return { resetsAt: new Date(Number(seconds) * 1000).toISOString(), saved: saved === "1", routineId };
}
