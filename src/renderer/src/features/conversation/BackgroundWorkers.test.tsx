import { type BackgroundWorker, BackgroundWorkers } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";

function makeWorker(id: string, title: string, state: BackgroundWorker["state"] = "running"): BackgroundWorker {
  return {
    id,
    agent: undefined,
    title,
    since: new Date(Date.now() - 60_000).toISOString(),
    state,
    onOpen: vi.fn(),
  };
}

describe("Background workers", () => {
  it("shows only known steps, collapses and opens the selected task", async () => {
    const first = { ...makeWorker("a", "Alpha"), activity: "Testing", step: 2, total: 4 };
    const second = makeWorker("b", "Beta");
    render(() => <BackgroundWorkers items={[first, second]} />);
    const header = screen.getByRole("button", { name: /2 sub-agents/ });
    expect(screen.getAllByText(/Step /)).toHaveLength(1);
    expect(screen.getByText("Step 2 of 4")).toBeTruthy();
    fireEvent.click(header);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Testing/ })).toBeNull());
    fireEvent.click(header);
    fireEvent.click(await screen.findByRole("button", { name: /Beta/ }));
    expect(second.onOpen).toHaveBeenCalledOnce();
    expect(first.onOpen).not.toHaveBeenCalled();
  });
  it("clears on finish and expands for a new conversation", async () => {
    const [items, setItems] = createSignal([makeWorker("a", "Alpha")]);
    render(() => <BackgroundWorkers items={items()} />);
    fireEvent.click(screen.getByRole("button", { name: /1 sub-agent/ }));
    setItems([makeWorker("b", "Beta")]);
    expect(await screen.findByRole("button", { name: /Beta/ })).toBeTruthy();
    setItems([]);
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
  });
  it("keeps the ended workers as one closed row", async () => {
    const [items, setItems] = createSignal([makeWorker("a", "Alpha")]);
    render(() => <BackgroundWorkers items={items()} />);
    setItems([makeWorker("a", "Alpha", "completed"), makeWorker("b", "Beta", "failed")]);
    const header = await screen.findByRole("button", { name: /Ran 2 subagents/ });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Alpha/ })).toBeNull());
    fireEvent.click(header);
    expect(await screen.findByRole("button", { name: /Beta.*Failed/ })).toBeTruthy();
  });
});
