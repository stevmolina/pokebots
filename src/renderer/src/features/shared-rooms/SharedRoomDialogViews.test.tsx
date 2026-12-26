// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { CreateRoomDialogView } from "./SharedRoomDialogViews";

describe("shared room creation", () => {
  it("keeps the create and join bot drafts separate", async () => {
    const onJoinLink = vi.fn(async () => {});
    render(() => (
      <CreateRoomDialogView
        bots={[
          { id: "motion", name: "Motion" },
          { id: "designer", name: "Designer" },
        ]}
        server={{ servers: [{ id: "server", name: "Server" }], serverId: "server", onChange: () => {} }}
        initialAgentIds={["motion"]}
        contacts={[]}
        handles={false}
        onQuery={() => {}}
        onCreate={async () => {}}
        onJoinLink={onJoinLink}
        onClose={() => {}}
      />
    ));

    expect((await screen.findAllByRole<HTMLInputElement>("checkbox")).map((bot) => bot.checked)).toEqual([true, false]);
    fireEvent.click(screen.getByRole("button", { name: "Join with a link" }));
    expect((await screen.findAllByRole<HTMLInputElement>("checkbox")).map((bot) => bot.checked)).toEqual([
      false,
      false,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("button", { name: "Join with a link" });
    expect(screen.getAllByRole<HTMLInputElement>("checkbox").map((bot) => bot.checked)).toEqual([true, false]);

    fireEvent.click(screen.getByRole("button", { name: "Join with a link" }));
    fireEvent.input(await screen.findByRole("textbox", { name: "Invite link" }), {
      target: { value: "https://example.com/invite" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Join without bots" }));
    await waitFor(() => expect(onJoinLink).toHaveBeenCalledWith("https://example.com/invite", []));
  });
});
