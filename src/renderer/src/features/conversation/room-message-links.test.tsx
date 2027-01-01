import { translateFor } from "@pokebots/i18n";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { onCleanup } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { channelStoryMemberMessage } from "../../../stories/channel-story-support";
import { StoryConversation } from "../../../stories/conversation-story-support";
import { createMockPokebots } from "../../../stories/mock-pokebots";
// A click opens the browser panel, which loads this chunk. Loaded here first, it cannot still be
// loading when a fast test ends and its environment closes.
import "./BrowserFullViewAdapter";
import type { ConversationChannelSource } from "./conversation-types";

const url = "https://gloss.stevmolina.com/";
const owner = { agentId: "room-agent", threadId: "room-thread" };

async function clickRoomLink(browserOwner: typeof owner | null, failTab = false) {
  const mock = createMockPokebots();
  const openUrl = vi.fn(async () => undefined);
  const openMessageLink = vi.fn(async () => null);
  const openTab = vi.fn(async () => {
    if (failTab) throw new Error("Tab could not open");
    return {
      id: "room-tab",
      url,
      title: "Gloss",
      loading: false,
      ownerAgentId: owner.agentId,
      ownerThreadId: owner.threadId,
    };
  });
  const channel: ConversationChannelSource = {
    id: "synthetic-room",
    name: () => "Synthetic room",
    readOnly: () => false,
    sharedRoom: () => true,
    author: () => ({ kind: "member", name: "Test member", avatarSeed: "test-member" }),
    ownMessage: () => true,
    workers: () => [],
    memberThreadIds: () => new Set(browserOwner ? [browserOwner.threadId] : []),
    browserOwner: () => browserOwner,
    workingTurns: () => [],
    interactionAgentName: () => undefined,
    awaitingReplies: () => [],
    HeaderTitle: () => <h1>Synthetic room</h1>,
    SettingsPane: () => null,
    AboveComposer: () => null,
    EmptyState: () => null,
  };
  render(() => {
    onCleanup(mock.dispose);
    return (
      <StoryConversation
        agent={undefined}
        server={undefined}
        channel={channel}
        browserEnabled
        openLinksInBrowser
        messages={[channelStoryMemberMessage("gloss-link", `[Gloss](${url})`, "13:00")]}
        runtime={{
          ...mock.api,
          openUrl,
          agent: { ...mock.api.agent, openMessageLink },
          browser: { ...mock.api.browser, open: openTab },
        }}
      />
    );
  });
  fireEvent.click(await screen.findByRole("link", { name: "Gloss" }));
  return { openTab, openUrl, openMessageLink };
}

describe("room message links", () => {
  it("opens the default browser once when the room has no browser owner", async () => {
    const { openTab, openUrl, openMessageLink } = await clickRoomLink(null);
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(url);
    expect(openTab).not.toHaveBeenCalled();
    expect(openMessageLink).not.toHaveBeenCalled();
    expect(screen.queryByText(translateFor("en")("browser.error.channelNoBrowserMember"))).toBeNull();
  });

  it("uses the built-in browser when the room has an eligible owner", async () => {
    const { openTab, openUrl } = await clickRoomLink(owner);
    expect(openTab).toHaveBeenCalledExactlyOnceWith({
      url,
      ownerAgentId: owner.agentId,
      ownerThreadId: owner.threadId,
      focus: true,
    });
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("does not open the default browser after a built-in tab fails", async () => {
    const { openTab, openUrl } = await clickRoomLink(owner, true);
    expect(openTab).toHaveBeenCalledTimes(1);
    expect(openUrl).not.toHaveBeenCalled();
  });
});
