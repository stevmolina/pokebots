import { decodeSharedRoomsRequest } from "@pokebots/contracts/shared-rooms-decoding";
import { SHARED_ROOMS_CAPABILITY, SHARED_ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { decodeSharedRoomsResultFromHost } from "../remote-shared-rooms-decoding";
import type { TeamApiSharedRooms } from "../team-api/dependencies";
import type { AgentComputerIpcDependencies } from "./agent-computer-handlers";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";

export interface SharedRoomsIpcDependencies {
  /** Null until the agent service starts; the channels need it. */
  getSharedRooms: () => TeamApiSharedRooms | null;
  /** The person of this computer, as channel commands name them. */
  actor: () => { id: string; name: string };
  remoteServers: AgentComputerIpcDependencies["remoteServers"];
}

/**
 * Shared rooms. The user of this computer owns it. A joined server has `shared-rooms-v1` only for its
 * owner, and an older one does not have it.
 */
export function sharedRoomsIpcHandlers({
  getSharedRooms,
  actor,
  remoteServers,
}: SharedRoomsIpcDependencies): Pick<IpcGroupHandlers, "sharedRooms"> {
  return {
    sharedRooms: {
      execute: scopedHandler(decodeSharedRoomsRequest, {
        local: (input) => {
          const rooms = getSharedRooms();
          if (!rooms) throw new Error(sourceText("error.team.sharedRoomsUnavailable"));
          return runCauseEffect(rooms.execute(input, actor()));
        },
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, SHARED_ROOMS_CAPABILITY))
            throw new Error(sourceText("error.team.sharedRoomsUnavailable"));
          return runCauseEffect(
            remoteServers.request(serverId, SHARED_ROOMS_ROUTE, decodeSharedRoomsResultFromHost, {
              method: "POST",
              body: input,
              // Inviting several people waits for the Rooms service once for each.
              timeoutMs: 120_000,
            }),
          );
        },
      }),
    },
  };
}
