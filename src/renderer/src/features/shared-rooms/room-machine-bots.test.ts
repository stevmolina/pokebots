import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import {
  type MachineBots,
  type MachineReader,
  type RoomMachine,
  readMachineBots,
  roomBotRows,
} from "./room-machine-bots";

const machine = (id: string, patch: Partial<RoomMachine> = {}): RoomMachine => ({
  id,
  name: id.toUpperCase(),
  state: "online",
  merges: true,
  ...patch,
});
const mac = machine("mac");
const pc = machine("pc");
const signedIn = (id: string): SharedRoomsResult => ({
  connected: true,
  me: { id, name: "A user", tag: "a1b2", code: "a1b2c3", handle: null },
});

const reader = (patch: Partial<MachineReader> = {}): MachineReader => ({
  agentsOf: async () => [{ id: "pc-coder", name: "Coder" }],
  savedAgentsOf: () => [{ id: "pc-old", name: "Saved" }],
  state: async () => signedIn("me"),
  ...patch,
});
const read = (patch: Partial<MachineReader>, other = pc, open = mac) =>
  readMachineBots(reader(patch), other, { machine: open, me: "me" });
const fail = async (): Promise<never> => {
  throw new Error("no answer");
};

describe("readMachineBots", () => {
  it("offers the bots of a machine that can take part", async () => {
    expect(await read({})).toMatchObject({ problem: null, bots: [{ id: "pc-coder" }] });
  });

  it.each([
    ["offline", "offline"],
    ["error", "offline"],
    ["connecting", "connecting"],
    ["incompatible", "update"],
  ] as const)("shows the saved bots of a machine that is %s", async (state, problem) => {
    const result = await read({ agentsOf: fail, state: fail }, machine("pc", { state }));
    expect(result).toMatchObject({ problem, bots: [{ id: "pc-old" }] });
  });

  it("reports a bot list that did not load, and keeps the saved one", async () => {
    expect(await read({ agentsOf: fail })).toMatchObject({ problem: "failed", bots: [{ id: "pc-old" }] });
    expect(await read({ state: fail })).toMatchObject({ problem: "failed", bots: [{ id: "pc-coder" }] });
  });

  it("asks for an update of the machine that would replace the list", async () => {
    expect(await read({}, machine("pc", { merges: false }))).toMatchObject({ problem: "update", blocker: "PC" });
    expect(await read({}, pc, machine("mac", { merges: false }))).toMatchObject({ problem: "update", blocker: "MAC" });
  });

  it("refuses a machine with no Rooms account, or another one", async () => {
    expect(await read({ state: async () => ({ connected: false }) })).toMatchObject({ problem: "signedOut" });
    expect(await read({ state: async () => signedIn("someone-else") })).toMatchObject({ problem: "otherAccount" });
  });
});

describe("roomBotRows", () => {
  const other: MachineBots = {
    machine: pc,
    bots: [
      { id: "pc-coder", name: "Coder" },
      { id: "pc-helper", name: "Helper" },
    ],
    problem: null,
    blocker: "PC",
  };
  const rows = (patch: Partial<Parameters<typeof roomBotRows>[0]> = {}) =>
    roomBotRows({
      openMachine: mac,
      localBots: [{ id: "mac-designer", name: "Designer" }],
      members: ["mac-designer"],
      listed: ["mac-designer", "pc-coder"],
      others: [other],
      ...patch,
    }).map(({ id, serverId, machine: name, joined, problem }) => ({ id, serverId, name, joined, problem }));

  it("lists the bots of every machine and marks those in the room", () => {
    expect(rows()).toEqual([
      { id: "mac-designer", serverId: "", name: "MAC", joined: true, problem: null },
      { id: "pc-coder", serverId: "pc", name: "PC", joined: true, problem: null },
      { id: "pc-helper", serverId: "pc", name: "PC", joined: false, problem: null },
    ]);
  });

  it("keeps the reason on a bot that cannot join, but not on one that is in", () => {
    const offline = rows({ others: [{ ...other, problem: "offline" }] });
    expect(offline.map((row) => row.problem)).toEqual([null, null, "offline"]);
  });

  it("names no machine when there is one", () => {
    expect(rows({ others: [] })).toEqual([{ id: "mac-designer", serverId: "", name: "", joined: true, problem: null }]);
  });

  it("refuses a bot past the limit of the room", () => {
    const listed = Array.from({ length: 24 }, (_, index) => `bot-${index}`);
    expect(rows({ listed, members: [] }).map((row) => row.problem)).toEqual(["full", "full", "full"]);
  });
});
