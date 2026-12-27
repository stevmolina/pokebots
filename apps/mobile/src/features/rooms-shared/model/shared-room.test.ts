import {
  matchesRoomRecipient,
  SHARED_ROOM_DEFAULT_SETTINGS,
  type SharedRoomView,
} from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { roomMentions, submittedPerson, typedPeople } from "./shared-room";

const maria = { id: "maria", name: "Maria Gomez", tag: "1a2b", handle: null };

describe("the people field of a shared room", () => {
  it("keeps a space in a name, so the contact search continues", () => {
    expect(typedPeople("Maria ")).toEqual({ chip: null, text: "Maria " });
  });

  it("makes a chip from an address at a space, and from any text at a comma", () => {
    for (const address of ["@ana", "ana@example.com", "7K3M-Q9TD"])
      expect(typedPeople(`${address} `).chip?.invitee).toEqual({ address });
    expect(typedPeople("Maria Gomez,").chip?.invitee).toEqual({ address: "Maria Gomez" });
    expect(typedPeople(" ; ")).toEqual({ chip: null, text: "" });
  });

  it("takes the one matching contact at Done, else what is typed", () => {
    expect(submittedPerson("Maria G", [maria])?.invitee).toEqual({ contactId: "maria" });
    expect(submittedPerson("@ana", [])?.invitee).toEqual({ address: "@ana" });
    expect(submittedPerson("Maria", [maria, { ...maria, id: "other" }])?.invitee).toEqual({ address: "Maria" });
    expect(submittedPerson("", [maria])).toBeNull();
  });
});

describe("the shared room mention picker", () => {
  it("finds a ninth matching bot by owner and distinguishes identical owner names", () => {
    const room: SharedRoomView = {
      roomId: "room",
      name: "Room",
      role: "owner",
      settings: SHARED_ROOM_DEFAULT_SETTINGS,
      paused: false,
      connection: "ok",
      stopped: false,
      features: ["bots"],
      people: Array.from({ length: 10 }, (_, index) => ({
        id: `person-${index}`,
        name: index < 8 ? `Owner ${index}` : "Ben",
        tag: `tag${index}`,
        role: "member",
        you: false,
        online: true,
        agents: [{ id: `bot-${index}`, name: "Designer", open: true }],
      })),
    };
    const byName = roomMentions(room).filter((entry) => matchesRoomRecipient(entry, "Designer"));
    const byOwner = roomMentions(room).filter((entry) => matchesRoomRecipient(entry, "Ben"));
    expect(byName).toHaveLength(10);
    expect(byOwner.map(({ label }) => label)).toEqual(["Designer (Ben #tag8)", "Designer (Ben #tag9)"]);
    expect(new Set(byOwner.map(({ id }) => id)).size).toBe(2);
  });
});
