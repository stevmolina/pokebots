import type { QueueDelivery } from "@pokebots/contracts/ipc";
import { QueuePanel } from "@pokebots/ui/features/conversation/QueuePanel";
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { requireFixture, STORY_AGENTS } from "../../preview/fixtures";

const sales = requireFixture(STORY_AGENTS[2], "Sales agent");

function delivery(overrides: Partial<QueueDelivery>): QueueDelivery {
  return {
    id: "delivery-1",
    messageId: "message-1",
    recipientAgentId: "chief",
    sender: { kind: "user" },
    text: "Send the plan",
    attachments: [],
    replyToMessageId: null,
    status: "queued",
    position: 1,
    turnId: null,
    error: null,
    createdAt: "2026-08-19T09:46:00.000Z",
    ...overrides,
  };
}

function renderQueue(deliveries: QueueDelivery[]) {
  render(() => (
    <QueuePanel
      deliveries={deliveries}
      agents={[sales]}
      canSteer={false}
      onCancel={vi.fn()}
      onEdit={vi.fn()}
      onReorder={vi.fn()}
    />
  ));
}

describe("QueuePanel", () => {
  it("names the bot that wrote a message in place of its report, and keeps the text of the person", () => {
    const report = "Status: done Result: https://example.com/pull/23";
    const sender = { kind: "agent", agentId: sales.id } as const;
    renderQueue([
      delivery({ id: "a", position: 1, sender, text: report, replyToMessageId: "question" }),
      delivery({ id: "b", position: 2, sender, text: "A note" }),
      delivery({ id: "c", position: 3 }),
    ]);
    expect(screen.getByText(`${sales.name} replied`).getAttribute("title")).toBe(report);
    expect(screen.getByText(`Message from ${sales.name}`)).toBeTruthy();
    expect(screen.queryByText(report)).toBeNull();
    expect(screen.getByText("Send the plan")).toBeTruthy();
  });

  it("shows the text of a bot that the app does not know", () => {
    renderQueue([delivery({ sender: { kind: "agent", agentId: "removed" }, text: "A note" })]);
    expect(screen.getByText("A note")).toBeTruthy();
  });
});
