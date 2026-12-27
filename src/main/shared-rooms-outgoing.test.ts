import { homedir } from "node:os";
import { chatTagReferences, serializeChatTagReference } from "@pokebots/contracts/chat-tag-references";
import { roomRecipientAddress } from "@pokebots/contracts/shared-rooms";
import { describe, expect, it } from "vitest";
import { outgoingRoomRecipients, outgoingSharedText } from "./shared-rooms-sync";

describe("the text that leaves this computer for a shared room", () => {
  const roots = ["/srv/pokebots-data"];

  it("sends a chat tag as words", () => {
    expect(outgoingSharedText("Ask @[Writer](agent:agent-1) now", roots)).toBe("Ask @Writer now");
  });

  it("keeps the picked account and bot while removing private paths", () => {
    const target = roomRecipientAddress("ben", { id: "ben-designer", name: "Designer", open: true });
    const text = serializeChatTagReference("agent", "Designer (Ben)", target);
    const sent = outgoingRoomRecipients(`${text} see /srv/pokebots-data/plan.txt`, roots);
    expect(chatTagReferences(sent)).toMatchObject([{ id: target, name: "(Designer (Ben))" }]);
    expect(sent).toContain("see plan.txt");
    expect(sent).not.toContain("/srv");
  });

  it("does not send a path of this computer", () => {
    const sent = outgoingSharedText(
      `See /srv/pokebots-data/agents/one/plan.txt and ${homedir()}/secrets/notes.md`,
      roots,
    );
    expect(sent).toBe("See plan.txt and notes.md");
  });

  it("does not send a link to a local file", () => {
    const sent = outgoingSharedText(
      "[the plan](/srv/pokebots-data/plan.txt) ![shot](./out/shot.png) file:///tmp/private.txt https://example.com/a",
      roots,
    );
    expect(sent).toBe("the plan shot  https://example.com/a");
  });
});
