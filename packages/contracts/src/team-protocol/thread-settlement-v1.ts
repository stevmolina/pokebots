// Frozen optional thread-settlement-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: any signed-in member reads
// and changes, for themselves only, where the sidebar puts each chat of the agents that they can see:
// pinned, settled, reopened or snoozed. `threadId` is "main" for the agent's own chat, or the id of a
// side thread. Times are milliseconds of the host clock. `read` answers the member's states. `update`
// applies changes (`null` clears a field) and answers the states after them. `seed` applies the
// changes only when the member has no saved state yet. The host settles a chat by itself, for each
// member, 30 minutes after its last turn completed and the member read it, or at once when every pull
// request that it links is done and one merged after the member's latest message; new work wakes it.
// After each change, the host sends `thread-settlement-changed` with the whole list to each
// connection of that member that advertises this capability, and to no other member. The states hold
// ids and times only. The read leaves out the agents that the member cannot see. Widening any of it
// needs a second capability string.
import { isDynamicRecord } from "../runtime-values";
import {
  isThreadSettlementSnapshot,
  parseUpdateThreadSettlementInput,
  type ThreadSettlementSnapshot,
} from "../thread-settlement";
import { type AdminDecoder, adminRoute, empty, type OptionalRouteCodec } from "./admin-wire";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const THREAD_SETTLEMENT_CAPABILITY = "thread-settlement-v1";

export const THREAD_SETTLEMENT_ROUTES = {
  read: "/v1/thread-settlement",
  update: "/v1/thread-settlement/update",
  seed: "/v1/thread-settlement/seed",
} as const;

const snapshot: AdminDecoder = (input) => {
  if (!isThreadSettlementSnapshot(input)) throw new Error("Invalid thread settlement.");
  return {
    threads: input.threads.map((state) => {
      const wire: Record<string, TeamProtocolV2Json> = { agentId: state.agentId, threadId: state.threadId };
      if (state.pinned !== undefined) wire.pinned = state.pinned;
      if (state.settledAt !== undefined) wire.settledAt = state.settledAt;
      if (state.settledBy !== undefined) wire.settledBy = state.settledBy;
      if (state.reopenedAt !== undefined) wire.reopenedAt = state.reopenedAt;
      if (state.snoozed !== undefined) wire.snoozed = { at: state.snoozed.at, until: state.snoozed.until };
      if (state.wokeAt !== undefined) wire.wokeAt = state.wokeAt;
      return wire;
    }),
    updatedAt: input.updatedAt,
  };
};

const update: AdminDecoder = (input) => ({
  patches: parseUpdateThreadSettlementInput(input).patches.map((patch) => {
    const wire: Record<string, TeamProtocolV2Json> = { agentId: patch.agentId, threadId: patch.threadId };
    if (patch.pinned !== undefined) wire.pinned = patch.pinned;
    if (patch.settledAt !== undefined) wire.settledAt = patch.settledAt;
    if (patch.reopenedAt !== undefined) wire.reopenedAt = patch.reopenedAt;
    if (patch.snoozed !== undefined)
      wire.snoozed = patch.snoozed === null ? null : { at: patch.snoozed.at, until: patch.snoozed.until };
    return wire;
  }),
});

export const THREAD_SETTLEMENT_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [THREAD_SETTLEMENT_ROUTES.read, adminRoute(empty, snapshot)],
  [THREAD_SETTLEMENT_ROUTES.update, adminRoute(update, snapshot)],
  [THREAD_SETTLEMENT_ROUTES.seed, adminRoute(update, snapshot)],
]);

export type ThreadSettlementEvent = { type: "thread-settlement-changed" } & ThreadSettlementSnapshot;

/** The settlement event in `input`, or null for another event. A malformed settlement event throws. */
export function threadSettlementEvent(input: unknown): ThreadSettlementEvent | null {
  if (!isDynamicRecord(input) || input.type !== "thread-settlement-changed") return null;
  const value = { threads: input.threads, updatedAt: input.updatedAt };
  if (!isThreadSettlementSnapshot(value)) throw new Error("Invalid thread settlement event.");
  return { type: "thread-settlement-changed", threads: value.threads, updatedAt: value.updatedAt };
}
