import { useSharedRoomServers, useSharedRoomState } from "../model/use-shared-rooms";
import { RoomIdentityRow } from "./room-identity-row";

/** My alias and ID in the account settings, for a person with a server that has shared rooms. */
export function AccountRoomIdentity() {
  const server = useSharedRoomServers()[0];
  const me = useSharedRoomState(server?.id).data?.me;
  return me ? <RoomIdentityRow me={me} header /> : null;
}
