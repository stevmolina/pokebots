/**
 * The approvals that a shared room asks its owner for. They are ordinary approvals on the wire: the
 * prefix of the request id marks them, and a provider never makes such an id. A client that does not
 * know it shows a plain approval with the same text and the same two answers.
 */
import type { AgentApproval } from "./ipc-approvals";

/** An action that an agent proposes after a message of another person. */
export const SHARED_ROOM_ACTION_REQUEST = "shared-room-action:";
/** The result of an approved action. Accept posts it in the room. */
export const SHARED_ROOM_RESULT_REQUEST = "shared-room-result:";

export function sharedRoomApproval(approval: Pick<AgentApproval, "requestId">): "action" | "result" | null {
  const id = String(approval.requestId);
  if (id.startsWith(SHARED_ROOM_ACTION_REQUEST)) return "action";
  return id.startsWith(SHARED_ROOM_RESULT_REQUEST) ? "result" : null;
}
