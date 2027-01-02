// What the browser client reads for Settings > Machines: the opened server through this tab's
// connection, another one through its status connection.

import {
  CONNECTOR_MESSAGING_PLATFORMS,
  isAgentStatus,
  isClientAgentSummary,
  type ServerSummary,
} from "@pokebots/contracts/ipc";
import { guardedListDecoder } from "@pokebots/contracts/ipc-decoding";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  decodeIntegrationStatusResponse,
  INTEGRATION_STATUS_CAPABILITY,
  INTEGRATION_STATUS_ROUTES,
} from "@pokebots/contracts/team-protocol/integration-status-v1";
import { WHATSAPP_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-connector-v1";
import { runTeamEffect } from "@pokebots/team-client";
import {
  githubConnectorRequest,
  messagingConnectorOverview,
  type TeamAdminRequestError,
  whatsappConnectorOverview,
} from "@pokebots/team-client/team-admin-requests";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { Effect } from "effect";
import type { MachineSetupCalls, MachineToolRead } from "../servers/machine-setup-store";
import { computerToolState, githubToolState, messagingToolState } from "../servers/machine-tools";
import { serverRoleCanAdminister } from "../servers/server-capabilities";

export interface WebMachineReach {
  /** Throws while the browser has no connection to the server. */
  request: (serverId: string) => TeamApiRequest;
  /** The capabilities that this server advertised. Empty until it answered. */
  capabilities: (serverId: string) => readonly string[];
}

const decodeStatus = (value: unknown) => {
  if (!isAgentStatus(value)) throw new Error("The server returned an invalid status.");
  return value;
};

export function webMachineSetupCalls(reach: WebMachineReach): MachineSetupCalls {
  return {
    status: async (server) => reach.request(server.id)("GET", TEAM_API_ROUTES.agents.status, decodeStatus),
    usedProviders: async (server) => {
      const agents = await reach.request(server.id)(
        "GET",
        TEAM_API_ROUTES.agents.all,
        guardedListDecoder(isClientAgentSummary, "teammates"),
      );
      return agents.map((agent) => agent.provider);
    },
    tools: (server) => webToolReads(reach, server),
  };
}

/** A member of a server, and an old host, give no read of its connections. */
function webToolReads(reach: WebMachineReach, server: ServerSummary): MachineToolRead[] {
  const capabilities = reach.capabilities(server.id);
  const reads: MachineToolRead[] = [];
  const run = <T>(effect: (request: TeamApiRequest) => Effect.Effect<T, TeamAdminRequestError>) =>
    runTeamEffect(Effect.suspend(() => effect(reach.request(server.id))).pipe(Effect.mapError((error) => error.cause)));
  const admin = serverRoleCanAdminister(server);
  if (admin && capabilities.includes("connectors-v1")) {
    reads.push({
      tool: "github",
      read: async () =>
        githubToolState((await run((request) => githubConnectorRequest(request, "githubStatus"))).state),
    });
    for (const platform of CONNECTOR_MESSAGING_PLATFORMS)
      reads.push({
        tool: platform,
        read: async () =>
          messagingToolState((await run((request) => messagingConnectorOverview(request, { platform }))).connections),
      });
  }
  if (admin && capabilities.includes(WHATSAPP_CONNECTOR_CAPABILITY))
    reads.push({
      tool: "whatsapp",
      read: async () => messagingToolState((await run(whatsappConnectorOverview)).connections),
    });
  if (capabilities.includes(INTEGRATION_STATUS_CAPABILITY))
    reads.push({
      tool: "cloudComputers",
      read: async () =>
        computerToolState(
          await reach.request(server.id)("POST", INTEGRATION_STATUS_ROUTES.status, decodeIntegrationStatusResponse, {}),
        ),
    });
  return reads;
}
