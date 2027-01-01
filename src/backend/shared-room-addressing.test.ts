import { serializeChatTagReference } from "@pokebots/contracts/chat-tag-references";
import { roomRecipientAddress, SHARED_ROOM_TOGETHER_LIMITS } from "@pokebots/contracts/shared-rooms";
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
  repliesTo: null,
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

  it("leaves a message of a person with no address to the model, and never one of an agent", () => {
    const open = (change: Partial<SharedRoomRequest>) => sharedRoomStarts(request(change)).open;
    expect(open({ text: "but show them" })).toBe(true);
    expect(open({ text: "but show them", author: ben })).toBe(true);
    expect(open({ text: "but show them", author: benAgent })).toBe(false);
    expect(open({ text: "@Writer show them" })).toBe(false);
    expect(open({ text: "@Analyst show them" })).toBe(false);
    expect(open({ text: "show them", mine: [] })).toBe(false);
    expect(open({ text: "show them", roomPaused: true })).toBe(false);
    const off = { guests: "off", together: true, togetherLimit: 10, paused: false } as const;
    expect(open({ text: "show them", author: ben, settings: off })).toBe(false);
    expect(open({ text: "show them", settings: off })).toBe(true);
  });

  it("starts the agent that a reply quotes, and leaves a reply to another agent alone", () => {
    const reply = (repliesTo: SharedRoomRequest["repliesTo"]) =>
      sharedRoomStarts(request({ text: "and the colours?", repliesTo }));
    expect(reply({ agentId: "ana-writer" })).toMatchObject({
      starts: [{ agentId: "ana-writer", reason: "reply" }],
      open: false,
    });
    expect(reply({ agentId: null })).toMatchObject({ starts: [], open: false });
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
    expect(sharedRoomStarts(request({ text: "@Designer draw it" }))).toMatchObject({
      starts: [],
      open: false,
      ambiguous: true,
    });
    expect(started(request({ text: "@Designer draw it", author: ben }))).toEqual([]);
    expect(started(request({ text: "@Writer write it", author: ben }))).toEqual(["ana-writer"]);
  });

  it("routes a picked bot to its account and ID even after a rename", () => {
    const id = roomRecipientAddress("ana-id", { id: "ana-designer", name: "Old name", open: true });
    const text = serializeChatTagReference("agent", "Old name (Ana #aaaa)", id) + " draw it";
    const input = request({
      text,
      myAccountId: "ana-id",
      mine: [
        { id: "ana-designer", name: "New name" },
        { id: "another", name: "Old name" },
      ],
    });
    expect(started(input)).toEqual(["ana-designer"]);
    expect(sharedRoomStarts({ ...input, myAccountId: "another-id" })).toMatchObject({ starts: [], open: false });
    expect(sharedRoomStarts({ ...input, mine: [{ id: "another", name: "Old name" }] })).toMatchObject({
      starts: [],
      open: false,
    });
  });

  it("asks the sender to choose when two people have the same legacy owner label", () => {
    expect(
      sharedRoomStarts(
        request({
          text: "@Designer (Ana) draw it",
          myOwnerLabel: "Ana #aaaa",
          theirs: [{ owner: "Ana", ownerLabel: "Ana #bbbb", name: "Designer" }],
        }),
      ),
    ).toMatchObject({ starts: [], open: false, ambiguous: true });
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

  it("enforces per-bot guest overrides for mixed mentions, @everyone, handoffs, replies and open messages", () => {
    const mixed = {
      guests: "answer" as const,
      botGuests: { "ana-designer": "work" as const, "ana-writer": "off" as const },
      together: true,
      togetherLimit: 10 as const,
      paused: false,
    };
    // Mixed @everyone from guest starts only bots whose effective permission is not "off".
    expect(started(request({ text: "@everyone check this", author: ben, settings: mixed }))).toEqual(["ana-designer"]);
    // Direct mention of an "off" bot by guest starts nothing and does not open judge routing.
    expect(sharedRoomStarts(request({ text: "@Writer help", author: ben, settings: mixed }))).toMatchObject({
      starts: [],
      open: false,
    });
    // Reply to an "off" bot by guest starts nothing and does not open judge routing.
    expect(
      sharedRoomStarts(
        request({ text: "more details?", author: ben, repliesTo: { agentId: "ana-writer" }, settings: mixed }),
      ),
    ).toMatchObject({ starts: [], open: false });
    // Guest-originated handoff to an "off" bot starts nothing; handoff to an allowed bot starts it.
    expect(
      started(request({ text: "@Writer (Ana) check", author: benAgent, fromGuest: true, settings: mixed })),
    ).toEqual([]);
    expect(
      started(request({ text: "@Designer (Ana) check", author: benAgent, fromGuest: true, settings: mixed })),
    ).toEqual(["ana-designer"]);
    // Owner still controls their own "off" bot.
    expect(started(request({ text: "@Writer help", settings: mixed }))).toEqual(["ana-writer"]);
    // Default "off" with one overridden bot still opens judge routing and allows mentioning that bot.
    const defaultOffOneOpen = {
      guests: "off" as const,
      botGuests: { "ana-writer": "work" as const },
      together: false,
      togetherLimit: 10 as const,
      paused: false,
    };
    expect(
      sharedRoomStarts(request({ text: "who can help?", author: ben, settings: defaultOffOneOpen })),
    ).toMatchObject({
      starts: [],
      open: true,
    });
    expect(started(request({ text: "@everyone help", author: ben, settings: defaultOffOneOpen }))).toEqual([
      "ana-writer",
    ]);
    // All bots effectively "off" disables open judge routing for guests.
    const allOff = {
      guests: "work" as const,
      botGuests: { "ana-designer": "off" as const, "ana-writer": "off" as const },
      together: false,
      togetherLimit: 10 as const,
      paused: false,
    };
    expect(sharedRoomStarts(request({ text: "who can help?", author: ben, settings: allOff }))).toMatchObject({
      starts: [],
      open: false,
    });
  });

  it("leaves a bot of my other machine to that machine", () => {
    const elsewhere = [{ name: "Painter" }, { name: "Writer" }];
    const starts = (change: Partial<SharedRoomRequest>) => sharedRoomStarts(request({ elsewhere, ...change }));
    expect(starts({ text: "@Painter draw it", origin: "here" })).toMatchObject({ starts: [], open: false });
    // Both machines have a Writer: the one where I write answers, and the other one stays quiet.
    expect(starts({ text: "@Writer write it", origin: "here" }).starts).toEqual([
      { agentId: "ana-writer", reason: "mention" },
    ]);
    expect(starts({ text: "@Writer write it", origin: "host" })).toMatchObject({ starts: [], open: false });
    // Written in Rooms itself, no machine of mine saw it first.
    expect(starts({ text: "@Writer write it", origin: "rooms" }).starts).toEqual([
      { agentId: "ana-writer", reason: "mention" },
    ]);
    // Another person cannot say which of the two they mean by the name alone.
    expect(starts({ text: "@Writer write it", author: ben }).starts).toEqual([]);
  });
});
