import type { AgentApproval, AgentEvent, AgentRuntimeApproval, TeamRealtimeEvent } from "@pokebots/contracts/ipc";
import { approvalIsCut, keepWholeApprovals, reconcilePendingRequests } from "@pokebots/team-client/runtime-attention";

/**
 * An approval that an agent waits on. The `approval` event carries the whole request. A runtime
 * snapshot carries a short copy, and marks it `truncated` when it cut a command, path or reason.
 */
export type PendingApproval = (AgentApproval | AgentRuntimeApproval) & {
  /** The host does not date approvals. Count only how long this device has seen the request. */
  firstSeenAt?: number;
};

export function sameApproval(left: PendingApproval, right: PendingApproval): boolean {
  return (
    sameRequest(left.requestId, right.requestId) &&
    left.agentId === right.agentId &&
    left.threadId === right.threadId &&
    left.turnId === right.turnId &&
    left.kind === right.kind &&
    (approvalIsCut(left) ||
      approvalIsCut(right) ||
      JSON.stringify(left.permissions) === JSON.stringify(right.permissions)) &&
    (["command", "reason", "cwd", "grantRoot"] as const).every((field) => {
      const a = left[field];
      const b = right[field];
      if (a === b) return true;
      if (a === null || b === null) return false;
      return (approvalIsCut(left) && b.startsWith(a)) || (approvalIsCut(right) && a.startsWith(b));
    })
  );
}

function observed(current: readonly PendingApproval[], approval: PendingApproval): PendingApproval {
  const previous = current.find((item) => sameApproval(item, approval));
  if (approval === previous) return approval;
  return { ...approval, firstSeenAt: previous?.firstSeenAt ?? Date.now() };
}

/** The host has no such request now: another client answered it, or its turn ended. */
export class InactiveRequestError extends Error {}

function sameRequest(left: string | number, right: string | number) {
  return String(left) === String(right);
}

/** True when the phone shows less than the host asks about, so it must not offer Allow. */
export function approvalIsPartial(approval: PendingApproval): boolean {
  return approvalIsCut(approval);
}

/**
 * Folds one host event into the approvals of one server, in the order they arrived. A snapshot is
 * the current state. For an entry that the snapshot cut, it keeps the whole copy that an earlier
 * event delivered for the same request.
 */
export function reducePendingApprovals(
  current: readonly PendingApproval[],
  event: AgentEvent | TeamRealtimeEvent,
): readonly PendingApproval[] {
  switch (event.type) {
    case "runtime-snapshot": {
      const next = reconcilePendingRequests<PendingApproval>(
        current,
        keepWholeApprovals(current, event.snapshot.pendingApprovals).map((item) => observed(current, item)),
        event.snapshot.attentionComplete,
      );
      return next.length === current.length && next.every((item, index) => item === current[index]) ? current : next;
    }
    case "approval":
      return [
        ...current.filter((item) => !sameRequest(item.requestId, event.approval.requestId)),
        observed(current, event.approval),
      ];
    case "agent-input-resolved":
      return event.kind === "approval" ? withoutRequest(current, event.requestId) : current;
    case "turn-completed": {
      const next = current.filter((item) => item.agentId !== event.agentId || item.turnId !== event.turnId);
      return next.length === current.length ? current : next;
    }
    default:
      return current;
  }
}

function withoutRequest(current: readonly PendingApproval[], requestId: string | number) {
  const next = current.filter((item) => !sameRequest(item.requestId, requestId));
  return next.length === current.length ? current : next;
}

/** Removes one answered or stale approval from the approvals of its server. */
export function dropApproval(
  byServer: Record<string, readonly PendingApproval[]>,
  serverId: string,
  approval: PendingApproval,
): Record<string, readonly PendingApproval[]> {
  const current = byServer[serverId];
  if (!current) return byServer;
  const next = current.filter((item) => item.firstSeenAt !== approval.firstSeenAt || !sameApproval(item, approval));
  return next.length === current.length ? byServer : { ...byServer, [serverId]: next };
}
