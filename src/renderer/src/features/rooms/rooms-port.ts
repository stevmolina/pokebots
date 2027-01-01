import type { RoomsPort } from "@pokebots/contracts/rooms";
import type { AccountMode } from "../integrations/IntegrationProfiles";
export const roomsPort =
  (serverId: string, account: AccountMode): RoomsPort =>
  (input) =>
    window.pokebots.rooms.execute({ ...input, account }, serverId);

/** Always read the current linked account, even while the workspace is on a joined host. */
export async function readOwnRoomsProfile() {
  return roomsPort("local", "linked")({ kind: "profile" });
}
