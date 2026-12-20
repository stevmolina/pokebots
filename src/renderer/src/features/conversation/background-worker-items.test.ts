import { describe, expect, it } from "vitest";
import { backgroundWorkerItems } from "./background-worker-items";

const base = {
  agent: undefined,
  messages: [],
  tasks: [],
  replies: [],
  onOpenSubagent: () => undefined,
  onOpenTask: () => undefined,
  onOpenAgent: () => undefined,
};
const sub = (status: string, background?: true) => ({
  id: "toolu_1",
  title: "Audit worker rows",
  status,
  startedAt: "2026-11-04T17:00:00.000Z",
  ...(background ? { background } : {}),
});
const titles = (messages: Parameters<typeof backgroundWorkerItems>[0]["messages"], _activeTurnId: string | null) =>
  backgroundWorkerItems({ ...base, messages }).map((item) => `${item.title}:${item.state}`);

describe("backgroundWorkerItems subagents", () => {
  it("keeps a background subagent after its turn ended", () => {
    expect(titles([{ turnId: "turn-1", subagents: [sub("running", true)] }], null)).toEqual([
      "Audit worker rows:running",
    ]);
  });
  it("keeps the row of a finished subagent until the person's next message", () => {
    const ask = (createdAt: string) => ({ author: "you" as const, createdAt });
    const ran = { turnId: "turn-1", subagents: [sub("completed", true)] };
    expect(titles([ask("2026-11-04T16:59:00.000Z"), ran], null)).toEqual(["Audit worker rows:completed"]);
    expect(titles([ask("2026-11-04T16:59:00.000Z"), ran, ask("2026-11-04T17:05:00.000Z")], null)).toEqual([]);
  });
  it("keeps a subagent that ran through the person's message and ended after it", () => {
    const ended = { ...sub("completed", true), endedAt: "2026-11-04T17:10:00.000Z" };
    expect(titles([{ subagents: [ended] }, { author: "you", createdAt: "2026-11-04T17:05:00.000Z" }], null)).toEqual([
      "Audit worker rows:completed",
    ]);
  });
  it("shows no finished subagent when the person's message is not loaded", () => {
    expect(titles([{ turnId: "turn-1", subagents: [sub("completed", true)] }], null)).toEqual([]);
  });
  it("uses the latest state when a later message reports the end", () => {
    expect(
      titles(
        [
          { turnId: "turn-1", subagents: [sub("running", true)] },
          { turnId: "turn-2", subagents: [sub("stopped", true)] },
        ],
        "turn-2",
      ),
    ).toEqual([]);
  });
  it("leaves foreground subagents to the turn's own activity", () => {
    expect(titles([{ turnId: "turn-1", subagents: [sub("running")] }], "turn-1")).toEqual([]);
  });
});
