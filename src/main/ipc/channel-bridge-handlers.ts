import { decodeChannelBridgeRequest } from "@pokebots/contracts/channel-bridge";
import { CHANNEL_BRIDGE_CAPABILITY, CHANNEL_BRIDGE_ROUTE } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ChannelBridgeService } from "../channel-bridge-service";
import { decodeChannelBridgeResultFromHost } from "../remote-channel-bridge-decoding";
import type { AgentComputerIpcDependencies } from "./agent-computer-handlers";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";

export interface ChannelBridgeIpcDependencies {
  /** Null until the agent service starts; the channels need it. */
  getBridge: () => ChannelBridgeService | null;
  /** The person of this computer, as channel commands name them. */
  actor: () => { id: string; name: string };
  remoteServers: AgentComputerIpcDependencies["remoteServers"];
}

/**
 * The link of a channel to a room on Rooms. On this computer the user owns the server. A joined
 * server answers `channel-bridge-v1` only for an owner or admin, and an older one does not have it.
 */
export function channelBridgeIpcHandlers({
  getBridge,
  actor,
  remoteServers,
}: ChannelBridgeIpcDependencies): Pick<IpcGroupHandlers, "channelBridge"> {
  return {
    channelBridge: {
      execute: scopedHandler(decodeChannelBridgeRequest, {
        local: (input) => {
          const bridge = getBridge();
          if (!bridge) throw new Error(sourceText("error.team.bridgeUnavailable"));
          return runCauseEffect(bridge.execute(input, actor()));
        },
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, CHANNEL_BRIDGE_CAPABILITY))
            throw new Error(sourceText("error.team.bridgeUnavailable"));
          return runCauseEffect(
            remoteServers.request(serverId, CHANNEL_BRIDGE_ROUTE, decodeChannelBridgeResultFromHost, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
    },
  };
}
