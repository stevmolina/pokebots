import type { CentralAuthUser } from "@pokebots/contracts/ipc";
import { AGENT_TASKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { CRM_CAPABILITY } from "@pokebots/contracts/team-protocol/crm-v1";
import {
  isQuietServerPhase,
  ServerConnectionNotice,
  ServerPanelLoadNotice,
  serverWorkspacePhase,
} from "@pokebots/ui/features/servers/ServerConnectionNotice";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import { useAccountUsagePolling } from "./features/account/account-usage-polling";
import { AgentDockHost, useAgentDockPlacement } from "./features/agent-dock/AgentDockHost";
import { useAgentThreads } from "./features/agent-threads/agent-threads-context";
import { useAgents } from "./features/agents/agents-context";
import { WorkspaceAgentSetup } from "./features/agents/WorkspaceAgentSetup";
import { useChannels } from "./features/channels/channels-context";
import { WorkspaceChannelConversation } from "./features/channels/WorkspaceChannelConversation";
import { ComputerActivityButton } from "./features/computer-use/ComputerActivity";
import { createComputerActivity } from "./features/computer-use/computer-activity";
import { ConnectorsProvider } from "./features/connectors/connectors-context";
import { useConversation } from "./features/conversation/conversation-context";
import { useDirectMessages } from "./features/conversation/direct-messages-context";
import { WorkspaceConversation } from "./features/conversation/WorkspaceConversation";
import { WorkspaceDirectConversation } from "./features/conversation/WorkspaceDirectConversation";
import { useCustomAgentUsagePolling } from "./features/custom-agents/custom-agent-usage-polling";
import { serverHasStorage } from "./features/files/storage-usage";
import { WorkspaceServerOnboarding } from "./features/onboarding/WorkspaceServerOnboarding";
import { QuickChatHost } from "./features/quick-chat/QuickChatHost";
import { useRemoteDesktop } from "./features/remote-desktop/remote-desktop-context";
import { WorkspaceRoutineFlows } from "./features/routine-flows/WorkspaceRoutineFlows";
import { createRoutineTimezonePrompt, desktopRoutineZoneTargets } from "./features/schedule/routine-timezone-prompt";
import { useAllMachines } from "./features/servers/all-machines-context";
import { createHostedUpsellOffline } from "./features/servers/hosted-server-upsell-controller";
import { useOpenMachineAgent } from "./features/servers/machine-agent-open";
import { machineState } from "./features/servers/machines-store";
import { createRemoteSyncMarks } from "./features/servers/remote-sync-marks";
import { serverCanAdminister } from "./features/servers/server-capabilities";
import { useServerScope } from "./features/servers/server-scope";
import { followsServerUpdate, ServerUpdateDialogHost } from "./features/servers/server-update-flow";
import { useServers } from "./features/servers/servers-context";
import { isToolbarReconnectPhase, toolbarReconnectServers } from "./features/servers/toolbar-reconnect";
import { WorkspaceServerRail } from "./features/servers/WorkspaceServerRail";
import { useSettings } from "./features/settings/settings-context";
import { WorkspaceSidebar } from "./features/sidebar/WorkspaceSidebar";
import { TasksPanel } from "./features/tasks/TasksPanel";
import { createHostRestartToasts, type HostRestartView, noteServerAgents } from "./features/updates/host-restart-toast";
import { useUsage } from "./features/usage/usage-context";
import { isAdditionalWindow } from "./features/window/chat-window";
import { WindowBackdrop } from "./features/window/WindowBackdrop";
import { WindowPageView } from "./features/window/WindowPageView";
import { useWindowPage, windowPageKind } from "./features/window/window-page-context";
import { useLayout } from "./layout";
import { usePlatform } from "./platform";
import { useTurns } from "./turns";
import { WorkspaceFrame } from "./WorkspaceFrame";
import { WorkspaceOverlays } from "./WorkspaceOverlays";

// After the first load of a start or a reload, a server switch loads the new server in the pane, so the
// sidebar and the server rail stay and the switch does not look like a restart.
let firstLoadDone = false;

/**
 * The desktop application frame, and nothing else: which pane occupies the
 * middle and whether the whole frame is hidden behind the remote-desktop
 * workspace. `WorkspaceFrame` draws the grid, which the web client shares.
 *
 * Each pane below reads the domains it needs through its own `use*()`, so this
 * component reads only what the frame itself decides with. That is the point of
 * the split - the shell used to call every context in the renderer because it
 * assembled every pane's props, and a change to any one pane went through here.
 * Two derived values stay because they choose *which* pane renders, and one of
 * them is passed on rather than derived twice.
 *
 * The order of the children is the paint order the stylesheet expects, and the
 * middle-pane `<Show>`s are mutually exclusive by construction: a blocked remote
 * server wins over everything, then the Tasks page, then a joined server's provider step,
 * then the Agent form, then a channel, then a person, then a Agent: its chat, or on the Routines view
 * its routine canvas. The chat sidebar stays beside every page. A row of the list closes the page, as
 * each row calls `showAgents`. The other pages of the sidebar - schedule, usage or settings - sit outside that
 * group and inert it.
 */
export function WorkspaceShell(props: {
  account: () => CentralAuthUser;
  /**
   * The startup splash covers the window and does not let heavy views mount yet. The first load then
   * puts its recovery controls in that splash, and the chat waits to mount.
   */
  behindSplash?: () => boolean;
  /** The first load does not cover the window any more, so the startup splash can go. */
  onStartupReady?: () => void;
  /** Recovery controls for the startup splash while it covers this workspace. */
  onStartupNotice?: (notice: JSX.Element) => void;
}) {
  const platform = usePlatform();
  /** A window that main opened for one chat shows that chat alone, with no sidebar. */
  const chatWindow = platform.chatWindow !== null;
  const computerActivity = createComputerActivity();
  const { sourceText, t } = useText();
  const scope = useServerScope();
  const settings = useSettings();
  const channels = useChannels();
  const channelOpen = () => channels.state.selectedId !== null;
  const windowPage = useWindowPage();
  const usage = useUsage();
  useAccountUsagePolling();
  useCustomAgentUsagePolling();
  const layout = useLayout();
  const {
    activeServer,
    activeServerSupportsCapability,
    retryServerConnection,
    servers,
    serversLoaded,
    serversLoadFailed,
    refreshServers,
  } = useServers();
  const { remoteDesktopWorkspaceVisible, hideRemoteDesktopWorkspace } = useRemoteDesktop();
  createEffect(
    () => windowPageKind(windowPage.page()) === "standalone",
    (standalone) => {
      if (standalone && untrack(remoteDesktopWorkspaceVisible)) hideRemoteDesktopWorkspace();
    },
  );
  const machines = useAllMachines();
  const threads = useAgentThreads();
  const { openAgent } = useOpenMachineAgent();
  const { approvals, respondToApprovalRequest } = useTurns();
  const agentDockPlacement = useAgentDockPlacement();
  /* The dock in the window keeps a column at the right edge, so it does not cover the panes. */
  const windowAgentDock = () => agentDockPlacement() === "window" && activeServer() !== undefined;
  const { agentSetupOpen, serverOnboardingOpen, activeAgent, agentList, agentListSettled } = useAgents();
  const otherApprovals = createMemo(() => {
    if (!machines.active()) return [];
    return servers().flatMap((server) => {
      if (server.id === activeServer()?.id || server.role !== "owner" || server.state !== "online") return [];
      const entry = machines.sidebarEntry(server.id);
      if (!entry || entry.stale) return [];
      const requests = Object.values(machines.activity(server.id)?.pendingApprovals ?? {});
      return requests.flatMap((request) => {
        if (!request) return [];
        const agent = entry.agents.find((item) => item.id === request.agentId);
        return agent ? [{ serverId: server.id, agent, request }] : [];
      });
    });
  });
  const { conversations, savedChat, retryConversation } = useConversation();
  const activeConversation = () => conversations[activeAgent()?.id ?? ""];
  const { activeDirectMember } = useDirectMessages();
  /**
   * The pane in the middle. The Tasks page wins, as it covered the panes when it was a page over them.
   * Then the Agent form, then a channel, then a person, then the Agent or its routines.
   */
  const middlePane = createMemo(() => {
    if (chatWindow) return "agent";
    if (windowPage.page() === "tasks") return "tasks";
    // The first agent takes the pane. Another agent opens as a dialog over the pane that is open.
    if (agentSetupOpen() && agentList().length === 0) return "agent-setup";
    if (channelOpen()) return "channel";
    if (activeDirectMember()) return "direct";
    return layout.sidebarView() === "routines" ? "routines" : "agent";
  });
  const agentChatOpen = () => middlePane() === "agent";
  if (chatWindow) {
    // The title names the chat. The window closes when its agent is gone, so it never shows another.
    createEffect(
      () => activeAgent()?.name,
      (name) => {
        if (name) document.title = name;
      },
    );
    createEffect(
      () => agentListSettled() && !agentList().some((agent) => agent.id === platform.chatWindow?.agentId),
      (gone) => {
        if (gone) window.close();
      },
    );
  }
  /**
   * The Tasks page follows a server switch. An older joined server has no task routes and no Tasks button,
   * so the page closes when the server answers the compatibility check without them.
   */
  const tasksSupported = () => activeServerSupportsCapability(AGENT_TASKS_CAPABILITY);
  createEffect(
    () => {
      const server = activeServer();
      return middlePane() === "tasks" && !tasksSupported() && !!server?.compatibility?.hostAppVersion;
    },
    (unsupported) => {
      if (unsupported) usage.closeUsage();
    },
  );
  /** The Library follows a server switch too. An older joined server has no storage routes and no Library button. */
  createEffect(
    () => {
      const server = activeServer();
      if (usage.state.serverId === null || usage.state.view !== "library") return false;
      return !!server?.compatibility?.hostAppVersion && !serverHasStorage(server);
    },
    (unsupported) => {
      if (unsupported) usage.closeUsage();
    },
  );
  /**
   * The CRM follows a server switch too. A member, or an older joined server, has no CRM button, and
   * the page closes when an owner or admin turns the CRM off on any device.
   */
  createEffect(
    () => {
      const server = activeServer();
      if (usage.state.serverId === null || usage.state.view !== "crm") return false;
      if (usage.crmEnabled() === false) return true;
      return !!server?.compatibility?.hostAppVersion && !serverCanAdminister(server, CRM_CAPABILITY);
    },
    (unsupported) => {
      if (unsupported) usage.closeUsage();
    },
  );

  const blockedRemoteServer = createMemo(() => {
    const server = activeServer();
    // A hosted server that sleeps or wakes keeps the workspace on screen. The next input wakes it.
    if (server?.kind !== "remote" || server.hostedSleep) return null;
    return server.state === "incompatible" || (server.issue && server.issue.code !== "network_unavailable")
      ? server
      : null;
  });
  const activePeopleEnabled = createMemo(
    () => platform.peopleEnabled && activeServerSupportsCapability("direct-messages"),
  );

  const remote = () => activeServer()?.kind === "remote";
  createRemoteSyncMarks({
    "workspace-shell": () => remote() && serversLoaded(),
    "workspace-ready": () => remote() && scope.loaded(),
    "conversation-ready": () => remote() && activeConversation()?.loaded === true,
  });
  // Only Signal knows that the computer is off. A remote server is also "offline" before its first connection.
  const offlineUpsell = createHostedUpsellOffline(
    () => remote() && activeServer()?.issue?.reference === "signal/host_unavailable",
  );
  const activeServerOffline = () => {
    const server = activeServer();
    return (
      server?.kind === "remote" && machineState(server) === "offline" && server.hostRestart?.state !== "restarting"
    );
  };
  // The transport failure comes first: a workspace load fails when the transport fails. Signal and
  // the host send English source text, so show the issue in the reader's language. The scope failure
  // is already translated.
  const connectionFailure = () => {
    // A host that restarts into an update drops the connection on purpose. That error is not news.
    // Once it is connected again, a failure is real and shows.
    const issue = activeServer()?.issue;
    if (
      activeServer()?.hostRestart?.state === "restarting" &&
      activeServer()?.state !== "online" &&
      (!issue || issue.code === "network_unavailable")
    )
      return null;
    if (issue) return { message: sourceText(issue.message), reference: issue.reference ?? null };
    return scope.connection.failed ? scope.connection.failure : null;
  };
  // A remote connection can read online while the host does not answer it. Each read then failed after
  // the same wait (#5912). The check replaces the connection only when the host does not answer.
  const checkRemoteConnection = () => {
    const server = activeServer();
    if (server?.kind === "remote" && server.state === "online") void retryServerConnection(server.id);
  };
  const retryConversationLoad = () => {
    checkRemoteConnection();
    retryConversation();
  };
  const retry = () => {
    const server = activeServer();
    if (!serversLoaded()) {
      void refreshServers();
      return;
    }
    if (!server) return;
    if (server.state === "online") {
      checkRemoteConnection();
      scope.retry();
    } else void retryServerConnection(server.id);
  };
  /**
   * The open chat shows the copy that this computer keeps, so the pane shows it before the server
   * answers. The connection then shows as it does over a loaded workspace: a banner, or "Connecting...".
   */
  const savedChatShown = () => agentChatOpen() && savedChat(activeAgent()?.id ?? "") !== undefined;
  /**
   * The pane waits for the first answer of the server. A saved sidebar already names the agent, so its
   * chat shows at once, with the message box and a loading status.
   */
  const paneCovered = () =>
    !serversLoaded() ||
    (!scope.connection.synced &&
      !savedChatShown() &&
      !(agentChatOpen() && activeAgent() !== undefined && scope.connection.hasContent));
  const connectionShown = () =>
    (!serversLoaded() || !scope.connection.synced || (remote() && !scope.loaded())) && !blockedRemoteServer();
  // Above `reconnectingServers`: that memo reads it at once, when the window opens on a saved workspace.
  const connectionPhase = () =>
    serverWorkspacePhase({
      hostedSleep: activeServer()?.hostedSleep,
      updating: activeServer()?.hostRestart?.state === "restarting" && !connectionFailure(),
      offline: activeServerOffline(),
      blocked: serversLoadFailed(),
      waiting: scope.connection.failed,
      loading: activeServer()?.state === "online",
      hasContent: scope.connection.hasContent,
    });
  /**
   * The open server failed and will try again, and the workspace was already on screen.
   * The sidebar shows a count. The pane shows no banner. A first load still uses its screen, and a
   * covered pane always has a notice: without one, the window is blank until the server answers.
   */
  const quietReconnect = () =>
    remote() &&
    !paneCovered() &&
    scope.connection.hasContent &&
    !scope.loaded() &&
    !activeServer()?.hostedIssue &&
    !connectionFailure() &&
    (isQuietServerPhase(connectionPhase()) || isToolbarReconnectPhase(connectionPhase(), connectionFailure()));
  const reconnectingServers = createMemo(() =>
    toolbarReconnectServers(servers(), activeServer()?.id, quietReconnect()),
  );
  // The first load covers the whole window. A server that is offline, sleeps, fails or waits shows its
  // screen in the pane only, so the user can select another server from the rail.
  const fullWindowLoading = () =>
    !firstLoadDone &&
    connectionShown() &&
    !scope.connection.hasContent &&
    (connectionPhase() === "loading" || connectionPhase() === "connecting") &&
    (!serversLoaded() ||
      activeServer()?.state === "online" ||
      activeServer()?.state === "connecting" ||
      // Main reports a remote server as offline before its first connection; only a reported issue ends the cover.
      (activeServer()?.state === "offline" && !activeServer()?.issue));
  // The full-window screen stays after the load ends, so its crew hop out before it goes. A new
  // first load after its exit mounts a new screen.
  const [loadingCover, setLoadingCover] = createSignal(false);
  const [coverOpen, setCoverOpen] = createSignal(false);
  // The chat is the heaviest view to mount. It waits while a loading screen moves its crew, so they do
  // not stutter, and mounts while the screen fades.
  const chatHeld = () => !!props.behindSplash?.() || (loadingCover() && !coverOpen());
  createEffect(
    // The landing demo loads its mock data at once, so it shows no loading screen.
    () => !platform.landingPreview && fullWindowLoading() && !loadingCover() && !props.behindSplash?.(),
    (show) => {
      if (!show) return;
      setCoverOpen(false);
      setLoadingCover(true);
    },
  );
  createEffect(
    () => (fullWindowLoading() ? undefined : props.onStartupReady),
    (onStartupReady) => {
      onStartupReady?.();
    },
  );
  createEffect(
    () => serversLoaded() && !fullWindowLoading(),
    (loaded) => {
      if (loaded) firstLoadDone = true;
    },
  );
  const chatEmpty = () => agentChatOpen() && !activeConversation()?.loaded && !savedChatShown();
  /**
   * The phase of the notice in the pane. A connection that mends itself is quiet, but a chat with nothing
   * to show must say that the connection failed, and give Retry: no read runs that could fail later.
   */
  const panePhase = () =>
    chatEmpty() && connectionFailure() && isQuietServerPhase(connectionPhase()) ? "waiting" : connectionPhase();
  /** A notice in the pane tells why the chat waits, so the chat shows no loading status of its own. */
  const paneNoticeShown = () =>
    connectionShown() &&
    !fullWindowLoading() &&
    !quietReconnect() &&
    (!isQuietServerPhase(panePhase()) || Boolean(activeServer()?.hostedIssue));
  /** The open chat has no message to show yet, whether its page loads or its server has yet to answer. */
  const historyLoading = () => chatEmpty() && !serverOnboardingOpen() && !paneNoticeShown();
  const connectionNotice = (cover = false, screen = true) => (
    <ServerConnectionNotice
      screen={screen}
      onLoadingNotice={cover && !screen ? props.onStartupNotice : undefined}
      name={activeServer()?.name ?? ""}
      initial={cover || paneCovered()}
      ready={cover ? !fullWindowLoading() : undefined}
      onExited={cover ? () => setLoadingCover(false) : undefined}
      onMountViews={cover ? () => setCoverOpen(true) : undefined}
      issue={activeServer()?.hostedIssue ?? null}
      start={activeServer()?.hostedStart ?? null}
      detail={connectionFailure()?.message ?? null}
      reference={connectionFailure()?.reference ?? null}
      updateVersion={activeServer()?.hostRestart?.version ?? null}
      phase={cover ? connectionPhase() : panePhase()}
      fullWindow={fullWindowLoading()}
      remainingSeconds={
        scope.connection.recovery.phase === "waiting" || scope.connection.recovery.phase === "cooldown"
          ? scope.connection.recovery.remainingSeconds
          : 0
      }
      busy={
        activeServer()?.state === "connecting" ||
        (activeServer()?.state === "online" && scope.connection.recovery.phase === "connecting")
      }
      onRetry={retry}
      onManage={() => settings.openAppSettings(null, "hosted-servers")}
      upsell={offlineUpsell()}
    />
  );

  // A server that this window saw with no agents stays in its first run after the owner leaves it.
  createEffect(
    () => {
      const server = activeServer();
      return server?.kind === "remote" && agentListSettled()
        ? { id: server.id, empty: agentList().length === 0 }
        : null;
    },
    (seen) => {
      if (seen) noteServerAgents(seen.id, seen.empty);
    },
  );

  const remoteHosts = (): HostRestartView[] =>
    servers().flatMap((server) =>
      server.kind === "remote"
        ? [
            {
              id: server.id,
              name: server.name,
              online: server.id === activeServer()?.id ? scope.loaded() : server.state === "online",
              restart: server.hostRestart?.state ?? null,
              version: server.hostRestart?.version ?? null,
              // Until the agents load, the open server could be new; a notice that waits shows after them.
              ...(server.id === activeServer()?.id
                ? { firstRun: !agentListSettled() || agentList().length === 0 }
                : {}),
            },
          ]
        : [],
    );
  if (!chatWindow) {
    // The update dialog explains the restart of the update that it follows.
    createHostRestartToasts(() =>
      remoteHosts().filter(
        (host) =>
          !followsServerUpdate(host.id) &&
          !(host.id === activeServer()?.id && !host.online && host.restart === "restarting"),
      ),
    );
    createRoutineTimezonePrompt(() => desktopRoutineZoneTargets(servers()));
  }

  return (
    // The overlays and the chat cards show the same connectors.
    <ConnectorsProvider>
      <WindowBackdrop />
      {/* The chat sidebar sits at the left of the frame and opens the pages. The frame is the card of the page. */}
      <div class="app-window">
        <WorkspaceFrame
          class={chatWindow ? "app-frame-chat-window" : windowAgentDock() ? "app-frame-agent-dock" : undefined}
          compact={layout.leftPanelCompact()}
          sidebarToggle={!chatWindow}
          closedSidebarNotice={() => <ComputerActivityButton activity={computerActivity} />}
          initialLoading={paneCovered()}
          connection={
            <>
              <Show when={connectionShown() && !fullWindowLoading() && !quietReconnect()}>{connectionNotice()}</Show>
              <Show when={scope.loaded() && scope.connection.panelsFailed}>
                <ServerPanelLoadNotice
                  busy={scope.connection.panelsLoading}
                  onRetry={() => {
                    checkRemoteConnection();
                    void scope.retryPanels();
                  }}
                />
              </Show>
            </>
          }
          hidden={remoteDesktopWorkspaceVisible()}
          blockedServer={blockedRemoteServer()}
          onRetryServer={retryServerConnection}
          windowPage={windowPage.page()}
          onCloseStandalone={usage.closeUsage}
          left={
            <Show when={!chatWindow}>
              <WorkspaceServerRail />
              <WorkspaceSidebar
                computerActivity={computerActivity}
                peopleEnabled={activePeopleEnabled()}
                reconnect={reconnectingServers()}
                onRetryReconnect={() => {
                  const activeId = activeServer()?.id;
                  for (const server of reconnectingServers()) {
                    if (server.id === activeId) retry();
                    else void retryServerConnection(server.id);
                  }
                }}
              />
            </Show>
          }
          page={<WindowPageView />}
          after={
            <>
              <WorkspaceOverlays account={props.account} />
              <Show when={!chatWindow}>
                <ServerUpdateDialogHost
                  hosts={remoteHosts()}
                  ownerServerId={activeServer()?.role === "owner" && scope.loaded() ? activeServer()?.id : undefined}
                  agents={agentList()}
                  approvals={approvals()}
                  otherApprovals={otherApprovals()}
                  openThread={(serverId, agentId, threadId) => {
                    if (serverId !== activeServer()?.id) {
                      void openAgent(serverId, agentId, threadId);
                      return;
                    }
                    void openAgent(serverId, agentId);
                    void threads.openConversation(agentId, threadId);
                  }}
                  decline={(approval) => respondToApprovalRequest(approval.agentId, approval.requestId, "decline")}
                />
                <Show when={!isAdditionalWindow()}>
                  <AgentDockHost />
                  <QuickChatHost />
                </Show>
              </Show>
            </>
          }
        >
          <Show when={middlePane() === "tasks" && tasksSupported() ? usage.state.serverId : null}>
            {(serverId) => (
              <TasksPanel
                serverId={serverId()}
                hostName={servers().find((server) => server.id === serverId())?.name ?? t("app.page.serverFallback")}
                onBack={usage.closeUsage}
              />
            )}
          </Show>
          <Show when={serverOnboardingOpen() && middlePane() !== "tasks"}>
            <WorkspaceServerOnboarding />
          </Show>
          <Show
            when={
              (middlePane() === "agent-setup" || (agentSetupOpen() && agentList().length > 0)) &&
              !serverOnboardingOpen()
            }
          >
            <WorkspaceAgentSetup />
          </Show>
          {/* Keyed by id: each presence snapshot is a new member object, and remounting would clear the draft. */}
          <Show when={activePeopleEnabled() && middlePane() === "direct" && activeDirectMember()?.id} keyed>
            <Show when={activeDirectMember()}>{(member) => <WorkspaceDirectConversation member={member()} />}</Show>
          </Show>
          <Show when={agentChatOpen() && !chatHeld()}>
            <WorkspaceConversation
              account={props.account}
              historyLoading={historyLoading()}
              onRetryHistory={retryConversationLoad}
            />
          </Show>
          <Show when={middlePane() === "routines"}>
            <WorkspaceRoutineFlows />
          </Show>
          <Show when={middlePane() === "channel"}>
            <WorkspaceChannelConversation account={props.account} />
          </Show>
        </WorkspaceFrame>
        <Show when={loadingCover()}>{connectionNotice(true)}</Show>
        <Show when={fullWindowLoading() && !loadingCover() && props.behindSplash?.()}>
          {connectionNotice(true, false)}
        </Show>
      </div>
    </ConnectorsProvider>
  );
}
