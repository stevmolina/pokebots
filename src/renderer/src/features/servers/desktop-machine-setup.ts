import { CONNECTOR_MESSAGING_PLATFORMS, type ServerSummary } from "@pokebots/contracts/ipc";
import { INTEGRATION_STATUS_CAPABILITY } from "@pokebots/contracts/team-protocol/integration-status-v1";
import { WHATSAPP_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-connector-v1";
import { skillsPort } from "../../skills-port";
import { githubConnectorPort, hostGitHubConnectorPort } from "../connectors/github-connector-port";
import { hostMessagingApi } from "../connectors/host-messaging-port";
import { localMessagingApi } from "../connectors/messaging-connector";
import { hostWhatsAppPort, whatsappPort } from "../connectors/whatsapp-connector";
import type { MachineSetupCalls, MachineToolRead } from "./machine-setup-store";
import { computerToolState, githubToolState, messagingToolState } from "./machine-tools";
import { serverCanAdminister, serverSupportsCapability } from "./server-capabilities";
import { serversPort } from "./servers-port";

/** What the desktop app reads for Settings > Machines: this computer, and each joined server. */
export function desktopMachineSetupCalls(): MachineSetupCalls {
  return {
    status: (server) => serversPort().agent.getStatus(server.id),
    usedProviders: async (server) => (await serversPort().agent.listAgents(server.id)).map((agent) => agent.provider),
    tools: desktopToolReads,
  };
}

/** A member of a joined server, and an old host, give no read of its connections. */
function desktopToolReads(server: ServerSummary): MachineToolRead[] {
  const local = server.kind === "local";
  const reads: MachineToolRead[] = [];
  const serverId = () => server.id;
  if (serverCanAdminister(server, "connectors-v1")) {
    const github = local ? githubConnectorPort() : hostGitHubConnectorPort(serverId);
    reads.push({
      tool: "github",
      read: async () => githubToolState((await github.status()).state),
    });
    const messaging = local ? localMessagingApi() : hostMessagingApi(serverId);
    for (const platform of CONNECTOR_MESSAGING_PLATFORMS)
      reads.push({
        tool: platform,
        read: async () => messagingToolState((await messaging.overview(platform)).connections),
      });
  }
  if (serverCanAdminister(server, WHATSAPP_CONNECTOR_CAPABILITY)) {
    const whatsapp = local ? whatsappPort() : hostWhatsAppPort(serverId);
    reads.push({
      tool: "whatsapp",
      read: async () => messagingToolState((await whatsapp.getWhatsAppOverview()).connections),
    });
  }
  if (local || serverSupportsCapability(server, INTEGRATION_STATUS_CAPABILITY))
    reads.push({
      tool: "cloudComputers",
      read: async () => computerToolState(await skillsPort().hostAdmin.getIntegrationStatus(server.id)),
    });
  return reads;
}
