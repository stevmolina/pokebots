import type { ServerSummary } from "@pokebots/contracts/ipc";
import { AGENT_COMPUTER_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-computer-v1";
import { COMPUTER_MANAGEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/computer-management-v1";
import { INTEGRATION_STATUS_CAPABILITY } from "@pokebots/contracts/team-protocol/integration-status-v1";
import { appPort } from "../../app-port";
import { skillsPort } from "../../skills-port";
import type { ServerCloudComputersOptions } from "./ServerCloudComputersPanel";
import { serverCanAdminister, serverSupportsCapability } from "./server-capabilities";

export function desktopCloudComputers(server: ServerSummary | undefined): ServerCloudComputersOptions | undefined {
  if (!serverCanAdminister(server, AGENT_COMPUTER_CAPABILITY)) return undefined;
  return {
    management: serverCanAdminister(server, COMPUTER_MANAGEMENT_CAPABILITY),
    api: appPort().agentComputer,
    openUrl: (url) => void appPort().openUrl(url),
    integrationStatus:
      server.kind === "local" || serverSupportsCapability(server, INTEGRATION_STATUS_CAPABILITY)
        ? (serverId) => skillsPort().hostAdmin.getIntegrationStatus(serverId)
        : undefined,
    remote: server.kind === "remote",
  };
}
