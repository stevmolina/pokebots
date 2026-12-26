import { roomAuthorPicture, roomPicture, roomPortraits, type SharedRoomPerson } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { decodeMessages, decodeRoomDetail } from "./shared-rooms-api";

const avatarUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP9hEf2YQAAAABJRU5ErkJggg==";
const a: SharedRoomPerson = {
  id: "a",
  name: "A",
  tag: "1234",
  role: "owner",
  online: true,
  you: true,
  agents: [],
  avatarUrl,
};
const b: SharedRoomPerson = {
  id: "b",
  name: "B",
  tag: "2345",
  role: "member",
  online: false,
  you: false,
  agents: [{ name: "Bot", open: true, avatarUrl }],
};

describe("shared room portraits", () => {
  it("reads the optional Rooms account thumbnail and stable bot identity", () => {
    const detail = decodeRoomDetail({
      room: { id: "r", name: "Launch" },
      members: [{ id: "a", name: "A", role: "owner", avatar: avatarUrl, bots: [{ id: "stable", name: "Designer" }] }],
    });
    expect(roomPicture(detail.members[0]?.avatar)).toBe(avatarUrl);
    const messages = decodeMessages({
      messages: [{ id: 1, author: "A", kind: "agent", body: "Hello", author_id: "a", bot_id: "stable" }],
    });
    expect(messages.messages[0]?.bot_id).toBe(detail.members[0]?.bots?.[0]?.id);
  });
  it("prefers people, then their bot, regardless of presence order", () => {
    expect(roomPortraits([b, a])).toEqual(roomPortraits([a, b]));
    expect(roomPortraits([b, a])[0]?.photo).toBe(avatarUrl);
    expect(roomPortraits([b, a])[1]?.bot?.name).toBe("Bot");
    expect(roomAuthorPicture([a, b], "B", "Bot")).toBe(avatarUrl);
  });
  it("never loads a private path or a peer's server", () => {
    for (const bad of [
      "file:///tmp/photo",
      "https://example.com/image.jpg",
      "data:image/svg+xml;base64,AAA",
      "data:image/jpeg;base64," + "a".repeat(32768),
    ])
      expect(roomPicture(bad)).toBeNull();
  });
  it("does not guess between two people with the same name", () => {
    const people = [a, { ...b, name: a.name }];
    expect(roomAuthorPicture(people, "A")).toBeNull();
    expect(roomAuthorPicture(people, "A #1234")).toBe(avatarUrl);
    expect(roomPortraits([{ ...b, agents: [] }])[0]?.face).toBeNull();
  });
});
