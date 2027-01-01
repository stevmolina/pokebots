import {
  CHANNEL_CHATS_CAPABILITY,
  CHANNEL_TASK_CANCEL_CAPABILITY,
  type ClientAgentSummary,
} from "@pokebots/contracts/ipc";
import { CHANNEL_BRIDGE_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { CHANNEL_BROWSER_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-browser-v1";
import { CHANNEL_ISOLATION_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-isolation-v1";
import { CHANNEL_PICTURE_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-picture-v1";
import { CHAT_HISTORY_CAPABILITY } from "@pokebots/contracts/team-protocol/chat-history-v1";
import { MESSAGE_DELETE_CAPABILITY } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { ROOM_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/room-threads-v1";
import { SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-room-bot-permissions-v1";
import { SHARED_ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { createContext, type ParentProps, untrack, useContext } from "solid-js";
import { noteAgentRequest } from "../../agent-requests";
import { toAgentProfile } from "../../app-message-projection";
import { useAuth } from "../account/account-context";
import { useAgents } from "../agents/agents-context";
import { useDirectMessages } from "../conversation/direct-messages-context";
import { useAllMachines } from "../servers/all-machines-context";
import { readRemoteWorkspaceFrame, saveRemoteFrameChannels } from "../servers/remote-workspace-frame";
import { remoteMcpSignIn, serverCanAdminister, serverRoleCanAdminister } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { ownsSharedRooms, roomMachines } from "../shared-rooms/all-machines-rooms";
import { useWindowPage } from "../window/window-page-context";
import { readChannelSelection, writeChannelSelection } from "./channel-selection";
import { type ChannelsController, createChannelsController } from "./channels-controller";
import { type ChannelsPort, channelsPort } from "./channels-port";

const ChannelsContext = createContext<ChannelsController>(undefined, { name: "Channels" });

/** A bot of another machine, with the face that the picker shows. */
function roomBot(agent: ClientAgentSummary) {
  return { id: agent.id, name: agent.name, profile: toAgentProfile(agent) };
}

export function useChannels(): ChannelsController {
  try {
    return useContext(ChannelsContext);
  } catch (cause) {
    throw new Error("Channels is unavailable outside its provider.", { cause });
  }
}

/** Mounts a channels controller that a client built with its own environment. */
export function ChannelsControllerProvider(props: ParentProps<{ controller: ChannelsController }>) {
  return <ChannelsContext value={props.controller}>{props.children}</ChannelsContext>;
}

/** The desktop channels domain: preload is the runtime, and the app's contexts are the environment. */
export function ChannelsProvider(props: ParentProps) {
  const { activeServer, activeServerId, activeServerSupportsCapability, retryServerConnection, servers } = useServers();
  const { agentList, setAgentSetupOpen } = useAgents();
  const { clearDirectSelection, setDirectTyping } = useDirectMessages();
  const windowPage = useWindowPage();
  const allMachines = useAllMachines();
  const { setSkillsMarketplaceOpen } = useSettings();
  const { centralAuth } = useAuth();
  const selectionServerId = untrack(activeServerId);
  const accountKey = () => {
    const auth = centralAuth();
    return auth.status === "signed_in" ? auth.user.id : auth.status;
  };
  /** A message in a channel asks its members, so a workflow that one of them makes opens here (#11072). */
  const port = (): ChannelsPort => {
    const base = channelsPort();
    return {
      ...base,
      agent: {
        ...base.agent,
        channelCommand: (command) => {
          const page = controller.state.page;
          if (command.type === "send" && page?.channel.id === command.channelId) {
            for (const member of page.channel.members) noteAgentRequest(selectionServerId, member.agentId);
          }
          return base.agent.channelCommand(command);
        },
      },
    };
  };
  const controller = createChannelsController({
    port,
    agents: agentList,
    scopeKey: accountKey,
    readSelection: (account) =>
      account === "loading" || account === "error"
        ? null
        : (readChannelSelection()[account]?.[selectionServerId] ?? null),
    writeSelection: (channelId) => {
      const status = centralAuth().status;
      if (status === "signed_in" || status === "signed_out") {
        writeChannelSelection(accountKey(), selectionServerId, channelId);
      }
    },
    supported: () => activeServerSupportsCapability(CHANNEL_CHATS_CAPABILITY),
    deletionSupported: () => activeServer()?.kind !== "remote" || serverRoleCanAdminister(activeServer()),
    taskCancelSupported: () => activeServerSupportsCapability(CHANNEL_TASK_CANCEL_CAPABILITY),
    isolationSupported: () => activeServerSupportsCapability(CHANNEL_ISOLATION_CAPABILITY),
    browserSupported: () => activeServerSupportsCapability(CHANNEL_BROWSER_CAPABILITY),
    roomThreadsSupported: () => activeServerSupportsCapability(ROOM_THREADS_CAPABILITY),
    sharedRoomBotPermissionsSupported: () => activeServerSupportsCapability(SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY),
    messageDeletionSupported: () => activeServerSupportsCapability(MESSAGE_DELETE_CAPABILITY),
    deletesAnyMessage: () => activeServer()?.kind === "local" || serverRoleCanAdminister(activeServer()),
    // A joined server keeps the picture with `channel-picture-v1`. Until the server is known, the editor stays hidden.
    pictureSupported: () =>
      activeServer()?.kind === "local" || activeServerSupportsCapability(CHANNEL_PICTURE_CAPABILITY),
    // Until the server is known, the rows stay hidden.
    contextActionsSupported: () =>
      activeServer() !== undefined && activeServerSupportsCapability(CHAT_HISTORY_CAPABILITY),
    bridge: {
      supported: () => activeServerSupportsCapability(CHANNEL_BRIDGE_CAPABILITY),
      canManage: () => serverRoleCanAdminister(activeServer()),
      execute: (request, serverId) => window.pokebots.channelBridge.execute(request, serverId ?? activeServerId()),
      server: () => {
        const server = activeServer();
        return server ? { ...server, thisComputer: server.kind === "local" } : null;
      },
      joinTargets: () =>
        servers()
          .filter((server) => serverCanAdminister(server, CHANNEL_BRIDGE_CAPABILITY))
          .map((server) => ({ ...server, local: server.kind === "local" })),
      // Marketplace opens for the active server. A joined server must relay Rooms sign-in.
      connectAction: (serverId) =>
        serverId === activeServerId() && (activeServer()?.kind === "local" || remoteMcpSignIn(activeServer()))
          ? () => setSkillsMarketplaceOpen(true)
          : undefined,
      agentsOf: async (serverId) =>
        (await window.pokebots.agent.listAgents(serverId)).map((agent) => ({ id: agent.id, name: agent.name })),
      joined: (serverId, channelId) => {
        if (serverId === activeServerId()) void controller.refresh().then(() => controller.open(channelId));
      },
    },
    sharedRooms: {
      supported: () => {
        const server = activeServer();
        if (!server || !activeServerSupportsCapability(SHARED_ROOMS_CAPABILITY)) return false;
        return server.kind === "local" || server.role === "owner";
      },
      execute: (request, serverId) => window.pokebots.sharedRooms.execute(request, serverId ?? activeServerId()),
      activeServerId,
      targets: () =>
        servers()
          .filter(ownsSharedRooms)
          .map((server) => ({ id: server.id, name: server.name })),
      changed: (request) => {
        if (!allMachines.active()) return;
        if (request.kind === "accept" || request.kind === "decline") allMachines.rooms.answer(request.invitationId);
        allMachines.rooms.refresh();
      },
      openElsewhere: (serverId, channelId, failed) => {
        if (!allMachines.active()) return false;
        allMachines.setPendingRoom({ serverId, channelId, failed });
        return true;
      },
      agentsOf: async (serverId) => (await window.pokebots.agent.listAgents(serverId)).map(roomBot),
      machines: () => roomMachines(servers()),
      savedAgentsOf: (serverId) => {
        const auth = centralAuth();
        if (auth.status !== "signed_in") return [];
        return (readRemoteWorkspaceFrame(auth.user.id, serverId)?.agents ?? []).map(roomBot);
      },
      connect: (serverId) => void retryServerConnection(serverId),
    },
    beforeOpen: () => {
      setAgentSetupOpen(false);
      // The channel covers the workspace, and a direct conversation left selected under it is read
      // automatically as its messages arrive. Selecting an agent closes the channel in the shared
      // navigation; this is the same exchange the other way round.
      setDirectTyping(false);
      clearDirectSelection();
      windowPage.showAgents();
    },
    // A rail page, such as Usage or Settings, covers the workspace content, so a message that
    // arrives behind it was never seen, however focused the window is. The channel stays
    // selected under the report, which is the state this read has to refuse.
    canMarkRead: () => document.hasFocus() && !windowPage.conversationCovered(),
    // The rows of a joined server's channels go to its frame for the next start.
    onList: (channels) => {
      const server = activeServer();
      const auth = centralAuth();
      if (server?.kind === "remote" && auth.status === "signed_in")
        saveRemoteFrameChannels(auth.user.id, server.id, channels);
    },
  });
  return <ChannelsControllerProvider controller={controller}>{props.children}</ChannelsControllerProvider>;
}
