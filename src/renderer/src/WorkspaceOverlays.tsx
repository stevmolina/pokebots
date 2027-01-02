import { BRAIN_CAPABILITY } from "@pokebots/contracts/brain";
import { containsServerInstallCommand } from "@pokebots/contracts/hosted-servers";
import {
  type CentralAuthUser,
  LOCAL_SERVER_ID,
  LOCAL_SERVER_LIMIT,
  type RoutineFields,
  type ServerSummary,
} from "@pokebots/contracts/ipc";
import { AGENT_COMPUTER_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-computer-v1";
import { BROWSER_PROFILES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { POKEBOTS_INTEGRATIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/pokebots-integrations-v1";
import { PROVIDER_DETECTION_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-detection-v1";
import { ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/rooms-v1";
import { VAULT_IMPORT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-import-v1";
import { VAULT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v1";
import { VAULT_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v2";
import { VAULT_V3_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v3";
import { classifyFailure } from "@pokebots/telemetry";
import { isAgentAccount } from "@pokebots/ui/components/provider-accounts";
import { type SearchPaletteStatus, sessionKey } from "@pokebots/ui/components/search-palette-mode";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { AcpRegistrySettingsApi } from "@pokebots/ui/features/custom-providers/AcpRegistrySettings";
import type { CustomAgentSettingsApi } from "@pokebots/ui/features/custom-providers/CustomAgentSettings";
import { providerDiagnosticsText } from "@pokebots/ui/features/provider-diagnostics/provider-diagnostics";
import { LeaveServerDialog } from "@pokebots/ui/features/servers/LeaveServerDialog";
import { RestartServerDialog } from "@pokebots/ui/features/servers/RestartServerDialog";
import type { MachineProblem } from "@pokebots/ui/features/settings/machine-setup";
import type { HostedSiteDeleteResult } from "@pokebots/ui/features/settings/stores/hosted-sites-store";
import { sidebarAgentOrder } from "@pokebots/ui/features/sidebar/sidebar-agent-order";
import { currentText, useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, Loading, onSettled, Show, untrack } from "solid-js";
import { actionToast } from "./action-toast";
import { desktopAnalytics } from "./analytics";
import { appPort } from "./app-port";
import { useAuth } from "./features/account/account-context";
import { useAgentTasks } from "./features/agent-tasks/agent-tasks-context";
import { useAgentThreads } from "./features/agent-threads/agent-threads-context";
import { createThreadActivity } from "./features/agent-threads/thread-activity";
import { useAgents } from "./features/agents/agents-context";
import { desktopBrowserProfileCalls } from "./features/browser/browser-profiles-port";
import { createBrowserProfilesStore } from "./features/browser/stores/browser-profiles-store";
import { useChannels } from "./features/channels/channels-context";
import { useConnectors } from "./features/connectors/connectors-context";
import { appendDraftText, EMPTY_DRAFT } from "./features/conversation/composer-draft";
import { useConversationController } from "./features/conversation/conversation-controller-context";
import { composerDraftKey } from "./features/conversation/conversation-keys";
import { useDirectMessages } from "./features/conversation/direct-messages-context";
import { desktopCrmHost } from "./features/crm/crm-port";
import { useCustomAgents } from "./features/custom-agents/custom-agents-context";
import { useCustomProviders } from "./features/custom-providers/custom-providers-context";
import { desktopProviderDetectionCalls } from "./features/custom-providers/custom-providers-port";
import { useProviderDetection } from "./features/custom-providers/provider-detection-context";
import { createProviderDetectionStore } from "./features/custom-providers/stores/provider-detection-store";
import type { ServerStorageOptions } from "./features/files/ServerStoragePanel";
import { useSetup } from "./features/onboarding/onboarding-context";
import { useRemoteDesktop } from "./features/remote-desktop/remote-desktop-context";
import { desktopScheduleSource } from "./features/schedule/schedule-port";
import { paletteSessions } from "./features/search/search-palette-sessions";
import { AddServerOverlay } from "./features/servers/AddServerOverlay";
import { useAllMachines } from "./features/servers/all-machines-context";
import {
  allMachinesSearchAgents,
  machineAgentTarget,
  mergeAllMachinesSidebar,
} from "./features/servers/all-machines-sidebar";
import { desktopCloudComputers } from "./features/servers/desktop-cloud-computers";
import { desktopMachineSetupCalls } from "./features/servers/desktop-machine-setup";
import {
  createdRoutines,
  HostedServerUpsell,
  hostedUpsellRoutineCreated,
} from "./features/servers/hosted-server-upsell-controller";
import { InstallServerOverlay } from "./features/servers/InstallServerOverlay";
import { useOpenMachineAgent } from "./features/servers/machine-agent-open";
import { mcpToolRuntimeNote } from "./features/servers/mcp-servers";
import type { ServerCopyOptions } from "./features/servers/ServerTransferPanel";
import { useServerActions } from "./features/servers/server-actions";
import {
  serverCanAdminister,
  serverRotatesHostKey,
  serverSupportsCapability,
} from "./features/servers/server-capabilities";
import { useServerSelection } from "./features/servers/server-selection";
import { useServerSettings } from "./features/servers/server-settings";
import { useServerSwitch } from "./features/servers/server-switch";
import { useServers } from "./features/servers/servers-context";
import { serversPort } from "./features/servers/servers-port";
import type { HostProviderSettings } from "./features/settings/ProviderSettingsSection";
import { useSettings } from "./features/settings/settings-context";
import { settingsPort } from "./features/settings/settings-port";
import { sharedRoomsIdentity } from "./features/shared-rooms/sidebar-shared-rooms";
import { AppShortcuts } from "./features/shortcuts/AppShortcuts";
import { onShortcutCommand, runShortcutCommand } from "./features/shortcuts/shortcut-commands";
import { shortcutPlatform } from "./features/shortcuts/shortcut-platform";
import { mainMessageTime } from "./features/sidebar/main-message-times";
import { useSidebar } from "./features/sidebar/sidebar-context";
import { codexLiveAccess as codexLiveAccessOf } from "./features/speech/codex-live-access";
import { useUpdates } from "./features/updates/updates-context";
import { useWhatsNew } from "./features/updates/whats-new-context";
import { usePlanLimitRows } from "./features/usage/plan-limit-rows";
import { createLinkAccountStore } from "./features/vault/stores/link-account-store";
import { createVaultStore } from "./features/vault/stores/vault-store";
import { desktopVaultCalls, hostVaultCalls } from "./features/vault/vault-port";
import { useWindowPage } from "./features/window/window-page-context";
import { useGlobalSearchSources } from "./global-search-sources";
import { useLayout } from "./layout";
import { CreateLocalServerDialog, RemoteDesktopWorkspace, SettingsModal } from "./lazy-views";
import { useNavigation } from "./navigation";
import { usePlatform } from "./platform";
import { useProviders } from "./providers";
import { useTurns } from "./turns";
import {
  ChannelCreateOverlay,
  GlobalSearchOverlay,
  JoinServerOverlay,
  MarketplaceAppConnectOverlay,
  MarketplaceOverlay,
  ServerSettingsOverlay,
  SharedAgentInstallOverlay,
} from "./WorkspaceOverlayViews";

interface AccountProps {
  account: () => CentralAuthUser;
}

/**
 * Everything the workspace raises over itself: modals, dialogs and the two
 * full-window takeovers.
 *
 * They are one module because they share a shape rather than a domain - each is
 * one open flag over one lazily loaded chunk, none of them is laid out by the
 * frame, and none of them reads another - and separate components inside it for
 * the same reason the panes are separate files: an overlay should see the
 * domains it opens over and no others. They stay here rather than in seven
 * single-use modules at the renderer root because each is a dozen lines of
 * wiring, and the list of what can cover the workspace is worth reading in one
 * place.
 *
 * The overlays the web client also raises are views in `WorkspaceOverlayViews`, which take props:
 * the components here read the desktop contexts and pass them on.
 */
export function WorkspaceOverlays(props: AccountProps) {
  const { skillsMarketplaceOpen } = useSettings();
  const connectors = useConnectors();
  /* The overlays mount with the app. A first read that failed then must not hide a connector for
     good, and a sign-in can change outside this window, so the Marketplace reads them again when it opens. */
  createEffect(skillsMarketplaceOpen, (open) => {
    if (!open) return;
    connectors.active.reload();
  });
  return (
    <>
      <SharedAgentInstall />
      <JoinServer account={props.account} />
      <AddServer />
      <CreateLocalServer />
      <InstallServer />
      <HostedUpsell account={props.account} />
      <LeaveServer />
      <RestartServer />
      <ServerSettings />
      <AppSettings account={props.account} />
      <WorkspacePickers />
      <DesktopShortcuts />
      <RemoteDesktop />
      <ChannelCreateOverlay />
      <AppConnect />
    </>
  );
}

/**
 * Connect on a chat suggestion card for a catalog plugin. The connect step runs in a dialog over the
 * chat; an app that cannot connect here opens its Marketplace page, which tells why.
 */
function AppConnect() {
  const { pendingAppConnect, setPendingAppConnect, setPendingPluginSlug, setSkillsMarketplaceOpen, setMcpSignIns } =
    useSettings();
  const { agentList, activeAgent } = useAgents();
  const { activeServer } = useServers();
  const connectors = useConnectors();
  const platform = usePlatform();
  // A saved row belongs to one server. Switching servers closes its dialog and cancels the request.
  const target = createMemo(() => {
    const request = pendingAppConnect();
    return request && typeof request !== "string" && request.serverId !== activeServer()?.id ? null : request;
  });
  createEffect(target, (current) => {
    if (!current) setPendingAppConnect(null);
  });
  return (
    <MarketplaceAppConnectOverlay
      target={target()}
      onMcpSignIns={(serverId, states) => setMcpSignIns({ serverId, states })}
      server={activeServer()}
      agents={agentList()}
      activeAgentId={activeAgent()?.id ?? ""}
      connectors={connectors.active}
      macOS={platform.appInfo()?.platform === "darwin"}
      onDone={() => setPendingAppConnect(null)}
      onOpenPage={(appId) => {
        setPendingAppConnect(null);
        setPendingPluginSlug(appId);
        setSkillsMarketplaceOpen(true);
      }}
    />
  );
}

/**
 * The shortcut keys and the shortcut sheet of this window. Search, Back and Forward keep their own
 * key listeners; the commands here are what their native menu items run.
 */
function DesktopShortcuts() {
  const platform = usePlatform();
  const { setGlobalSearchVisibility, chatHistory } = useNavigation();
  onSettled(() => {
    const removals = [
      onShortcutCommand("search", () => {
        setGlobalSearchVisibility(true);
        return true;
      }),
      onShortcutCommand("searchInBot", () => {
        setGlobalSearchVisibility(true, "scoped");
        return true;
      }),
      onShortcutCommand("historyBack", () => {
        chatHistory.goBack();
        return true;
      }),
      onShortcutCommand("historyForward", () => {
        chatHistory.goForward();
        return true;
      }),
    ];
    return () => {
      for (const remove of removals) remove();
    };
  });
  const system = () => {
    const info = platform.appInfo();
    return info ? shortcutPlatform(info.platform) : undefined;
  };
  return <AppShortcuts platform={platform.landingPreview ? undefined : system()} nativeMenu />;
}

/**
 * Skills and marketplace agents, which install into an Agent's workspace on the host. The picker
 * lists the agents of this computer, or of a joined server this account administers; a member
 * browses and installs nothing. A marketplace agent is added to that joined server when its host
 * serves `agent-install-v1`, otherwise to this computer. An agent of a joined server is updated from
 * its listing only when its host serves `agent-update-v1`.
 *
 * It is a page of the window, so the shell shows it in the card rather than over the workspace.
 */
export function SkillsMarketplace() {
  const {
    skillsMarketplaceOpen,
    setSkillsMarketplaceOpen,
    pendingPluginSlug,
    setPendingPluginSlug,
    pendingPluginConnect,
    setPendingPluginConnect,
    pendingMarketplaceListing,
    setPendingMarketplaceListing,
    setMcpSignIns,
  } = useSettings();
  const { agentList, activeAgent, agentStatus, agentSetupOpen, creatingAgent } = useAgents();
  const { toolRuntimeStatuses, providerAdminServerId } = useProviders();
  const { selectAgent } = useNavigation();
  const { activeServer } = useServers();
  const { openInstalledMarketplaceAgent } = useServerSelection();
  const connectors = useConnectors();
  const platform = usePlatform();
  const { remoteDesktopWorkspaceVisible, hideRemoteDesktopWorkspace } = useRemoteDesktop();
  const windowPage = useWindowPage();
  const { openAppSettings } = useSettings();
  /* The pages of the built-in integrations, as the sidebar opens them: Brain and Rooms on this
     computer or a server with the account integrations, Cloud computers for an owner or admin. */
  const builtInPages = createMemo(() => {
    const server = activeServer();
    const integrations = serverSupportsCapability(server, POKEBOTS_INTEGRATIONS_CAPABILITY);
    const local = !server || server.kind === "local";
    return {
      ...(local || integrations || serverSupportsCapability(server, BRAIN_CAPABILITY)
        ? { brain: () => windowPage.openBrain(null) }
        : {}),
      ...(local || integrations || serverCanAdminister(server, ROOMS_CAPABILITY)
        ? { rooms: () => windowPage.openRooms(null) }
        : {}),
      ...(server && serverCanAdminister(server, AGENT_COMPUTER_CAPABILITY)
        ? { computer: () => windowPage.openCloudComputers() }
        : {}),
    };
  });
  /**
   * The tool runtime note, only when the providers context holds this server's runtimes: this
   * computer's, or, over `providers-v1`, those of the host of the joined server on screen. Another
   * host starts its servers with its own runtime, which this window has not read.
   */
  const mcpRuntimeNote = () => {
    const server = activeServer();
    if (!server) return null;
    const held =
      server.kind === "local" ? providerAdminServerId() === undefined : server.id === providerAdminServerId();
    return held ? mcpToolRuntimeNote(toolRuntimeStatuses().bun) : null;
  };
  // The remote desktop covers the window card, so a link or a search that opens the page hides it.
  // The remote desktop session stays.
  createEffect(skillsMarketplaceOpen, (open) => {
    if (open && untrack(remoteDesktopWorkspaceVisible)) hideRemoteDesktopWorkspace();
  });

  return (
    <MarketplaceOverlay
      open={skillsMarketplaceOpen()}
      onOpenChange={setSkillsMarketplaceOpen}
      server={activeServer()}
      agents={agentList()}
      activeAgentId={activeAgent()?.id ?? ""}
      composerAvailable={agentStatus().phase === "ready" && !(agentSetupOpen() && creatingAgent())}
      onOpenAgent={selectAgent}
      onAgentInstalled={openInstalledMarketplaceAgent}
      pluginSlug={pendingPluginSlug()}
      pluginConnect={pendingPluginConnect()}
      onPluginSlugConsumed={() => {
        setPendingPluginSlug(null);
        setPendingPluginConnect(false);
      }}
      marketplaceListing={pendingMarketplaceListing()}
      onMarketplaceListingConsumed={() => setPendingMarketplaceListing(null)}
      connectors={connectors.active}
      macOS={platform.appInfo() ? platform.appInfo()?.platform === "darwin" : undefined}
      mcpToolRuntimeNote={mcpRuntimeNote()}
      onMcpSignIns={(serverId, states) => setMcpSignIns({ serverId, states })}
      builtInPages={builtInPages()}
      // The account of this computer: its page signs out and in again.
      onBuiltInSignIn={() => openAppSettings(null, "profile")}
    />
  );
}

/**
 * A shared agent from an `openbot://agents/<id>` link. It is added where a marketplace agent is: on
 * the selected joined server when this account administers it, otherwise on this computer.
 */
function SharedAgentInstall() {
  const { pendingAgentTemplateId, setPendingAgentTemplateId } = useSettings();
  const { openInstalledMarketplaceAgent } = useServerSelection();
  const { activeServer } = useServers();

  return (
    <SharedAgentInstallOverlay
      templateId={pendingAgentTemplateId()}
      server={activeServer()}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onClose={() => setPendingAgentTemplateId(null)}
      onInstalled={openInstalledMarketplaceAgent}
    />
  );
}

/** Joining a team server from an invite link. */
function JoinServer(props: AccountProps) {
  const setup = useSetup();
  const { joinServerOpen, setJoinServerOpen } = useServers();
  const { joinServer } = useServerSelection();

  return (
    <JoinServerOverlay
      open={joinServerOpen()}
      inviteUrl={setup.pendingInviteUrl()}
      accountEmail={props.account().email}
      onClose={() => {
        setJoinServerOpen(false);
        setup.setPendingInviteUrl("");
      }}
      onPreview={setup.previewInvite}
      onJoin={joinServer}
    />
  );
}

/** A new server on this computer, with its own agents, chats and files. */
function CreateLocalServer() {
  const { servers, createLocalServerOpen, setCreateLocalServerOpen } = useServers();
  const { createLocalServer } = useServerSelection();
  // Main refuses one more server too. This only tells the user before they type a name.
  const limitReached = () => servers().filter((server) => server.thisComputer).length >= LOCAL_SERVER_LIMIT;
  return (
    <Show when={createLocalServerOpen()}>
      <Loading>
        <CreateLocalServerDialog
          limitReached={limitReached()}
          onClose={() => setCreateLocalServerOpen(false)}
          onCreate={createLocalServer}
        />
      </Loading>
    </Show>
  );
}

/** A server on another computer of the user, from one command that installs it and signs it in. */
function InstallServer() {
  const { servers, activeServer, installServerOpen, setInstallServerOpen } = useServers();
  const { select } = useServerActions();
  const { activeAgent, agentStatus, agentSetupOpen, creatingAgent } = useAgents();
  const { selectAgent } = useNavigation();
  const controller = useConversationController();
  /* The task goes to the agent of the open chat, when its composer can take another line. */
  const agentTarget = createMemo(() => {
    const server = activeServer();
    const agent = activeAgent();
    if (!server || !agent || agentStatus().phase !== "ready" || (agentSetupOpen() && creatingAgent())) return undefined;
    // The host makes the command for its own account: on a server of another person it is not this user's.
    if (!server.thisComputer && server.role !== "owner") return undefined;
    if (controller.submitting() || controller.voicePhase() !== "idle" || controller.editingDeliveryId())
      return undefined;
    return { serverId: server.id, agentId: agent.id };
  });
  function setUpWithAgent(): (() => void) | undefined {
    const target = agentTarget();
    if (!target) return undefined;
    return () => {
      selectAgent(target.agentId);
      const task = currentText().t("server.install.sshAgentPrompt");
      const key = composerDraftKey(target);
      controller.setDrafts((current) => {
        const draft = current[key] ?? EMPTY_DRAFT;
        /* An earlier press left the same task, or an old task with a command in it. The new task replaces it. */
        const next =
          draft.text.trim() === task.trim() || containsServerInstallCommand(draft.text)
            ? { ...draft, text: task }
            : appendDraftText(draft, task);
        return { ...current, [key]: next };
      });
      setInstallServerOpen(false);
      controller.setComposerFocusRequest((value) => value + 1);
    };
  }
  return (
    <InstallServerOverlay
      open={installServerOpen()}
      servers={servers()}
      createClaim={() => appPort().hostedServers.createServerClaim()}
      retryConnection={(serverId) => serversPort().servers.retryConnection(serverId)}
      onSetUpWithAgent={setUpWithAgent()}
      onOpenServer={select}
      onClose={() => setInstallServerOpen(false)}
    />
  );
}

/** A hosted server: the plans, the payment, then the setup. */
function AddServer() {
  const { servers, addServerOpen, addServerEntryPoint, setAddServerOpen, setJoinServerOpen } = useServers();
  const { select, createLocal, installServer } = useServerActions();
  const { openAppSettings, setAppSettingsOpen } = useSettings();
  const windowPage = useWindowPage();
  const onCreateLocal =
    createLocal &&
    (() => {
      setAddServerOpen(false);
      createLocal();
    });
  const onInstallServer =
    installServer &&
    (() => {
      setAddServerOpen(false);
      installServer();
    });

  return (
    <AddServerOverlay
      open={addServerOpen()}
      entryPoint={addServerEntryPoint() ?? undefined}
      calls={appPort().hostedServers}
      license={appPort().license}
      billingDetails={appPort().billing}
      thisComputer
      pricingPage={windowPage.pricing}
      onOpenUrl={(url) => void appPort().openUrl(url)}
      servers={servers()}
      onClose={() => setAddServerOpen(false)}
      onOpenServer={(serverId) => {
        setAddServerOpen(false);
        // The server menu can open this dialog over Settings; the server opens in front of them.
        setAppSettingsOpen(false);
        void select(serverId);
      }}
      onContactUs={() => void appPort().openExternal("hosted-server-contact")}
      onJoinWithInvite={() => {
        setAddServerOpen(false);
        setJoinServerOpen(true);
      }}
      onCreateLocal={onCreateLocal}
      onInstallServer={onInstallServer}
      onManageServers={() => openAppSettings(null, "hosted-servers")}
    />
  );
}

/**
 * The offer of a hosted server when routines depend on this computer or on the user's own remote
 * computer. The modal opens only after the first routine on this computer, when the turn of the agent
 * that made it ends.
 */
function HostedUpsell(props: AccountProps) {
  const { activeServer, hostedServersAvailable, hostedServersLoaded, hostedServerIds, setAddServerOpen } = useServers();
  const { activeTurns, routinesByConversation } = useTurns();
  const platform = usePlatform();
  // The last current list of each conversation. A list that is loading again keeps the previous one.
  const seen = new Map<string, readonly RoutineFields[]>();
  createEffect(routinesByConversation, (snapshots) => {
    for (const [key, snapshot] of Object.entries(snapshots)) {
      if (!snapshot?.current || seen.get(key) === snapshot.routines) continue;
      const created = createdRoutines(seen.get(key), snapshot.routines);
      seen.set(key, snapshot.routines);
      const agentId = key.slice(key.indexOf("\0") + 1);
      for (const routine of created) {
        hostedUpsellRoutineCreated({ id: routine.id, name: routine.name, agentId });
      }
    }
  });
  // Named functions, not conditional props: the controller reads these props in an effect callback,
  // where the memo of a conditional prop halts the renderer.
  function canOfferHostedServer(): boolean {
    return (
      !platform.landingPreview &&
      hostedServersAvailable() &&
      hostedServersLoaded() &&
      hostedServerIds().size === 0 &&
      (activeServer()?.kind === "local" || activeServer()?.role === "owner") &&
      activeServer()?.hosted !== true
    );
  }
  function upsellServerId(): string {
    return activeServer()?.id ?? "local";
  }
  function upsellHost() {
    const server = activeServer();
    return server?.kind === "remote" ? { name: server.name ?? "" } : ("this-computer" as const);
  }
  // The calendar lists every routine of the host. A range in the future reads no run history.
  function localActiveRoutineIds(): Promise<readonly string[] | null> {
    if (untrack(activeServer)?.kind !== "local") return Promise.resolve(null);
    const from = Date.now() + 60_000;
    return desktopScheduleSource()
      .calendar({ from: new Date(from).toISOString(), to: new Date(from + 60_000).toISOString() }, LOCAL_SERVER_ID)
      .then((calendar) => calendar.routines.filter((routine) => routine.active).map((routine) => routine.id));
  }
  return (
    <HostedServerUpsell
      accountId={props.account().id}
      canOffer={canOfferHostedServer()}
      serverId={upsellServerId()}
      activeHostRoutineIds={localActiveRoutineIds}
      host={upsellHost()}
      busy={(agentId) => Boolean(activeTurns()[agentId])}
      openPlans={() => setAddServerOpen(true, "upsell")}
      track={(action, entryPoint) =>
        desktopAnalytics.track("hosted_server_upsell", { action, entry_point: entryPoint })
      }
    />
  );
}

/** The leave or owner removal confirmation that the server menu opens. */
function LeaveServer() {
  const { leaveConfirmServer, leaveRestoreTarget, cancelLeaveServer, leaveConfirmedServer } = useServerSettings();
  return (
    <LeaveServerDialog
      server={leaveConfirmServer()}
      removeOwned={leaveConfirmServer()?.role === "owner"}
      deleteLocal={leaveConfirmServer()?.thisComputer === true}
      onClose={cancelLeaveServer}
      onLeave={leaveConfirmedServer}
      restoreFocusTarget={leaveRestoreTarget()}
    />
  );
}

/** The restart of a hosted server, or of a server on this computer, that the server menu opens. */
function RestartServer() {
  const { servers } = useServers();
  const { restartConfirmServer, restartRestoreTarget, cancelRestartServer, restartConfirmedServer } =
    useServerSettings();
  return (
    <RestartServerDialog
      server={restartConfirmServer()}
      servers={servers()}
      onClose={cancelRestartServer}
      onRestart={restartConfirmedServer}
      restoreFocusTarget={restartRestoreTarget()}
    />
  );
}

/**
 * Settings for one server, which is any server on the rail rather than the
 * active one - hence the target held by the domain instead of `activeServer()`.
 */
function ServerSettings() {
  const windowPage = useWindowPage();
  const usageRows = usePlanLimitRows();
  const platform = usePlatform();
  const {
    servers,
    activeServer,
    hostStatus,
    hostedServerIds,
    hostedServersAvailable,
    hostedServersLoaded,
    setAddServerOpen,
  } = useServers();
  const { selectAgent, selectGlobalSearchMessage } = useNavigation();
  const { selectServer } = useServerSelection();
  const { setPendingAgentSelection } = useServerSwitch();
  const { agentList, agentStatus } = useAgents();
  const { setupState, saveSetup } = useSetup();
  const { setSkillsMarketplaceOpen, setPendingPluginSlug, setPendingPluginConnect } = useSettings();
  const {
    providerAdminServerId,
    providerRuntimeStatuses,
    providerAvailableVersions,
    providerRuntimeDownloadsAvailable,
    downloadProviderRuntime,
    startProviderUpdate,
    cancelProviderRuntimeDownload,
    cancelProviderSignIn,
    openProviderInstallGuide,
    setProviderOn,
    providerUseServerId,
    hostOffProviders,
    refreshHostProviderUse,
    measureProviderDownload,
    removeProviderDownload,
    providerAccounts,
    restartProvider,
    cancelProviderRestart,
    chooseInstalledCli,
    connection,
    providerKeys,
    hostCustomProviders,
    customAgentsServerId,
    hostCustomAgents,
  } = useProviders();
  const localEndpoints = useCustomProviders();
  const localAgents = useCustomAgents();
  const detection = useProviderDetection();
  /**
   * What the host of the active joined server finds on its own computer, through
   * `provider-detection-v1`, for an owner or admin. A detected row saves to the host's endpoints and
   * custom agents, so the store needs both of them for the same server. A new store for each server
   * keeps the settings and rows of one host from another.
   */
  // Keyed on the server id only: each servers event gives a new server object, and a new store would
  // empty the found rows and the settings.
  const hostDetectionServerId = createMemo(() => {
    const serverId = customAgentsServerId();
    const server = activeServer();
    return serverId !== undefined &&
      serverId === providerAdminServerId() &&
      server?.id === serverId &&
      serverCanAdminister(server, PROVIDER_DETECTION_CAPABILITY)
      ? serverId
      : undefined;
  });
  const hostDetection = createMemo(() => {
    const serverId = hostDetectionServerId();
    if (serverId === undefined) return undefined;
    return createProviderDetectionStore({
      api: () => desktopProviderDetectionCalls(serverId),
      endpoints: hostCustomProviders,
      agents: { customAgents: hostCustomAgents.customAgents, saveCustomAgent: hostCustomAgents.saveCustomAgent },
    });
  });
  /** The custom agents of this computer. A joined server's host has its own, in `hostAgentSettings`. */
  const customAgents: CustomAgentSettingsApi = {
    get agents() {
      return localAgents.customAgents();
    },
    save: localAgents.saveCustomAgent,
    remove: localAgents.deleteCustomAgent,
    check: localAgents.checkCustomAgent,
    // One process group runs every custom agent, so its restart is the restart of all of them.
    get restartPending() {
      return agentStatus().providers?.some((provider) => provider.id === "acp" && provider.restartPending) === true;
    },
    get lastError() {
      return agentStatus().providers?.find((provider) => provider.id === "acp")?.lastError;
    },
    get diagnostics() {
      const status = agentStatus().providers?.find((provider) => provider.id === "acp");
      return status ? providerDiagnosticsText(status) : undefined;
    },
    restart: () => restartProvider("acp"),
    cancelRestart: () => cancelProviderRestart("acp"),
  };
  /**
   * The custom agents of a joined server's host, for an owner or admin, through `custom-agents-v1`.
   * The host runs each command on its own computer. The contract has no trial start, so the form has
   * no Check, and a restart of the host's providers is not offered here, as for the other providers.
   */
  const hostAgentSettings: CustomAgentSettingsApi = {
    host: true,
    get agents() {
      return hostCustomAgents.customAgents();
    },
    save: hostCustomAgents.saveCustomAgent,
    remove: hostCustomAgents.deleteCustomAgent,
    // The settings of a joined server open on the active server, so this status is the host's.
    get restartPending() {
      return customAgents.restartPending;
    },
    get lastError() {
      return customAgents.lastError;
    },
    get diagnostics() {
      return customAgents.diagnostics;
    },
  };
  const {
    openServerSettings,
    serverSettingsTarget,
    serverSettingsSection,
    setServerSettingsShownSection,
    serverSettingsOpenRequest,
    serverSettingsOpen,
    setServerSettingsOpen,
    serverSettingsRestoreTarget,
    serverSettingsMembers,
    serverSettingsInvites,
    serverSettingsLoading,
    serverSettingsError,
    refreshServerSettings,
    saveServerIdentity,
    saveServerAppearance,
    recheckScreenRecording,
    rotateHostKey,
    setServerPublished,
    createServerInvite,
    updateServerMember,
    removeServerMember,
    leaveServer,
    revokeServerInvite,
  } = useServerSettings();
  /**
   * The named browser profiles of the selected server: this computer, or a joined server whose host
   * serves `browser-profiles-v1` to this owner or admin. One store per server, so the list of the
   * last server never shows for the next. The section lists them each time it opens.
   */
  const browserProfileServerId = createMemo(() => serverSettingsTarget()?.id);
  const browserProfiles = createMemo(() => {
    const calls = desktopBrowserProfileCalls(browserProfileServerId());
    return createBrowserProfilesStore(() => calls);
  });
  /**
   * The Vault of the selected server: this computer, or a joined server whose host serves `vault-v1`
   * to this owner or admin. One store per server, so the items of the last server never show for the next.
   */
  const vaultServerId = createMemo(() => {
    const target = serverSettingsTarget();
    return serverCanAdminister(target, VAULT_CAPABILITY) ? target.id : undefined;
  });
  // A host that updates or rolls back keeps its id, so the API key kind follows this capability too.
  const vaultApiKeys = createMemo(() => serverCanAdminister(serverSettingsTarget(), VAULT_V2_CAPABILITY));
  const vaultTwoStep = createMemo(() => serverCanAdminister(serverSettingsTarget(), VAULT_V3_CAPABILITY));
  const vaultImport = createMemo(() => serverCanAdminister(serverSettingsTarget(), VAULT_IMPORT_CAPABILITY));
  const vault = createMemo(() => {
    const serverId = vaultServerId();
    if (serverId === undefined) return undefined;
    const local = untrack(serverSettingsTarget)?.kind === "local";
    return {
      store: createVaultStore(local ? desktopVaultCalls() : hostVaultCalls(serverId, vaultImport())),
      apiKeys: vaultApiKeys(),
      twoStep: vaultTwoStep(),
      // Link signs in on this computer only: a joined server's host has no Link account.
      link: local ? createLinkAccountStore() : undefined,
      listAgents: () => appPort().agent.listAgents(serverId),
    };
  });
  /**
   * Copy to another server: each server that the user administers with `instance-transfer-v1`. Main
   * holds the connections of all of them, so it reads from one and writes to another.
   */
  const copyOptions = (): ServerCopyOptions | undefined => {
    const eligible = servers().filter((entry) => serverCanAdminister(entry, "instance-transfer-v1"));
    if (eligible.length < 2) return undefined;
    return {
      servers: eligible,
      onOpenServer: (serverId) => {
        setServerSettingsOpen(false);
        if (!eligible.find((entry) => entry.id === serverId)?.active) void selectServer(serverId);
      },
    };
  };
  // The workspace belongs to the selected server. For another server, the switch comes first and
  // the agent is published for the scope it lands in; a message there opens as its agent's chat.
  const openOnServer = (server: ServerSummary, agentId: string, open: () => void) => {
    setServerSettingsOpen(false);
    if (server.active) return open();
    void selectServer(server.id).then((selected) => {
      if (selected) setPendingAgentSelection({ serverId: server.id, agentId });
    });
  };

  /**
   * The providers of the computer the agents of `server` run on: this one, or the host of a joined
   * server that the account administers over `providers-v1`. The provider state belongs to the
   * selected server only, so it is read only while `server` is the selected one.
   */
  const registryApis = new Map<string, AcpRegistrySettingsApi>();
  function registryFor(server: ServerSummary): AcpRegistrySettingsApi {
    const existing = registryApis.get(server.id);
    if (existing) return existing;
    const api: AcpRegistrySettingsApi = {
      search: (query) => appPort().acpRegistry.search(query, server.id),
      status: () => appPort().acpRegistry.status(server.id),
      install: async (input) => {
        const result = await appPort().acpRegistry.install(input, server.id);
        if (server.kind === "local") await localAgents.refreshCustomAgents();
        else if (server.id === customAgentsServerId()) await hostCustomAgents.refreshCustomAgents();
        return result;
      },
      cancel: (id) => appPort().acpRegistry.cancel(id, server.id),
      remove: (id) => appPort().acpRegistry.remove(id, server.id),
    };
    registryApis.set(server.id, api);
    return api;
  }
  const providerSettings = (server: ServerSummary): HostProviderSettings | undefined => {
    const local = server.kind === "local";
    if (!server.active || (!local && server.id !== providerAdminServerId())) return undefined;
    /**
     * A named endpoint merges into the `opencode acp` process of that computer. This does not need
     * `providerRuntimeDownloadsAvailable()`: a build without managed runtime downloads still has custom endpoints.
     */
    const endpoints = local ? localEndpoints : hostCustomProviders;
    /** The detection of this computer, or of the host. Undefined while the host does not offer it. */
    const detectionOf = () => (local ? detection : hostDetection());
    return {
      get defaultProvider() {
        const state = setupState();
        return local && state ? { ...state, save: saveSetup } : undefined;
      },
      get agentStatus() {
        return agentStatus();
      },
      get providerRuntimeStatuses() {
        return providerRuntimeDownloadsAvailable() ? providerRuntimeStatuses() : undefined;
      },
      get providerAvailableVersions() {
        return providerRuntimeDownloadsAvailable() ? providerAvailableVersions() : undefined;
      },
      get onUpdateProvider() {
        return providerRuntimeDownloadsAvailable() ? startProviderUpdate : undefined;
      },
      get onDownloadProvider() {
        return providerRuntimeDownloadsAvailable() ? downloadProviderRuntime : undefined;
      },
      get onCancelProviderDownload() {
        return providerRuntimeDownloadsAvailable() ? cancelProviderRuntimeDownload : undefined;
      },
      get customProviders() {
        return endpoints.customProviders();
      },
      onAddCustomProvider: endpoints.saveCustomProvider,
      onDeleteCustomProvider: endpoints.deleteCustomProvider,
      // A joined server's host edits an endpoint only with `custom-provider-edit-v1`. A list read
      // before the host's capabilities arrived has no header names, and an edit from it would send no
      // headers and delete the saved ones, so Edit waits for the list of that route.
      get onUpdateCustomProvider() {
        if (local) return endpoints.updateCustomProvider;
        const editable =
          serverSupportsCapability(server, "custom-provider-edit-v1") &&
          endpoints.customProviders().every((provider) => provider.headerNames !== undefined);
        return editable ? endpoints.updateCustomProvider : undefined;
      },
      get customProviderHarnessChoice() {
        return !local && serverSupportsCapability(server, "custom-provider-harness-choice-v1");
      },
      get providerKeys() {
        return providerRuntimeDownloadsAvailable() ? providerKeys() : undefined;
      },
      get connection() {
        return providerRuntimeDownloadsAvailable() ? connection : undefined;
      },
      // The browser sign-in, the install guide, the scan and custom agents are of this computer.
      get onCancelProviderSignIn() {
        return local && providerRuntimeDownloadsAvailable() ? cancelProviderSignIn : undefined;
      },
      get onInstallProvider() {
        return local && providerRuntimeDownloadsAvailable() ? openProviderInstallGuide : undefined;
      },
      // A joined server's host turns its providers off and on only with `provider-use-v1`.
      get onSetProviderOn() {
        return local || server.id === providerUseServerId() ? setProviderOn : undefined;
      },
      get offProviders() {
        return local ? undefined : hostOffProviders();
      },
      onMeasureProviderDownload: local ? measureProviderDownload : undefined,
      onRemoveProviderDownload: local ? removeProviderDownload : undefined,
      get providerUsers() {
        return Object.fromEntries(
          (agentStatus().providers ?? []).map((provider) => [
            provider.id,
            agentList()
              .filter((agent) => agent.provider === provider.id)
              .map((agent) => agent.name),
          ]),
        );
      },
      get providerAccountUsers() {
        return Object.fromEntries(
          (agentStatus().providers ?? []).map((provider) => [
            provider.id,
            Object.fromEntries(
              (provider.accounts ?? []).map((account) => [
                account.id,
                agentList()
                  .filter(
                    (agent) => agent.provider === provider.id && isAgentAccount(agent.providerAccountId, account.id),
                  )
                  .map((agent) => agent.name),
              ]),
            ),
          ]),
        );
      },
      // The active server's accounts: a joined host offers them only with `provider-accounts-v1`.
      get accountActions() {
        return providerAccounts();
      },
      // The readings are of the active server, which is the only server with a Providers tab.
      get usage() {
        return usageRows();
      },
      onRestartProvider: local ? restartProvider : undefined,
      onCancelProviderRestart: local ? cancelProviderRestart : undefined,
      onChooseInstalledCli: local ? chooseInstalledCli : undefined,
      get providerDetection() {
        return detectionOf()?.detection();
      },
      get detectedProviderApi() {
        return detectionOf()?.api;
      },
      get takenAgentIds() {
        // The IDs of the same computer's agents, so a duplicate is a field error before a round trip.
        return detectionOf()?.takenAgentIds() ?? hostCustomAgents.customAgents().map((agent) => agent.id);
      },
      // The host's agents need its capabilities, which can arrive after the section opens.
      get customAgents() {
        if (local) return customAgents;
        return server.id === customAgentsServerId() ? hostAgentSettings : undefined;
      },
      acpRegistry: serverCanAdminister(server, "acp-registry-v1") ? registryFor(server) : undefined,
      get detectionSettings() {
        return detectionOf()?.settingsValue() ?? undefined;
      },
      get onDetectionSettingsChange() {
        return detectionOf()?.setSettings;
      },
      get detectionSettingsError() {
        return detectionOf()?.settingsError() ?? null;
      },
      get onShown() {
        const store = detectionOf();
        const readsUse = !local && server.id === providerUseServerId();
        if (!store && !readsUse) return undefined;
        return () => {
          if (store) void store.scan();
          if (readsUse) refreshHostProviderUse();
        };
      },
    };
  };

  /**
   * Another server's providers are managed after a switch to it, in its own Providers section. A
   * failed switch shows the error and opens the section again, with its switch button.
   */
  const switchToManageProviders = (server: ServerSummary) => {
    setServerSettingsOpen(false);
    void selectServer(server.id).then(
      (selected) => {
        if (selected) openServerSettings(server.id, null, "providers");
      },
      (error: unknown) => {
        const text = currentText();
        actionToast.error(text.t("server.select.failedTitle"), {
          ...{
            description: text.errorMessage(error, text.t("server.select.failedDescription")),
          },
          report: { operation: "other", source: "action", cause_code: classifyFailure(error) },
        });
        openServerSettings(server.id, null, "providers");
      },
    );
  };

  /** A server at its site limit offers the server plans, which have more sites, to its owner. */
  function canOfferServerPlans(server: ServerSummary): boolean {
    return (
      !platform.landingPreview &&
      hostedServersAvailable() &&
      hostedServersLoaded() &&
      (server.kind === "local" || server.role === "owner") &&
      server.hosted !== true
    );
  }
  function openServerPlans(): void {
    setServerSettingsOpen(false);
    setAddServerOpen(true, "upsell");
  }

  const storageOptions = (server: ServerSummary): Omit<ServerStorageOptions, "canManage"> => ({
    hostName:
      server.kind === "local"
        ? platform.appInfo()?.platform === "darwin"
          ? currentText().t("app.host.thisMac")
          : currentText().t("app.host.thisComputer")
        : server.name,
    onOpenAgent: (agentId) => openOnServer(server, agentId, () => selectAgent(agentId)),
    onShowMessage: (agentId, messageId) =>
      openOnServer(server, agentId, () => selectGlobalSearchMessage(agentId, messageId)),
  });

  return (
    <Show when={serverSettingsTarget()}>
      {(server) => (
        <ServerSettingsOverlay
          // The settings show only as a page of the window, so they wait for the page.
          open={serverSettingsOpen() && windowPage.settingsPlacement("server") !== undefined}
          page={windowPage.settingsPlacement("server")}
          sectionQuery={windowPage.serverSettingsQuery()}
          openFirstSectionRequest={windowPage.openFirstServerSectionRequest()}
          onFirstSectionOpened={() => windowPage.setServerSettingsQuery("")}
          // The Marketplace shows the apps of the active server, so only its settings open it.
          onOpenMarketplaceApps={
            server().id === activeServer()?.id
              ? () => {
                  windowPage.setServerSettingsQuery("");
                  setPendingPluginConnect(false);
                  setPendingPluginSlug(null);
                  setSkillsMarketplaceOpen(true);
                }
              : undefined
          }
          restoreFocusTarget={serverSettingsRestoreTarget()}
          platform={platform.appInfo()?.platform ?? "darwin"}
          server={server()}
          hostStatus={server().kind === "local" ? hostStatus() : null}
          members={serverSettingsMembers()}
          invites={serverSettingsInvites()}
          loading={serverSettingsLoading()}
          loadError={serverSettingsError()}
          onRetry={() => refreshServerSettings(server().id)}
          onSaveIdentity={saveServerIdentity}
          onSaveAppearance={saveServerAppearance}
          onSetPublished={setServerPublished}
          onRotateHostKey={serverRotatesHostKey(server()) ? rotateHostKey : undefined}
          onCreateInvite={createServerInvite}
          license={appPort().license}
          companySignIn={appPort().auth}
          onContactUs={() => void appPort().openExternal("hosted-server-contact")}
          onUpdateMember={updateServerMember}
          onRemoveMember={removeServerMember}
          onRevokeInvite={revokeServerInvite}
          onLeaveServer={leaveServer}
          // Billing deletes a hosted server, so its owner does not remove it here.
          onRemoveServer={hostedServersLoaded() && !hostedServerIds().has(server().id) ? leaveServer : undefined}
          onOpenScreenRecordingSettings={() => appPort().openExternal("mac-screen-recording")}
          onRecheckScreenRecording={recheckScreenRecording}
          storage={storageOptions(server())}
          providers={providerSettings(server())}
          onSwitchToManageProviders={
            !server().active && serverCanAdminister(server(), "providers-v1")
              ? () => switchToManageProviders(server())
              : undefined
          }
          // This computer, or a remote host with `hosted-sites-v1`. Every member lists; the host deletes
          // only for an owner or admin.
          hostedSites={
            serverSupportsCapability(server(), "hosted-sites-v1")
              ? {
                  api: appPort().hostedSites,
                  onOpenSite: (url) => void appPort().openUrl(url),
                  trackDelete: trackHostedSiteDelete,
                  onSeePlans: canOfferServerPlans(server()) ? openServerPlans : undefined,
                }
              : undefined
          }
          hostUpdate={{}}
          hostTimezone={{}}
          hostTurnLimits={{}}
          threadAutoArchive={{}}
          hostPersonality={{}}
          hostMemoryLimit={{}}
          memoryReview={{}}
          skillLearning={{}}
          browsingMemory={{}}
          hostPromptCacheTtl={{}}
          homeAgentRules={serversPort().hostAdmin}
          brainContext={serversPort().hostAdmin}
          roomsListening={serversPort().hostAdmin}
          claudeUserSetup={{}}
          claudeAiTools={{}}
          claudeCompactWindow={{}}
          providerEnvironment={{}}
          hostModelVisibility={{}}
          hostDefaultProvider={{}}
          agentAccess={{ listAgents: () => appPort().agent.listAgents(server().id) }}
          serverAudit={{ listAgents: () => appPort().agent.listAgents(server().id) }}
          agentDefaults={{ listAgents: () => appPort().agent.listAgents(server().id) }}
          initialSection={serverSettingsSection()}
          initialSectionRequest={serverSettingsOpenRequest()}
          onSectionChange={setServerSettingsShownSection}
          // Any member imports into this computer or a remote host with `agent-import-v1`.
          agentImport={
            serverSupportsCapability(server(), "agent-import-v1")
              ? {
                  onOpenAgent: (agentId) => openOnServer(server(), agentId, () => selectAgent(agentId)),
                  onClose: () => setServerSettingsOpen(false),
                }
              : undefined
          }
          // Owners and admins move this computer's server, or a remote host with `instance-transfer-v1`.
          instanceTransfer={
            server().kind === "local"
              ? {
                  onSignIn: (provider) => void connection.connect(provider),
                  history: true,
                  fullCopy: true,
                  copy: copyOptions(),
                }
              : serverCanAdminister(server(), "instance-transfer-v1")
                ? // Only the transfer in parts carries the chat history; the full copy chooses each part.
                  {
                    history: serverCanAdminister(server(), "instance-transfer-chunks-v1"),
                    fullCopy:
                      serverCanAdminister(server(), "instance-transfer-chunks-v1") &&
                      serverCanAdminister(server(), "instance-transfer-full-copy-v1"),
                    copy: copyOptions(),
                  }
                : undefined
          }
          // The feed listens on this computer, so a calendar app on another one cannot read it.
          routineFeed={
            server().kind === "local"
              ? { api: appPort().routineFeed, listAgents: () => appPort().agent.listAgents(server().id) }
              : undefined
          }
          browserProfiles={
            serverCanAdminister(server(), BROWSER_PROFILES_CAPABILITY)
              ? { store: browserProfiles(), listAgents: () => appPort().agent.listAgents(server().id) }
              : undefined
          }
          vault={vault()}
          cloudComputers={desktopCloudComputers(server())}
          crm={desktopCrmHost(server().id)}
        />
      )}
    </Show>
  );
}

/** The account that starts a deletion gets its result event, as the scope is taken at the start. */
function trackHostedSiteDelete(): (result: HostedSiteDeleteResult) => void {
  const analytics = desktopAnalytics.scope();
  return (result) =>
    analytics.track("hosted_site_action", {
      action: "delete",
      entry_point: "settings",
      result,
      ...(result === "failed" ? { failure_code: "delete_failed" } : {}),
    });
}

/**
 * Application settings, shown as a page of the window. The only overlay without a
 * `<Show>`: the settings own their open state and wait for the page placement.
 */
function AppSettings(props: AccountProps) {
  const windowPage = useWindowPage();
  const platform = usePlatform();
  const auth = useAuth();
  const updates = useUpdates();
  const whatsNew = useWhatsNew();
  const { servers, activeServer, setAddServerOpen, setServerMuted, setServerNotificationLevel } = useServers();
  const { agentStatus, agentList, userHiddenAgentIds } = useAgents();
  const { sidebarLayout, pinnedSidebarItems } = useSidebar();
  const { openServerSettings } = useServerSettings();
  const { selectServer } = useServerSelection();
  const { providerAdminServerId } = useProviders();
  const { setPendingPluginConnect, setPendingPluginSlug, setSkillsMarketplaceOpen } = useSettings();
  /**
   * Where the user fixes a problem of a machine: its Providers section, or its Marketplace page of a
   * tool. Both show for the server on screen, so another machine is selected first. A member of a
   * joined server has no such page, so the problem shows with no button.
   */
  const fixMachine = (server: ServerSummary, problem: MachineProblem): (() => void) | undefined => {
    if (problem.kind === "tool") {
      const tool = problem.tool;
      if (tool === "cloudComputers") return undefined;
      return () => {
        const show = () => {
          setAppSettingsOpen(false);
          setPendingPluginConnect(false);
          setPendingPluginSlug(tool);
          setSkillsMarketplaceOpen(true);
        };
        if (server.active) return show();
        void selectServer(server.id).then((selected) => {
          if (selected) show();
        });
      };
    }
    if (server.kind !== "local" && !serverCanAdminister(server, "providers-v1")) return undefined;
    return () => {
      const show = () => openServerSettings(server.id, appSettingsRestoreTarget(), "providers");
      // Providers of this computer and of the managed host show with no switch. Another host needs one.
      if (server.active || (server.kind === "local" && providerAdminServerId() === undefined)) return show();
      void selectServer(server.id).then((selected) => {
        if (selected) show();
      });
    };
  };
  /** The agent dock tab lists the agents of the active server in sidebar order, without hidden agents. */
  const agentDockSettings = createMemo(() => {
    const server = activeServer();
    return {
      server: server ? { id: server.id, name: server.name } : null,
      agents: sidebarAgentOrder(agentList(), {
        layout: sidebarLayout(),
        pinnedItems: pinnedSidebarItems(),
        hiddenAgentIds: userHiddenAgentIds(),
      }),
      hiddenAgentIds: userHiddenAgentIds(),
    };
  });
  /** Live voice runs on this computer's Codex, whose status shows only while this computer is active. */
  const codexLiveAccess = () =>
    activeServer()?.kind === "local" ? codexLiveAccessOf(agentStatus().providers) : undefined;
  const {
    appSettingsOpen,
    notificationFocusRequest,
    setAppSettingsOpen,
    appSettingsTab,
    mobileSignInRequest,
    clearMobileSignInRequest,
    hostedServerDeleteRequest,
    generalSettings,
    builtInDisplayGeometry,
    updateGeneralSettings,
    appSettingsRestoreTarget,
    sendTestNotification,
    openNotificationSettings,
    preferencesLoadFailed,
    reloadPreferences,
  } = useSettings();
  const channels = useChannels();
  return (
    <Loading>
      <SettingsModal
        sharedRooms={sharedRoomsIdentity(channels)}
        // The settings show only as a page of the window, so they wait for the page.
        open={appSettingsOpen() && windowPage.settingsPlacement("personal") !== undefined}
        page={windowPage.settingsPlacement("personal")}
        value={generalSettings()}
        onValueChange={updateGeneralSettings}
        preferencesLoadFailed={preferencesLoadFailed()}
        onRetryPreferencesLoad={reloadPreferences}
        appInfo={platform.appInfo()}
        chatWindow={platform.chatWindow !== null}
        builtInDisplayGeometry={builtInDisplayGeometry()}
        servers={servers()}
        onOpenMachine={(serverId) => openServerSettings(serverId, appSettingsRestoreTarget())}
        machineSetupCalls={desktopMachineSetupCalls()}
        fixMachine={fixMachine}
        agentDock={agentDockSettings()}
        updateStatus={updates.status()}
        onUpdateAction={updates.runAction}
        onOpenWhatsNew={
          whatsNew.state.version
            ? () => {
                setAppSettingsOpen(false);
                whatsNew.reopen();
              }
            : undefined
        }
        onCancelScheduledRestart={updates.cancelScheduledRestart}
        onRestartWhenIdle={updates.restartWhenIdle}
        onCancelIdleRestart={updates.cancelIdleRestart}
        account={props.account()}
        onUpdateAccountName={auth.updateAccountName}
        onUpdateAccountAvatar={auth.updateAccountAvatar}
        onSetChatColor={auth.setChatColor}
        onCreateMobileConnect={auth.createMobileConnect}
        onCancelMobileConnect={auth.cancelMobileConnect}
        onGetMobileConnectLink={auth.getMobileConnectLink}
        onCreateMobileConnectLink={auth.createMobileConnectLink}
        onRevokeMobileConnectLink={auth.revokeMobileConnectLink}
        onListMobileConnectedDevices={auth.listMobileConnectedDevices}
        onRevokeMobileConnectedDevice={auth.revokeMobileConnectedDevice}
        onGetRemoteNetworkRoute={() => settingsPort().getRemoteNetworkRoute()}
        onSetRemoteNetworkRoute={(route) => settingsPort().setRemoteNetworkRoute({ route })}
        onListAccountSessions={auth.listAccountSessions}
        onRevokeAccountSession={auth.revokeAccountSession}
        onSignOut={platform.landingPreview ? undefined : auth.logoutCentralAccount}
        billingApi={appPort().billing}
        licenseApi={appPort().license}
        onContactUs={() => void appPort().openExternal("hosted-server-contact")}
        hostedServersApi={appPort().hostedServers}
        onAddHostedServer={() => {
          setAppSettingsOpen(false);
          setAddServerOpen(true, "settings_billing");
        }}
        codexLiveAccess={codexLiveAccess()}
        onConnectCodex={() => {
          setAppSettingsOpen(false);
          openServerSettings(LOCAL_SERVER_ID, null, "providers");
        }}
        onTestNotification={sendTestNotification}
        onOpenNotificationSettings={openNotificationSettings}
        onSetServerNotificationLevel={setServerNotificationLevel}
        onSetServerMuted={setServerMuted}
        notificationFocusRequest={notificationFocusRequest()}
        restoreFocusTarget={appSettingsRestoreTarget()}
        openTab={appSettingsTab()}
        mobileSignInRequest={mobileSignInRequest()}
        onMobileSignInRequestHandled={clearMobileSignInRequest}
        hostedServerDeleteRequest={hostedServerDeleteRequest()}
      />
    </Loading>
  );
}

/**
 * Global Search, which is also the scoped search and the new session picker, merges every machine in "All machines" view, with the
 * last known agents of a machine that is offline or reconnects. A pick on another server switches
 * first and starts the draft there. An explicit single-machine scope keeps the picker on it.
 */
function WorkspacePickers() {
  const { activeServerId } = useServers();
  const { agentList, userHiddenAgentIds, activeAgentId } = useAgents();
  const { sidebarLayout, pinnedSidebarItems } = useSidebar();
  const allMachines = useAllMachines();
  const machineAgents = useOpenMachineAgent();
  // In sidebar order, so that ⌘1-9 opens the agents the user put at the top.
  const activeMachineAgents = createMemo(() =>
    sidebarAgentOrder(agentList(), {
      layout: sidebarLayout(),
      pinnedItems: pinnedSidebarItems(),
      hiddenAgentIds: userHiddenAgentIds(),
    }),
  );
  const allMachinesSearch = createMemo(() => {
    if (!allMachines.active()) return undefined;
    const hidden = userHiddenAgentIds();
    return mergeAllMachinesSidebar({
      // A server that is offline or reconnects keeps its last known agents in search.
      sources: allMachines.searchSources({
        serverId: activeServerId(),
        agents: agentList().filter((agent) => !hidden.has(agent.id)),
        agentStates: {},
        agentMoods: {},
        layout: sidebarLayout(),
      }),
      activeServerId: activeServerId(),
      filter: allMachines.filter(),
      sectionOrder: allMachines.sectionOrder(),
    });
  });
  const searchAgents = createMemo(() => {
    const merged = allMachinesSearch();
    return merged ? allMachinesSearchAgents(merged) : activeMachineAgents();
  });
  const {
    globalSearchOpen,
    globalSearchMode,
    searchGlobalMessages,
    setGlobalSearchVisibility,
    selectAgent,
    selectGlobalSearchMessage,
  } = useNavigation();
  const sources = useGlobalSearchSources(globalSearchOpen);
  const platform = usePlatform();
  const tasks = useAgentTasks();
  const threads = useAgentThreads();
  const { t } = useText();
  const channels = useChannels();
  const layout = useLayout();
  const pickerWindowPage = useWindowPage();
  const { activeDirectMember } = useDirectMessages();
  // The agent's chat fills the middle pane, as the shell decides: not a channel, a person, routines or Tasks.
  const agentChatOpen = () =>
    pickerWindowPage.page() !== "tasks" &&
    channels.state.selectedId === null &&
    !activeDirectMember() &&
    layout.sidebarView() !== "routines";
  // ⌘N starts a new chat with the open agent. With no agent chat open, such as in a channel, it opens the agent picker.
  onSettled(() =>
    onShortcutCommand("newInstance", () => {
      if (platform.chatWindow || !tasks.available()) return false;
      const agentId = agentChatOpen() ? activeAgentId() : undefined;
      if (agentId && selectAgent(agentId)) {
        setGlobalSearchVisibility(false);
        threads.startNew(agentId);
        return true;
      }
      setGlobalSearchVisibility(true, "newSession");
      return true;
    }),
  );
  // ⌘⇧O always asks which agent the new chat is for, also with an agent chat open.
  onSettled(() =>
    onShortcutCommand("pickChatAgent", () => {
      if (platform.chatWindow || !tasks.available()) return false;
      setGlobalSearchVisibility(true, "newSession");
      return true;
    }),
  );
  const activity = createThreadActivity();
  // The chats that this window opened, the newest first, so ⌘K then Enter goes back to the one before.
  const [visitedSessions, setVisitedSessions] = createSignal<string[]>([]);
  const openSession = createMemo(() => {
    // A page such as Library covers the chat, so ⌘K then Enter goes back to it.
    const agentId = pickerWindowPage.page() === "agents" && agentChatOpen() ? activeAgentId() : undefined;
    return agentId ? sessionKey({ agentId, id: threads.activeId(agentId) ?? MAIN_THREAD_ID }) : undefined;
  });
  createEffect(
    () => openSession(),
    (key) => {
      if (key) setVisitedSessions((previous) => [key, ...previous.filter((entry) => entry !== key)].slice(0, 50));
    },
  );
  function sessionStatus(agentId: string, sessionId: string): SearchPaletteStatus | undefined {
    const main = sessionId === MAIN_THREAD_ID;
    const { kind } = activity.threadStatus(agentId, sessionId);
    if (kind === "waiting" || kind === "working") return kind;
    const task = main ? undefined : tasks.snapshot(agentId)?.tasks.find((entry) => entry.id === sessionId);
    const unread = main ? activity.mainChat(agentId).unread : task ? tasks.unreadCount(task) : 0;
    return unread > 0 ? "unread" : undefined;
  }
  // Only the bots of the open server have sessions here, so another server's row has none.
  const searchSessions = createMemo(() => {
    if (!globalSearchOpen()) return undefined;
    const hidden = userHiddenAgentIds();
    return paletteSessions({
      agents: agentList()
        .filter((agent) => !hidden.has(agent.id))
        .map((agent) => ({ ...agent, updatedAt: mainMessageTime(activeServerId(), agent.id) ?? "" })),
      tasks,
      hidden: threads.hidden(),
      mainTitle: t("conversation.sessions.main"),
      status: sessionStatus,
    });
  });
  // The lists of side threads load one agent at a time, so the palette asks for them when it opens.
  function loadSessions(agentIds: string[]): void {
    if (!tasks.available()) return;
    const own = new Set(agentList().map((agent) => agent.id));
    tasks.loadTasksInBackground(agentIds.filter((id) => own.has(id)));
  }

  function openSearchSession(agentId: string, sessionId: string): void {
    // The Routines view covers the chat.
    layout.setSidebarView("agents");
    selectAgent(agentId, sessionId);
  }

  function openSearchAgent(id: string): void {
    layout.setSidebarView("agents");
    const ref = allMachinesSearch()?.agentServers.get(id);
    if (ref) {
      void machineAgents.openAgent(ref.serverId, ref.agentId);
      return;
    }
    selectAgent(id);
  }

  const { setPendingAgentDraft } = useServerSwitch();

  function openNewSession(rowId: string): void {
    layout.setSidebarView("agents");
    const target = machineAgentTarget({
      merged: allMachinesSearch(),
      rowId,
      activeServerId: activeServerId(),
    });
    if (target.serverId === activeServerId()) {
      if (platform.chatWindow && platform.chatWindow.agentId !== target.agentId) {
        threads.requestSearchDraft(target.agentId);
        selectAgent(target.agentId);
      } else if (selectAgent(target.agentId)) threads.startSearchDraft(target.agentId);
      return;
    }
    void machineAgents.switchTo(target.serverId).then((switched) => {
      if (switched) setPendingAgentDraft(target);
    });
  }

  return (
    <GlobalSearchOverlay
      open={globalSearchOpen()}
      mode={globalSearchMode()}
      scopeAgentId={activeAgentId()}
      agents={searchAgents()}
      sessions={searchSessions()}
      visitedSessions={visitedSessions()}
      openSession={openSession()}
      channels={sources.channels()}
      routines={sources.routines()}
      routinesLoading={sources.routinesLoading()}
      actions={sources.actions()}
      onSearchMessages={searchGlobalMessages}
      onSearchFiles={sources.searchFiles()}
      onOpenChange={setGlobalSearchVisibility}
      onSelectAgent={openSearchAgent}
      onSelectSession={openSearchSession}
      onNewSession={tasks.available() ? openNewSession : undefined}
      onNewBot={() => runShortcutCommand("newChat")}
      onOpenSessions={loadSessions}
      onSelectChannel={sources.openChannel}
      onSelectMessage={selectGlobalSearchMessage}
      onSelectRoutine={sources.selectRoutine}
    />
  );
}

/**
 * The remote-desktop takeover. Keyed on the server so that connecting to a
 * different one rebuilds the viewer instead of repainting the previous
 * machine's last frame into it.
 */
function RemoteDesktop() {
  const platform = usePlatform();
  const {
    remoteDesktopWorkspaceServer,
    remoteDesktopWorkspaceVisible,
    remoteDesktopWorkspaceSession,
    remoteDesktopConnectingServerId,
    remoteDesktopConnectionError,
    remoteDesktopConnectionErrorCode,
    hideRemoteDesktopWorkspace,
    reportRemoteDesktopViewerFailed,
    disconnectRemoteDesktopWorkspace,
    retryRemoteDesktopWorkspace,
    selectRemoteDesktopDisplay,
  } = useRemoteDesktop();

  return (
    // Keyed by id: each server list update is a new object, and a new viewer frame cannot reuse the one-time grant.
    <Show when={!platform.landingPreview && remoteDesktopWorkspaceServer()?.id} keyed>
      <Show when={remoteDesktopWorkspaceServer()}>
        {(server) => (
          <Loading>
            <RemoteDesktopWorkspace
              visible={remoteDesktopWorkspaceVisible()}
              platform={platform.appInfo()?.platform ?? "darwin"}
              server={server()}
              session={remoteDesktopWorkspaceSession()}
              connecting={remoteDesktopConnectingServerId() === server().id}
              connectionError={remoteDesktopConnectionError()}
              connectionErrorCode={remoteDesktopConnectionErrorCode()}
              onHide={hideRemoteDesktopWorkspace}
              onViewerState={(state) => reportRemoteDesktopViewerFailed(state === "error")}
              onDisconnect={() => disconnectRemoteDesktopWorkspace()}
              onRetry={retryRemoteDesktopWorkspace}
              onSelectDisplay={selectRemoteDesktopDisplay}
            />
          </Loading>
        )}
      </Show>
    </Show>
  );
}
