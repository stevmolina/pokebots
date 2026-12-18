import { NewInstancePicker } from "@pokebots/ui/components/NewInstancePicker";
import type { AgentProfile } from "@pokebots/ui/data";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

// The picker lives in packages/ui, which has no test project; the renderer project is where its tests run.
function agent(id: string, name: string, title = ""): AgentProfile {
  return {
    id,
    name,
    title,
    description: "",
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
    time: "",
    preview: "",
  };
}

const AGENTS = [
  agent("research", "Research Desk"),
  agent("ops", "Ops Helper", "Mac fleet operations"),
  agent("mail", "Mail Sorter"),
  agent("mac", "Mac"),
];

function renderPicker() {
  const onSelectAgent = vi.fn();
  render(() => <NewInstancePicker open agents={AGENTS} onOpenChange={vi.fn()} onSelectAgent={onSelectAgent} />);
  const rows = () => Array.from(document.querySelectorAll<HTMLElement>(".global-search-result"));
  const input = screen.getByRole("textbox");
  if (!(input instanceof HTMLInputElement)) throw new Error("The picker has no search input.");
  // Solid applies a signal write on the next microtask, so every step waits for it.
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const type = async (value: string) => {
    input.value = value;
    fireEvent.input(input);
    await settle();
  };
  const row = (index: number) => {
    const found = rows()[index];
    if (!found) throw new Error(`No row ${index}.`);
    return found;
  };
  const active = () => rows().filter((row) => row.getAttribute("aria-current") === "true");
  return { onSelectAgent, rows, row, input, type, active, settle };
}

describe("NewInstancePicker highlight", () => {
  it("keeps the first row highlighted when rows slide under a resting pointer while typing", async () => {
    const { rows, row, type, active, input, onSelectAgent, settle } = renderPicker();
    const hovered = row(2);
    fireEvent.mouseOver(hovered);
    await settle();
    fireEvent.mouseEnter(hovered);
    await settle();
    await type("Mac");
    // Rows reorder under the motionless pointer: the browser fires mouseenter on the new row.
    fireEvent.mouseOver(row(1));
    await settle();
    fireEvent.mouseEnter(row(1));
    await settle();
    expect(active()).toHaveLength(1);
    expect(active()[0]).toBe(rows()[0]);
    expect(rows()[0]?.textContent).toContain("Mac");
    expect(rows()[0]?.textContent).not.toContain("Ops Helper");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectAgent).toHaveBeenCalledWith("mac");
  });

  it("moves the highlight on a real mouse move and selects on click", async () => {
    const { rows, row, active, onSelectAgent, settle } = renderPicker();
    fireEvent.mouseMove(row(2), { clientX: 10, clientY: 20 });
    await settle();
    expect(active()[0]).toBe(rows()[2]);
    fireEvent.click(row(2));
    await settle();
    expect(onSelectAgent).toHaveBeenCalledWith("mail");
  });

  it("ignores a mouse move at unchanged coordinates after typing", async () => {
    const { rows, row, type, active, settle } = renderPicker();
    fireEvent.mouseMove(row(2), { clientX: 10, clientY: 20 });
    await settle();
    await type("Mac");
    fireEvent.mouseMove(row(1), { clientX: 10, clientY: 20 });
    await settle();
    expect(active()[0]).toBe(rows()[0]);
    fireEvent.mouseMove(row(1), { clientX: 11, clientY: 21 });
    await settle();
    expect(active()[0]).toBe(rows()[1]);
  });
});
