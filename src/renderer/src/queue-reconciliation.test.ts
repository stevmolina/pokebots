import type { QueueDelivery } from "@pokebots/contracts/ipc";
import { expect, it } from "vitest";
import { queueAfterTurnCompleted } from "./queue-reconciliation";

function delivery(id: string, turnId: string | null, status: QueueDelivery["status"]): QueueDelivery {
  return {
    id,
    messageId: id,
    recipientAgentId: "agent",
    sender: { kind: "user" },
    text: id,
    attachments: [],
    replyToMessageId: null,
    status,
    position: null,
    turnId,
    error: null,
    createdAt: "",
  };
}

it("drops a finished turn's stale delivery when a queue read arrives after completion", () => {
  const finished = delivery("first", "finished", "running");
  const next = delivery("next", "new-turn", "running");
  const starting = delivery("starting", null, "starting");
  const queued = delivery("queued", null, "queued");
  const snapshot = { agentId: "agent", deliveries: [finished, next, starting, queued] };

  expect(queueAfterTurnCompleted(snapshot, "finished", false).deliveries).toEqual([next, starting, queued]);
  expect(queueAfterTurnCompleted(snapshot, "finished").deliveries).toEqual([next, queued]);
});
