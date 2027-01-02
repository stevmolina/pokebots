// @vitest-environment jsdom

import { fireEvent, render, screen } from "@solidjs/testing-library";
import { onSettled } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { ChannelsControllerProvider } from "../channels/channels-context";
import { createChannelsController } from "../channels/channels-controller";
import { SharedRoomDialogs } from "./SharedRoomDialogs";

/** The new room dialog, started on a server that is not the open one. */
function Dialog(props: { agentsOf: () => Promise<{ id: string; name: string }[]> }) {
  const no = () => false;
  const controller = createChannelsController({
    port: () => {
      throw new Error("This dialog reads no channel.");
    },
    agents: () => [],
    scopeKey: () => "user",
    readSelection: () => null,
    writeSelection: () => {},
    supported: no,
    deletionSupported: no,
    messageDeletionSupported: no,
    deletesAnyMessage: no,
    taskCancelSupported: no,
    isolationSupported: no,
    browserSupported: no,
    pictureSupported: no,
    contextActionsSupported: no,
    roomThreadsSupported: no,
    sharedRoomBotPermissionsSupported: no,
    sharedRooms: {
      supported: () => true,
      activeServerId: () => "mac",
      agentsOf: props.agentsOf,
      execute: async () => ({ connected: true }),
    },
    beforeOpen: () => {},
    canMarkRead: no,
  });
  onSettled(() => controller.sharedRooms.show({ kind: "create", agentIds: [], serverId: "pc" }));
  return (
    <ChannelsControllerProvider controller={controller}>
      <SharedRoomDialogs />
    </ChannelsControllerProvider>
  );
}

describe("the bots of another server", () => {
  it("says that they did not load, and reads them again on Retry", async () => {
    const agentsOf = vi
      .fn<() => Promise<{ id: string; name: string }[]>>()
      .mockRejectedValueOnce(new Error("no answer"))
      .mockResolvedValueOnce([{ id: "pc-coder", name: "Coder" }]);
    render(() => <Dialog agentsOf={agentsOf} />);

    await screen.findByText("Your bots did not load.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("checkbox");
    expect(screen.queryByText("Your bots did not load.")).toBeNull();
  });
});
