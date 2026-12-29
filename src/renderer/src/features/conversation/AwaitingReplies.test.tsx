import {
  AwaitingReplies,
  type AwaitingReplyItem,
  composerProgress,
} from "@pokebots/ui/features/conversation/AwaitingReplies";
import type { BackgroundWorker } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

function makeWorker(overrides: Partial<BackgroundWorker> = {}): BackgroundWorker {
  return {
    id: "worker-1",
    recipientAgentId: "agent-1",
    agent: undefined,
    title: "Implement minimalist waiting card",
    activity: "Reviewing",
    step: 2,
    total: 3,
    since: new Date(Date.now() - 24 * 60_000).toISOString(),
    state: "running",
    onOpen: vi.fn(),
    ...overrides,
  };
}

function makeItem(overrides: Partial<AwaitingReplyItem> = {}): AwaitingReplyItem {
  return {
    id: "reply-1",
    recipientAgentId: "agent-1",
    name: "Pokedev",
    state: "working",
    ...overrides,
  };
}

describe("AwaitingReplies", () => {
  it("renders a single pending reply as a compact strip without a header row and supports collapsing", async () => {
    const worker = makeWorker();
    const { replies } = composerProgress([worker], [makeItem()]);
    render(() => <AwaitingReplies items={replies} />);

    expect(screen.queryByText("Waiting for replies")).toBeNull();
    expect(screen.queryByText("0/1")).toBeNull();
    expect(screen.getByText("Implement minimalist waiting card")).toBeTruthy();
    expect(screen.getByText("Pokedev")).toBeTruthy();
    expect(screen.getByText("Reviewing")).toBeTruthy();
    expect(screen.queryByText("2/3")).toBeNull();
    expect(screen.queryByText("Step 2 of 3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Implement minimalist waiting card/ }));
    expect(worker.onOpen).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Waiting for replies" }));
    expect(await screen.findByText("0/1")).toBeTruthy();
    expect(screen.getByText("Pokedev is working")).toBeTruthy();
  });

  it("shows the header row when two or more replies are pending and merges each single worker into its row", () => {
    const first = makeWorker({ id: "w1", recipientAgentId: "a1", title: "Share report", step: 2, total: 4 });
    const second = makeWorker({ id: "w2", recipientAgentId: "a2", title: "Check links", step: 1, total: 3 });
    const { replies } = composerProgress(
      [first, second],
      [
        makeItem({ id: "r1", recipientAgentId: "a1", name: "Pokebot" }),
        makeItem({ id: "r2", recipientAgentId: "a2", name: "Scout" }),
      ],
    );
    render(() => <AwaitingReplies items={replies} />);

    expect(screen.getByText("Waiting for replies")).toBeTruthy();
    expect(screen.getByText("0/2")).toBeTruthy();
    expect(screen.getByText("Share report")).toBeTruthy();
    expect(screen.getByText("Check links")).toBeTruthy();
    expect(screen.queryByText("2/4")).toBeNull();
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  it("keeps the header and dismiss button for a settled single reply", () => {
    const onDismiss = vi.fn();
    render(() => <AwaitingReplies items={[makeItem({ state: "failed" })]} onDismiss={onDismiss} />);

    expect(screen.getByText("No replies")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide this list" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("says that a lone bot owes a reply, and keeps a reply that is in out of the row", () => {
    const { unmount } = render(() => <AwaitingReplies items={[makeItem({ state: "asked" })]} />);
    expect(screen.getByText("Waiting for a reply")).toBeTruthy();
    unmount();

    const reply = "Status: done Result: https://example.com/pull/23";
    render(() => (
      <AwaitingReplies
        items={[makeItem(), makeItem({ id: "reply-2", state: "replied", preview: reply, continuation: true })]}
      />
    ));
    expect(screen.queryByText(reply)).toBeNull();
    expect(screen.getByTitle(reply).textContent).toContain("Pokedev");
  });
});
