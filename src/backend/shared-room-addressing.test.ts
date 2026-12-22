import { SHARED_ROOM_TOGETHER_LIMITS } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { type SharedRoomRequest, sharedRoomStarts } from "./shared-room-addressing";

/** Ana's server: Ana has Designer and Writer, Ben has Designer and Analyst. */
const request = (change: Partial<SharedRoomRequest> = {}): SharedRoomRequest => ({
  text: "",
  author: { kind: "person", person: "Ana", isMe: true },
  me: "Ana",
  mine: [
    { id: "ana-designer", name: "Designer" },
    { id: "ana-writer", name: "Writer" },
  ],
  theirs: [
    { owner: "Ben", name: "Designer" },
    { owner: "Ben", name: "Analyst" },
  ],
  settings: { guests: "answer", together: false, togetherLimit: 10, paused: false },
  roomPaused: false,
  agentsInARow: 0,
  askedBy: null,
  fromGuest: false,
  ...change,
});
const ben = { kind: "person", person: "Ben", isMe: false } as const;
const benAgent = { kind: "agent", person: "Ben", isMe: false } as const;
const started = (input: SharedRoomRequest) => sharedRoomStarts(input).starts.map((start) => start.agentId);

describe("who starts in a shared room", () => {
  it("starts nothing without a mention", () => {
    expect(started(request({ text: "The Writer and the Designer did well." }))).toEqual([]);
    expect(started(request({ text: "writer@example.com", author: ben }))).toEqual([]);
  });

  it("starts my agent for a mention anywhere in a message of a person", () => {
    expect(started(request({ text: "Can you check this, @Writer?" }))).toEqual(["ana-writer"]);
    expect(started(request({ text: "I ask @Writer (Ana) to do it", author: ben }))).toEqual(["ana-writer"]);
  });

  it("starts every agent of mine for @everyone from a person, and none from an agent", () => {
    expect(started(request({ text: "Hello @everyone", author: ben }))).toEqual(["ana-designer", "ana-writer"]);
    expect(started(request({ text: "@everyone look", author: benAgent }))).toEqual([]);
  });

  it("keeps agents with the same name of two people apart", () => {
    expect(started(request({ text: "@Designer (Ben) draw it" }))).toEqual([]);
    expect(started(request({ text: "@Designer (Ana) draw it", author: ben }))).toEqual(["ana-designer"]);
    // A plain name from here is mine. From Ben, who has a Designer too, it is Ben's.
    expect(started(request({ text: "@Designer draw it" }))).toEqual(["ana-designer"]);
    expect(started(request({ text: "@Designer draw it", author: ben }))).toEqual([]);
    expect(started(request({ text: "@Writer write it", author: ben }))).toEqual(["ana-writer"]);
  });

  it("starts an agent from another agent only when the answer opens with the mention", () => {
    expect(started(request({ text: "I think @Writer (Ana) can help.", author: benAgent }))).toEqual([]);
    expect(sharedRoomStarts(request({ text: "@Writer (Ana) over to you", author: benAgent })).starts).toEqual([
      { agentId: "ana-writer", reason: "handoff" },
    ]);
  });

  it("stops handoffs after three agent messages in a row", () => {
    const handoff = (agentsInARow: number) =>
      sharedRoomStarts(request({ text: "@Writer (Ana) go", author: benAgent, agentsInARow }));
    expect(handoff(2)).toMatchObject({ starts: [{ agentId: "ana-writer" }], stopped: false });
    expect(handoff(3)).toMatchObject({ starts: [], stopped: true });
  });

  it.each(SHARED_ROOM_TOGETHER_LIMITS)("stops agents that work together at %i messages", (limit) => {
    const settings = { guests: "answer", together: true, togetherLimit: limit, paused: false } as const;
    const handoff = (agentsInARow: number) =>
      sharedRoomStarts(request({ text: "@Writer (Ana) go", author: benAgent, settings, agentsInARow }));
    expect(handoff(limit - 1).stopped).toBe(false);
    expect(handoff(limit)).toMatchObject({ starts: [], stopped: true });
  });

  it("replies back to the agent that asked only when agents work together", () => {
    const input = request({ text: "Done.", author: benAgent, askedBy: "ana-writer", agentsInARow: 1 });
    expect(started(input)).toEqual([]);
    expect(sharedRoomStarts({ ...input, settings: { ...input.settings, together: true } }).starts).toEqual([
      { agentId: "ana-writer", reason: "reply" },
    ]);
  });

  it("starts nothing for another person when guests are off, or for anyone when paused", () => {
    const off = { guests: "off", together: false, togetherLimit: 10, paused: false } as const;
    expect(started(request({ text: "@Writer go", author: ben, settings: off }))).toEqual([]);
    expect(started(request({ text: "@Writer go", settings: off }))).toEqual(["ana-writer"]);
    expect(started(request({ text: "@Writer go", settings: { ...off, paused: true } }))).toEqual([]);
    expect(started(request({ text: "@Writer go", roomPaused: true }))).toEqual([]);
  });

  it("marks a request that another person led to as a guest request", () => {
    expect(sharedRoomStarts(request({ text: "@Writer go", author: ben })).guest).toBe(true);
    expect(sharedRoomStarts(request({ text: "@Writer go", fromGuest: true })).guest).toBe(true);
    expect(sharedRoomStarts(request({ text: "@Writer go" })).guest).toBe(false);
  });
});
