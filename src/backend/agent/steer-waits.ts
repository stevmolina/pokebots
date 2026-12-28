import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";

/** The steers that the provider did not read yet, each time that they change: `{ threadId, turnId, deliveryIds }`. */
export const PENDING_STEERS_METHOD = "openbot/turn-pending-steers";

/** The steers that an interrupt took out of a turn, from its `turn/completed`. */
export interface EndedTurnSteers {
  /** The provider runs them next, in the turn `turnId`. */
  carried: { turnId: string; deliveryIds: string[] } | null;
  /** The provider does not run them. */
  unread: string[];
}

export function endedTurnSteers(params: DynamicRecord): EndedTurnSteers {
  const carried = params.carriedSteers;
  return {
    carried:
      isDynamicRecord(carried) && isString(carried.turnId)
        ? { turnId: carried.turnId, deliveryIds: steerIds(carried.deliveryIds) }
        : null,
    unread: steerIds(params.unreadSteers),
  };
}

export function steerIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isString) : [];
}
