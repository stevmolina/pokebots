import { type HostStatus, LOCAL_SERVER_ID, type ServerSummary } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { WebContents } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { HostService } from "../host-service";
import type { LocalServers } from "../local-servers/local-servers";
import type { RemoteDesktopManager } from "../remote-desktop-manager";
import type { RemoteServerManager } from "../remote-server-manager";
import { agentRequest, agentScope } from "./agent-inputs";
import { eventHandler, eventPayloadHandler, handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { routeToServer } from "./route-to-server";
import {
  parseCreateTeamInvite,
  parseDirectTyping,
  parseHostConfig,
  parseHostIdentity,
  parseJoinServer,
  parseLoginServer,
  parseMarkDirectRead,
  parseReadDirectConversationPage,
  parseRemoteControlPolicy,
  parseRemoteDesktopConnect,
  parseRemoteDesktopDisplay,
  parseRemoteDesktopSetupAction,
  parseRemoteDesktopTest,
  parseReorderServers,
  parseSendDirectMessage,
  parseSetServerMuted,
  parseSetServerNotificationLevel,
  parseSetTeamTyping,
  parseUpdateTeamMember,
} from "./server-inputs";
import { stringPayload } from "./validation";

interface TeamIpcDependencies {
  host: HostService;
  /** Null in a local server, in server mode and on a hosted server. */
  localServers: LocalServers | null;
  remoteDesktop: RemoteDesktopManager;
  remoteServers: RemoteServerManager;
  activeServerFor?: (sender: WebContents) => string;
  selectServerFor?: (sender: WebContents, serverId: string) => Promise<ServerSummary[]>;
  serversFor?: (sender: WebContents, servers: ServerSummary[]) => ServerSummary[];
  isAdditionalWindow?: (sender: WebContents) => boolean;
  takePendingInvite: () => string | null;
}

export function teamIpcHandlers({
  host,
  localServers,
  remoteDesktop,
  remoteServers,
  activeServerFor = () => remoteServers.activeServerId,
  selectServerFor = (_sender, id) => runCauseEffect(remoteServers.select(id)),
  serversFor = (_sender, servers) => servers,
  isAdditionalWindow = () => false,
  takePendingInvite,
}: TeamIpcDependencies): Pick<IpcGroupHandlers, "servers" | "host" | "remoteDesktop"> {
  return {
    servers: {
      setMuted: eventPayloadHandler(parseSetServerMuted, (event, { serverId, muted, durationMs }) =>
        runCauseEffect(remoteServers.setMuted(serverId, muted, durationMs)).then((servers) =>
          withLocalHostSummary(serversFor(event.sender, servers), host.getStatus()),
        ),
      ),
      setNotificationLevel: eventPayloadHandler(parseSetServerNotificationLevel, (event, { serverId, level }) =>
        runCauseEffect(remoteServers.setNotificationLevel(serverId, level)).then((servers) =>
          withLocalHostSummary(serversFor(event.sender, servers), host.getStatus()),
        ),
      ),
      list: eventHandler((event) =>
        withLocalHostSummary(serversFor(event.sender, remoteServers.list()), host.getStatus()),
      ),
      select: eventPayloadHandler(stringPayload("serverId"), async (event, serverId) =>
        withLocalHostSummary(await selectServerFor(event.sender, serverId), host.getStatus()),
      ),
      reorder: eventPayloadHandler(parseReorderServers, (event, request) =>
        runCauseEffect(remoteServers.reorder(request.serverIds)).then((servers) =>
          withLocalHostSummary(serversFor(event.sender, servers), host.getStatus()),
        ),
      ),
      join: eventPayloadHandler(parseJoinServer, (event, request) =>
        runCauseEffect(remoteServers.join(request, !isAdditionalWindow(event.sender))),
      ),
      previewInvite: payloadHandler(parseJoinServer, (request) => runCauseEffect(remoteServers.previewInvite(request))),
      takePendingInvite: eventHandler((event) => (isAdditionalWindow(event.sender) ? null : takePendingInvite())),
      login: payloadHandler(parseLoginServer, (request) => runCauseEffect(remoteServers.login(request))),
      // A stopped server on this computer has no process to connect to, so Retry starts it. Only this
      // computer can start its own child processes: web and mobile clients only reconnect.
      retryConnection: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(
          (localServers?.startStopped(serverId) ?? Effect.succeed(null)).pipe(
            Effect.flatMap((started) => (started ? Effect.succeed(started) : remoteServers.retryConnection(serverId))),
          ),
        ),
      ),
      remove: payloadHandler(stringPayload("serverId"), (serverId) => runCauseEffect(remoteServers.remove(serverId))),
      getPresence: eventHandler((event) =>
        routeToServer(activeServerFor(event.sender), {
          local: () => host.getPresence(),
          remote: (serverId) => remoteServers.getPresence(serverId),
        }),
      ),
      getPresenceFor: payloadHandler(stringPayload("serverId"), (serverId) =>
        routeToServer(serverId, {
          local: () => host.getPresence(),
          remote: (target) => runCauseEffect(remoteServers.getPresenceFor(target)),
        }),
      ),
      refreshIdentity: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(remoteServers.refreshIdentity(serverId)),
      ),
      listMembers: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(remoteServers.listMembers(serverId)),
      ),
      updateMember: payloadHandler(agentRequest(parseUpdateTeamMember), ({ serverId, payload }) =>
        runCauseEffect(remoteServers.updateMember(serverId, payload)),
      ),
      removeMember: payloadHandler(agentRequest(stringPayload("memberId")), ({ serverId, payload }) =>
        runCauseEffect(remoteServers.removeMember(serverId, payload)),
      ),
      listInvites: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(remoteServers.listInvites(serverId)),
      ),
      revokeInvite: payloadHandler(agentRequest(stringPayload("inviteId")), ({ serverId, payload }) =>
        runCauseEffect(remoteServers.revokeInvite(serverId, payload)),
      ),
      createInvite: payloadHandler(agentRequest(parseCreateTeamInvite), ({ serverId, payload }) =>
        runCauseEffect(remoteServers.createInvite(serverId, payload)),
      ),
      setTyping: payloadHandler(agentRequest(parseSetTeamTyping), ({ serverId: target, payload: parsed }) =>
        routeToServer<void>(target, {
          local: () => host.setTyping(parsed),
          remote: (serverId) => runCauseEffect(remoteServers.setTyping(parsed, serverId)),
        }),
      ),
      listDirectThreads: payloadHandler(agentScope, ({ serverId: target }) =>
        routeToServer(target, {
          local: () => host.listDirectThreads(),
          remote: (serverId) => runCauseEffect(remoteServers.listDirectThreads(serverId)),
        }),
      ),
      readDirectConversation: payloadHandler(
        agentRequest(stringPayload("memberId")),
        ({ serverId: target, payload: memberId }) =>
          routeToServer(target, {
            local: () => host.readDirectConversation(memberId),
            remote: (serverId) => runCauseEffect(remoteServers.readDirectConversation(memberId, serverId)),
          }),
      ),
      readDirectConversationPage: payloadHandler(
        agentRequest(parseReadDirectConversationPage),
        ({ serverId: target, payload: parsed }) =>
          routeToServer(target, {
            local: () => host.readDirectConversationPage(parsed.memberId, parsed.anchor, parsed.limit),
            remote: (serverId) =>
              runCauseEffect(
                remoteServers.readDirectConversationPage(parsed.memberId, parsed.anchor, parsed.limit, serverId),
              ),
          }),
      ),
      sendDirectMessage: payloadHandler(agentRequest(parseSendDirectMessage), ({ serverId: target, payload: parsed }) =>
        routeToServer(target, {
          local: () => host.sendDirectMessage(parsed),
          remote: (serverId) => runCauseEffect(remoteServers.sendDirectMessage(parsed, serverId)),
        }),
      ),
      markDirectRead: payloadHandler(agentRequest(parseMarkDirectRead), ({ serverId: target, payload: parsed }) =>
        routeToServer(target, {
          local: () => host.markDirectRead(parsed),
          remote: (serverId) => runCauseEffect(remoteServers.markDirectRead(parsed, serverId)),
        }),
      ),
      setDirectTyping: payloadHandler(agentRequest(parseDirectTyping), ({ serverId: target, payload: parsed }) =>
        routeToServer<void>(target, {
          local: () => host.setDirectTyping(parsed),
          remote: (serverId) => runCauseEffect(remoteServers.setDirectTyping(parsed, serverId)),
        }),
      ),
    },
    host: {
      getStatus: handler(() => host.getStatus()),
      configure: payloadHandler(parseHostConfig, (config) => runCauseEffect(host.configure(config))),
      updateIdentity: payloadHandler(parseHostIdentity, (identity) => runCauseEffect(host.updateIdentity(identity))),
      rotateIdentityKey: handler(() => runCauseEffect(host.rotateIdentityKey())),
      getPresence: handler(() => host.getPresence()),
      start: handler(() => runCauseEffect(host.start())),
      stop: handler(() => runCauseEffect(host.stop())),
      recheckScreenRecording: handler(() => runCauseEffect(host.recheckScreenRecording())),
      listMembers: handler(() => runCauseEffect(host.listMembers())),
      updateMember: payloadHandler(parseUpdateTeamMember, (update) => runCauseEffect(host.updateMember(update))),
      removeMember: payloadHandler(stringPayload("memberId"), (memberId) =>
        runCauseEffect(host.removeMember(memberId)),
      ),
      listSessions: handler(() => host.listSessions()),
      revokeSession: payloadHandler(stringPayload("sessionId"), (sessionId) =>
        runCauseEffect(host.revokeSession(sessionId)),
      ),
      getRemoteControlPolicy: handler(() => host.getRemoteControlPolicy()),
      setRemoteControlPolicy: payloadHandler(parseRemoteControlPolicy, (policy) =>
        runCauseEffect(host.setRemoteControlPolicy(policy)),
      ),
      stopRemoteControl: handler(() => runCauseEffect(host.stopRemoteControl())),
      listInvites: handler(() => runCauseEffect(host.listInvites())),
      revokeInvite: payloadHandler(stringPayload("inviteId"), (inviteId) =>
        runCauseEffect(host.revokeInvite(inviteId)),
      ),
      createInvite: payloadHandler(parseCreateTeamInvite, (invite) => runCauseEffect(host.createInvite(invite))),
    },
    remoteDesktop: {
      checkSetup: payloadHandler(stringPayload("serverId"), (serverId) =>
        routeToServer(serverId, {
          local: () => runCauseEffect(host.checkRemoteDesktopSetup()),
          remote: (target) => runCauseEffect(remoteServers.checkRemoteDesktopSetup(target)),
        }),
      ),
      openSetup: payloadHandler(parseRemoteDesktopSetupAction, (action) =>
        runCauseEffect(host.openRemoteDesktopSetup(action)),
      ),
      test: payloadHandler(parseRemoteDesktopTest, (input) =>
        routeToServer(input.serverId, {
          local: () => runCauseEffect(host.testLocalRemoteDesktop(input.sessionId, input.action)),
          remote: () => runCauseEffect(remoteServers.testRemoteDesktop(input)),
        }),
      ),
      list: handler(() => remoteDesktop.list()),
      connect: payloadHandler(parseRemoteDesktopConnect, (request) => runCauseEffect(remoteDesktop.connect(request))),
      selectDisplay: payloadHandler(parseRemoteDesktopDisplay, (request) =>
        runCauseEffect(remoteDesktop.selectDisplay(request.serverId, request.displayId)),
      ),
      disconnect: payloadHandler(stringPayload("sessionId"), (sessionId) =>
        runCauseEffect(remoteDesktop.disconnect(sessionId)),
      ),
    },
  };
}

export function withLocalHostSummary(servers: ServerSummary[], status: HostStatus): ServerSummary[] {
  return servers.map((server) =>
    server.id === LOCAL_SERVER_ID
      ? {
          ...server,
          name: status.serverName ?? "Local",
          logoUrl: status.logoUrl,
          appearance: status.appearance,
          apiUrl: status.apiUrl,
          remoteDesktopAvailable: status.remoteDesktopReady,
          state: status.phase === "error" ? "error" : "online",
          role: status.configured ? "owner" : null,
        }
      : server,
  );
}
