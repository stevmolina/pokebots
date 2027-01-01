import { POKEBOTS_INTEGRATIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/pokebots-integrations-v1";
import { RoomsPanel } from "@pokebots/ui/features/rooms/RoomsPanel";
import { Show } from "solid-js";
import { useChannels } from "../channels/channels-context";
import { IntegrationProfiles } from "../integrations/IntegrationProfiles";
import { useLocalIntegrations } from "../integrations/local-integrations";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { roomsPageChats } from "../shared-rooms/sidebar-shared-rooms";
import { roomsPort } from "./rooms-port";

export function RoomsPage(props: { serverId: string }) {
  const settings = useSettings();
  const { servers, activeServerId } = useServers();
  const channels = useChannels();
  const localIntegrations = useLocalIntegrations();
  const server = () => servers().find((row) => row.id === props.serverId);
  const local = () => server()?.kind === "local";
  const builtIn = () =>
    local()
      ? localIntegrations()
      : server()?.kind === "remote" && serverSupportsCapability(server(), POKEBOTS_INTEGRATIONS_CAPABILITY);
  return (
    <Show when={props.serverId} keyed>
      {(serverId) => (
        <IntegrationProfiles builtIn={builtIn()} manual={local()} openUrl={(url) => void window.pokebots.openUrl(url)}>
          {(account, controls) => (
            <RoomsPanel
              request={roomsPort(serverId, account)}
              accountControls={builtIn() ? controls : undefined}
              onConnect={() => settings.setSkillsMarketplaceOpen(true)}
              chats={serverId === activeServerId() ? roomsPageChats(channels) : undefined}
            />
          )}
        </IntegrationProfiles>
      )}
    </Show>
  );
}
