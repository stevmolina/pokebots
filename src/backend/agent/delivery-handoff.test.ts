import type { ConversationSnapshot } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import type { DeliveryContext } from "../mailbox-store";
import { type DeliveryPromptSources, deliveryPromptInput } from "./delivery-content";

function prompt(extra: Partial<DeliveryContext>): string {
  const context: DeliveryContext = {
    delivery: {
      id: "delivery-1",
      messageId: "message-1",
      recipientAgentId: "alice",
      sender: { kind: "agent", agentId: "alice" },
      text: "Check the header.",
      attachments: [],
      replyToMessageId: null,
      status: "queued",
      position: 0,
      turnId: null,
      error: null,
      createdAt: "2026-11-28T00:00:00.000Z",
    },
    managedAttachments: [],
    ...extra,
  };
  const snapshot: ConversationSnapshot = {
    agentId: "alice",
    threadId: "thread-1",
    activeTurnId: null,
    revision: 0,
    messages: [],
  };
  const sources: DeliveryPromptSources = {
    agentNames: new Map([["alice", "Alice"]]),
    snapshot,
    routineRun: null,
  };
  return deliveryPromptInput(context, sources)
    .flatMap((item) => (item.type === "text" ? [item.text] : []))
    .join("\n");
}

describe("deliveryPromptInput self messages", () => {
  it("frames a start_task brief differently from a handoff into another thread", () => {
    expect(prompt({})).toContain("openbot.start_task");
    const handoff = prompt({ threadHandoff: true, senderTaskId: "task-9" });
    expect(handoff).toContain("another chat of yours");
    expect(handoff).toContain('taskId "task-9"');
    expect(handoff).not.toContain("openbot.start_task brief");
    expect(handoff).not.toContain("You started this task");
  });
});
