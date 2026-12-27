import { describe, expect, it } from "vitest";
import { roomInviteDraft, roomInviteFailures } from "./room-invite-draft";
import { contactChip } from "./shared-room";

describe("room invite draft", () => {
  it("keeps only unsuccessful recipients and preserves their display names", () => {
    const alex = contactChip({ id: "alex-id", name: "Alex", tag: "2345", handle: null });
    const sam = contactChip({ id: "sam-id", name: "Sam", tag: "6789", handle: null });
    const draft = roomInviteDraft([alex, sam], "missing@example.com");

    expect(
      roomInviteFailures(draft, [
        { value: "sam-id", reason: "failed" },
        { value: "missing@example.com", reason: "not-found" },
      ]),
    ).toEqual([
      { chip: sam, label: "Sam", reason: "failed" },
      { chip: draft[2], label: "missing@example.com", reason: "not-found" },
    ]);
  });

  it("does not submit a typed address twice", () => {
    const draft = roomInviteDraft([], "alex@example.com");
    expect(roomInviteDraft(draft, "  ALEX@example.com  ")).toEqual(draft);
  });
});
