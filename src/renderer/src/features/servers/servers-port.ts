import type { PokebotsDesktopApi, ServerSummary } from "@pokebots/contracts/ipc";

/**
 * What the servers domain reaches in main: the server list and selection, the account changes, the local host, the
 * settings of one server, the name, logo and update of a joined server's host, the servers that
 * run on this computer, and the remote desktop setup of a server.
 */
export interface ServersPort {
  agent: Pick<
    PokebotsDesktopApi["agent"],
    | "getStatus"
    | "getRuntimeSnapshot"
    | "getSidebarLayout"
    | "mutateSidebarLayout"
    | "listAgents"
    | "listConversationReads"
    | "markConversationRead"
    | "readConversationPage"
    | "listHiddenAgents"
    | "listAgentNotificationLevels"
    | "listMcpServers"
    | "listModels"
    | "onScopedEvent"
    | "removeMcpServer"
    | "saveMcpServer"
    | "setMcpServerEnabled"
    | "testMcpServer"
    | "listChannels"
    | "readChannel"
    | "channelCommand"
    | "signInMcpServer"
    | "mcpSignInPage"
    | "mcpSignInRelay"
    | "openMcpSignInRelay"
    | "completeMcpSignInRelay"
    | "cancelMcpSignIn"
    | "signOutMcpServer"
    | "listMcpSignIns"
    | "mcpSignInApp"
    | "saveMcpSignInApp"
    | "removeMcpSignInApp"
  >;
  sharedRooms: PokebotsDesktopApi["sharedRooms"];
  events: PokebotsDesktopApi["events"];
  auth: Pick<PokebotsDesktopApi["auth"], "onEvent">;
  browser: Pick<PokebotsDesktopApi["browser"], "setVisible">;
  hostAdmin: Pick<
    PokebotsDesktopApi["hostAdmin"],
    | "cancelUpdate"
    | "checkForUpdate"
    | "getBrainContext"
    | "getRoomsListening"
    | "getRunners"
    | "getHomeAgentRules"
    | "getUpdateProgress"
    | "getUpdateStatus"
    | "restartHost"
    | "rotateHostKey"
    | "setBrainContext"
    | "setRoomsListening"
    | "setHomeAgentRules"
    | "startUpdate"
    | "updateIdentity"
    | "updateRunner"
  >;
  hostedServers: Pick<PokebotsDesktopApi["hostedServers"], "list" | "restart" | "wake">;
  localServers: PokebotsDesktopApi["localServers"];
  host: Pick<
    PokebotsDesktopApi["host"],
    | "configure"
    | "getRemoteControlPolicy"
    | "getStatus"
    | "onEvent"
    | "recheckScreenRecording"
    | "rotateIdentityKey"
    | "setRemoteControlPolicy"
    | "start"
    | "stop"
    | "stopRemoteControl"
    | "updateIdentity"
  >;
  notifications: Pick<PokebotsDesktopApi["notifications"], "onOpened" | "onWorkflowOpened">;
  remoteDesktop: Pick<
    PokebotsDesktopApi["remoteDesktop"],
    "checkSetup" | "connect" | "disconnect" | "list" | "openSetup" | "test"
  >;
  servers: Pick<
    PokebotsDesktopApi["servers"],
    | "getPresenceFor"
    | "join"
    | "list"
    | "onEvent"
    | "onPresence"
    | "refreshIdentity"
    | "remove"
    | "reorder"
    | "retryConnection"
    | "select"
    | "setMuted"
    | "setNotificationLevel"
  >;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function serversPort(): ServersPort {
  return window.pokebots;
}

/**
 * The member and invite calls for one server. This computer answers them for the local server
 * through `host`; a remote server answers them through `servers`, addressed by its id.
 */
export type ServerAdminPort = Pick<
  PokebotsDesktopApi["host"],
  "getPresence" | "listMembers" | "listInvites" | "createInvite" | "updateMember" | "removeMember" | "revokeInvite"
>;

export function serverAdminPort(server: Pick<ServerSummary, "id" | "kind">): ServerAdminPort {
  if (server.kind === "local") return window.pokebots.host;
  const serverId = server.id;
  return {
    getPresence: () => window.pokebots.servers.getPresenceFor(serverId),
    listMembers: () => window.pokebots.servers.listMembers(serverId),
    listInvites: () => window.pokebots.servers.listInvites(serverId),
    createInvite: (input) => window.pokebots.servers.createInvite(input, serverId),
    updateMember: (input) => window.pokebots.servers.updateMember(input, serverId),
    removeMember: (memberId) => window.pokebots.servers.removeMember(memberId, serverId),
    revokeInvite: (inviteId) => window.pokebots.servers.revokeInvite(inviteId, serverId),
  };
}
