import type { ChannelSummary } from "@pokebots/contracts/ipc";
import type { SharedRoomInvitation } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { machineRooms, mergeInvitations, reachableRoomServers } from "./room-machines";

const invitation = (id: string): SharedRoomInvitation => ({
  id,
  roomName: id,
  from: { id: "ana", name: "Ana", tag: "1a2b", handle: null },
  createdAt: null,
  expiresAt: null,
});

const channel = (id: string, at: string, extra: Partial<ChannelSummary> = {}) =>
  ({ id, createdAt: at, lastMessage: null, archived: false, room: {}, ...extra }) as ChannelSummary;

describe("mergeInvitations", () => {
  it("keeps each invitation once, with every server that can answer it, in the order of the servers", () => {
    const merged = mergeInvitations([
      { serverId: "a", invitations: [invitation("one")] },
      { serverId: "b", invitations: [invitation("two"), invitation("one")] },
      { serverId: "c", invitations: [] },
    ]);
    expect(merged.map(({ id, serverId, serverIds }) => ({ id, serverId, serverIds }))).toEqual([
      { id: "one", serverId: "a", serverIds: ["a", "b"] },
      { id: "two", serverId: "b", serverIds: ["b"] },
    ]);
  });
});

describe("machineRooms", () => {
  it("lists the shown shared rooms of every server by newest activity", () => {
    const rooms = machineRooms([
      {
        serverId: "a",
        hiddenIds: ["hidden"],
        channels: [
          channel("old", "2026-12-01T00:00:00Z"),
          channel("private", "2026-12-09T00:00:00Z", { room: undefined }),
          channel("deleted", "2026-12-09T00:00:00Z", { archived: true }),
          channel("hidden", "2026-12-09T00:00:00Z"),
        ],
      },
      {
        serverId: "b",
        hiddenIds: [],
        channels: [
          channel("talked", "2026-11-01T00:00:00Z", {
            lastMessage: { at: "2026-12-05T00:00:00Z", text: "Hi" } as ChannelSummary["lastMessage"],
          }),
        ],
      },
    ]);
    expect(rooms.map((room) => `${room.serverId}:${room.channel.id}`)).toEqual(["b:talked", "a:old"]);
  });
});

describe("reachableRoomServers", () => {
  it("leaves out only a server that does not answer", () => {
    const server = (id: string, state: "online" | "connecting" | "error", hostOffline = false) => ({
      id,
      state,
      hostOffline,
    });
    const reachable = reachableRoomServers([
      server("on", "online"),
      server("wait", "connecting"),
      server("failed", "error"),
      server("off", "connecting", true),
    ]);
    expect(reachable.map(({ id }) => id)).toEqual(["on", "wait"]);
  });
});
