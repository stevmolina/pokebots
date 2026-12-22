import type { ChannelSummary, ServerSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomInvitation } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { STORY_SERVERS } from "../../preview/fixtures";
import {
  defaultRoomServer,
  joinedRooms,
  mergeMachineRooms,
  ownsSharedRooms,
  sharedRoomsReachable,
} from "./all-machines-rooms";

const [local, joined] = STORY_SERVERS;
if (!joined) throw new Error("Missing joined server fixture");
const owned: ServerSummary = {
  ...joined,
  id: "work",
  role: "owner",
  state: "online",
  compatibility: {
    localAppVersion: "0.73.0",
    hostAppVersion: "0.73.0",
    localProtocol: { minimum: 1, maximum: 1 },
    hostProtocol: { minimum: 1, maximum: 1 },
    negotiatedProtocol: 1,
    capabilities: ["shared-rooms-v1"],
  },
};

const invitation = (id: string): SharedRoomInvitation => ({
  id,
  roomName: "Launch",
  from: { id: "ana", name: "Ana", tag: "AAAA", handle: null },
  createdAt: null,
  expiresAt: null,
});

const channel = (id: string, extra: Partial<ChannelSummary> = {}): ChannelSummary => ({
  id,
  name: id,
  title: "",
  instructions: "",
  members: [],
  leadAgentId: null,
  archived: false,
  revision: 1,
  createdAt: "2026-12-22T00:00:00.000Z",
  unreadCount: 0,
  activeTasks: 0,
  lastMessage: null,
  room: {
    roomId: `room-${id}`,
    name: id,
    role: "owner",
    people: [],
    settings: { guests: "answer", together: false, togetherLimit: 10, paused: false },
    paused: false,
    connection: "ok",
    stopped: false,
    features: ["handles", "members", "bots", "files", "once"],
  },
  ...extra,
});

describe("own servers with shared rooms", () => {
  it("takes this computer and a joined server that the account owns and that has the capability", () => {
    const { compatibility: _compat, ...withoutCompat } = owned;
    expect(ownsSharedRooms(local)).toBe(true);
    expect(ownsSharedRooms(owned)).toBe(true);
    expect(ownsSharedRooms({ ...owned, role: "admin" })).toBe(false);
    expect(ownsSharedRooms(withoutCompat)).toBe(false);
    expect(sharedRoomsReachable({ ...owned, state: "offline" })).toBe(false);
  });

  it("starts with the open server, else the first one that is online", () => {
    const offline: ServerSummary = { ...owned, id: "off", state: "offline" };
    expect(defaultRoomServer([local, owned], "work")).toBe("work");
    expect(defaultRoomServer([offline, owned], "someone-else")).toBe("work");
    expect(defaultRoomServer([local, owned], local.id, ["work"])).toBe("work");
    expect(defaultRoomServer([{ ...owned, role: "member" }], "work")).toBeUndefined();
  });
});

describe("merged shared rooms", () => {
  const sources = [
    { serverId: "local", invitations: [invitation("i1")], rooms: [channel("c1")] },
    { serverId: "work", invitations: [invitation("i1"), invitation("i2")], rooms: [channel("c1")] },
  ];

  it("shows one invitation once, with each server that has it", () => {
    const merged = mergeMachineRooms({ sources, activeServerId: "local", filter: null });
    expect(merged.invitations.map((entry) => [entry.id, entry.serverIds])).toEqual([
      ["i1", ["local", "work"]],
      ["i2", ["work"]],
    ]);
  });

  it("keeps the ids of the open server and names the server in the others", () => {
    const merged = mergeMachineRooms({ sources, activeServerId: "local", filter: null });
    expect(merged.channels.map((room) => room.id)).toEqual(["c1", "machine:work:c1"]);
    expect(merged.channelServers.get("machine:work:c1")).toEqual({ serverId: "work", channelId: "c1" });
    expect(merged.channelServers.get("c1")).toEqual({ serverId: "local", channelId: "c1" });
  });

  it("keeps only the rooms of the filtered server, and every invitation", () => {
    const merged = mergeMachineRooms({ sources, activeServerId: "local", filter: "work" });
    expect(merged.channels.map((room) => room.id)).toEqual(["machine:work:c1"]);
    expect(merged.invitations).toHaveLength(2);
  });

  it("hides an invitation that was answered here", () => {
    const merged = mergeMachineRooms({ sources, activeServerId: "local", filter: null, answered: new Set(["i1"]) });
    expect(merged.invitations.map((entry) => entry.id)).toEqual(["i2"]);
  });

  it("lists only joined rooms", () => {
    const { room: _room, ...privateChannel } = channel("private");
    const channels = [channel("room"), channel("left", { archived: true }), privateChannel];
    expect(joinedRooms(channels).map((entry) => entry.id)).toEqual(["room"]);
  });
});
