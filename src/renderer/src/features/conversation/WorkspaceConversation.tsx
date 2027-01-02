import { type AgentProviderId, isKeyOnlyProvider, isKnownAgentProvider } from "@pokebots/contracts/agent-providers";
import {
  type AgentModelChoice,
  agentPermissionLevel,
  agentPermissionUpdate,
  type CentralAuthUser,
  DEFAULT_AGENT_ACCESS,
  isIndefiniteSnooze,
  sameAgentModelChoice,
  type ThreadSnoozePreset,
  threadSnoozeUntil,
  type UpdateAgentAdminSettingsInput,
  type UpdateAgentInput,
} from "@pokebots/contracts/ipc";
import { BROWSER_PROFILES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { CONVERSATION_UNREAD_FROM_CAPABILITY } from "@pokebots/contracts/team-protocol/conversation-unread-from-v1";
import { TEAM_MESSAGE_CLIENT_ID_CAPABILITY } from "@pokebots/contracts/team-protocol/current";
import { MESSAGE_DELETE_CAPABILITY } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { THREAD_MESSAGE_SEARCH_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-message-search-v1";
import { THREAD_SETTLEMENT_ARCHIVED_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-archived-v1";
import { THREAD_SETTLEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { toast } from "@pokebots/ui";
import type { AgentMessage } from "@pokebots/ui/data";
import { isConnectorId } from "@pokebots/ui/features/connectors/connectors";
import type { UsageLimitAskCardProps } from "@pokebots/ui/features/conversation/BackupModels";
import { unloadedHistory } from "@pokebots/ui/features/conversation/ChatScrollRail";
import type { ConversationHeaderSnooze } from "@pokebots/ui/features/conversation/ConversationHeader";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { sidebarAgentWaits } from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import { SNOOZE_PRESET_LABELS } from "@pokebots/ui/features/sidebar/sidebar-snooze";
import {
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsnoozePatch,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo } from "solid-js";
import { appPort } from "../../app-port";
import { ProviderSignInDialogs } from "../../components/ProviderSignInDialogs";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useProviders } from "../../providers";
import { quitShortcutHintShown } from "../../quit-shortcut-hint";
import { createScopeGuard } from "../../scope-lifetime";
import { useTurns } from "../../turns";
import { turnsPort } from "../../turns-port";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { agentThreadSettlement, conversationThreads, createChatVisits } from "../agent-threads/conversation-threads";
import { openIndependent } from "../agent-threads/IndependentAccess";
import { createThreadActivity } from "../agent-threads/thread-activity";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { agentTakeoverTabIds, agentThreadAttention } from "../agents/agent-thread-attention";
import { useAgents } from "../agents/agents-context";
import { agentsPort } from "../agents/agents-port";
import { withHostAccountUsage } from "../agents/host-provider-accounts";
import { createRemoteAgentAdmin, updateRemoteAgent } from "../agents/remote-agent-admin";
import { useBrowserTabs } from "../browser/browser-context";
import { useChannels } from "../channels/channels-context";
import { useConnectors } from "../connectors/connectors-context";
import { useCustomAgents } from "../custom-agents/custom-agents-context";
import { useCustomProviders } from "../custom-providers/custom-providers-context";
import { copyEntityLink } from "../links/copy-entity-link";
import { quickChatPort } from "../quick-chat/quick-chat-port";
import { createQuickChatSettings } from "../quick-chat/quick-chat-settings";
import { useRemoteDesktop } from "../remote-desktop/remote-desktop-context";
import { serverAcceptsSends, serverHoldsSends } from "../servers/machines-store";
import { useServerActions } from "../servers/server-actions";
import {
  remoteMcpSignIn,
  serverAnswersCapabilities,
  serverCanAdminister,
  serverSupportsCapability,
} from "../servers/server-capabilities";
import { createServerResponseStyle } from "../servers/server-personality";
import { useServerScope } from "../servers/server-scope";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { serversPort } from "../servers/servers-port";
import { appSettingLinkTarget } from "../settings/setting-link-targets";
import { useSettings } from "../settings/settings-context";
import { settingsTabShown } from "../settings/settings-tabs";
import { createActiveThreadPreferences } from "../sidebar/sidebar-active-threads";
import { sidebarPort } from "../sidebar/sidebar-port";
import { createServerThreadSettlement } from "../sidebar/sidebar-thread-settlement";
import { isReaderAuthor } from "../team/reader-identity";
import { usePresence } from "../team/team-context";
import { useUsage } from "../usage/usage-context";
import { isAdditionalWindow } from "../window/chat-window";
import { useWindowPage } from "../window/window-page-context";
import { backgroundWorkKey } from "./background-work-key";
import { Conversation } from "./Conversation";
import { computerLiveViewOpener, openWithShell } from "./computer-live-view-opener";
import { useConversation } from "./conversation-context";
import { useConversationController } from "./conversation-controller-context";
import { messagePromptRequestKey, promptRequestKey } from "./conversation-keys";
import { conversationLineage } from "./conversation-lineage";
import type { ConversationThreads } from "./conversation-types";
import {
  createAgentMessageDeleteAccess,
  desktopAgentMessageDeleteAccess,
  readerCanDeleteMessage,
} from "./message-delete-access";
import { trackUsageLimitShown, usageLimitAskFrom } from "./usage-limit-ask";

/**
 * The transcript of the active Agent, with everything the composer needs to send
 * to it. The widest pane by props because `Conversation` is where the browser,
 * the queue, prompts, approvals and search all surface, and each of those is a
 * domain of its own.
 *
 * Everything here is a projection of the active Agent, so the whole component
 * reads `activeAgent()` and hands `Conversation` the slice for that id. It stays
 * mounted across an Agent change on purpose - `Conversation` owns the scroll and
 * composer state that survives one - which is why the id is read per prop
 * rather than captured once.
 */

export function WorkspaceConversation(props: {
  account: () => CentralAuthUser;
  historyLoading: boolean;
  onRetryHistory: () => void;
}) {
  const scopeIsCurrent = createScopeGuard();
  const serverScope = useServerScope();
  const platform = usePlatform();
  const connectors = useConnectors();
  const { servers, serversLoaded, activeServer, activeServerId, activeServerSupportsCapability, joinServerOpen } =
    useServers();
  const { select: selectServer } = useServerActions();
  const { serverSettingsOpen, openServerSettings } = useServerSettings();
  const {
    appSettingsOpen,
    skillsMarketplaceOpen,
    setSkillsMarketplaceOpen,
    mcpSignIns,
    refreshMcpSignIns,
    setPendingPluginSlug,
    pendingAppConnect,
    setPendingAppConnect,
    setPendingPluginConnect,
    agentAutoApproves,
    generalSettings,
    openNotificationLevels,
    openAppSettingRow,
  } = useSettings();
  const {
    providerRuntimeStatuses,
    providerRuntimeDownloadsAvailable,
    downloadProviderRuntime,
    cancelProviderRuntimeDownload,
    providerAdminServerId,
    providerAccounts,
    connection,
    activeCustomProviders,
  } = useProviders();
  /**
   * The composer's sign-ins: Connect, and the code from the ⋯ menu. The dialog shows here only while
   * this surface started it: Settings shows its own for the sign-ins it starts.
   */
  const connectFromComposer = async (provider: AgentProviderId) => {
    // A key-only provider, such as Inception, signs in only with a key, which the server's Providers
    // settings take.
    const server = activeServer();
    if (isKeyOnlyProvider(provider) && server) openServerSettings(server.id, null, "providers");
    else await connection.connect(provider, "composer");
  };
  const signInWithCode = (provider: AgentProviderId) => connection.alternative(provider, "composer");
  const signInAccount = (provider: AgentProviderId, accountId: string) =>
    providerAccounts()?.connect(provider, accountId, "composer");
  const responseStyle = createServerResponseStyle(activeServer, window.pokebots.hostAdmin);
  const { customAgents } = useCustomAgents();
  const localEndpoints = useCustomProviders();
  const {
    agentStatus,
    hostAccountLimits,
    agentList,
    agentListConnecting,
    activeAgent,
    ownsAgent,
    userPausedAgentIds,
    modelOptions,
    settingsRequest,
    updateAgent,
    setAgentAvatar,
  } = useAgents();
  const {
    contextStates,
    threadContextStates,
    activeQueue,
    activeWaits,
    activeRoutineIds,
    activeRoutines,
    pendingPrompts,
    approvals,
    approvalOfThread,
    activeTurns,
    turnProgress,
    turnStepLines,
    answerPrompt,
    respondToApproval,
    respondToApprovalRequest,
    respondToBrowserTakeover,
    cancelQueuedMessage,
    cancelWait,
    steerQueuedMessage,
    sendQueuedMessageNow,
    updateQueuedMessage,
    reorderQueue,
    stopActiveTurn,
    stoppableSubagentTurn,
    backgroundWork,
    usageLimits,
    usageLimitedModels,
    waitedUsageLimits,
    setWaitedUsageLimits,
    failedModels,
    queues,
    queueWaits,
    steerWaits,
    sendSteerNow,
  } = useTurns();
  const {
    activeMessages,
    conversations,
    savedChat,
    forgetSavedChat,
    sendMessage,
    markAgentMessagesRead,
    markAgentMessagesUnread,
    deleteAgentMessage,
    messagePins,
    loadOlderAgentMessages,
    loadLatestAgentMessages,
    searchAgentMessages,
    searchAgentThreadMessages,
    setTeamTyping,
    presentPromptResolution,
  } = useConversation();
  const {
    browserTabs,
    activeBrowserTabId,
    browserVisibilitySuspended,
    browserControlState,
    activateBrowserTab,
    closeBrowserTab,
  } = useBrowserTabs();
  const { activeRemoteDesktopSession, remoteDesktopWorkspaceVisible, openRemoteDesktopWorkspace } = useRemoteDesktop();
  /** A joined host's workspace or open conversation is still loading, so the composer says "Connecting…". */
  const remoteLoading = () =>
    activeServer()?.kind === "remote" && (!serverScope.loaded() || !conversations[activeAgent()?.id ?? ""]?.loaded);
  /**
   * A named function, not a ternary in the prop: a ternary prop makes a memo on each read, and the Effort select
   * of a model picker reads this status in an effect callback, where a new memo halts the renderer.
   * While the server loads, a known good status shows as "starting", so the controls that need the host stay off.
   * A known stop or block stays visible: the host said it, and a reconnect does not change it.
   */
  const panelAgentStatus = () => {
    const status = agentStatus();
    return remoteLoading() && status.phase !== "blocked" && status.phase !== "stopped"
      ? { ...status, phase: "starting" as const }
      : status;
  };
  /**
   * Send may take a message now and hand it to the outbox: the server is not ready, but it can come back.
   * Once the host has answered, a "starting" status is its own word and Send waits for "ready".
   */
  const sendsWaitForHost = () => {
    const server = activeServer();
    if (!server || !serverHoldsSends(server)) return false;
    // The host answers, but its agent status is late: nothing says that the agent cannot take a message.
    if (serverScope.connection.statusPending) return true;
    if (!remoteLoading()) return false;
    const hostAnswered = server.state === "online" && serverScope.loaded();
    return !hostAnswered || agentStatus().phase === "ready";
  };
  /** The saved copy that the open chat shows until its live page comes. */
  const activeSavedChat = () => savedChat(activeAgent()?.id ?? "");
  const usage = useUsage();
  const windowPage = useWindowPage();
  // The composer never asks for usage itself. It reads the dock's reading, which is scoped to the
  // active agent's provider and model and cleared on a switch, because a second request would hit
  // the provider's rate-limit endpoint for a card the user may never see.
  const auth = useAuth();
  const { teamPresence, readerMemberId } = usePresence();
  const { selectAgent, openAgentThread, openAgentMessage, messageFocusRequest, globalSearchOpen } = useNavigation();
  const channels = useChannels();
  const conversationController = useConversationController();
  // A message for a server that is not connected waits for it, and goes out when it connects again.
  createEffect(
    () =>
      servers().map((server) => ({
        id: server.id,
        ready: serverAcceptsSends(server),
        retrySafe:
          server.kind !== "remote" ||
          Boolean(server.compatibility?.capabilities.includes(TEAM_MESSAGE_CLIENT_ID_CAPABILITY)),
      })),
    (states) => conversationController.pendingSends.syncServers(states),
  );
  /** The open channels, for "Send to channel" on a message. The text waits in the channel's composer. */
  const sendToChannel = () => {
    if (!channels.supported()) return;
    const open = channels.state.channels.filter((channel) => !channel.archived);
    if (open.length === 0) return;
    return {
      channels: open.map((channel) => ({ id: channel.id, name: channel.name })),
      onSend: (channelId: string, text: string) => {
        conversationController.appendChannelText({ serverId: activeServer()?.id ?? "local", channelId }, text);
        void channels.open(channelId);
      },
    };
  };

  // The waits of the agents that this agent asked, by the same rules as the sidebar's "Needs you".
  const agentWaits = createMemo(() =>
    sidebarAgentWaits({
      agentIds: agentList().map((agent) => agent.id),
      ...agentThreadAttention({ agents: agentList(), pendingPrompts: pendingPrompts(), approvals: approvals() }),
      usageLimits: usageLimits(),
    }),
  );
  /** The browser takeovers that wait on the server. */
  const pendingTakeovers = createMemo(() =>
    Object.values(pendingPrompts()).flatMap((event) =>
      event?.type === "browser-takeover-requested" ? [event.request] : [],
    ),
  );
  const agentTakeoverTabs = createMemo(() => agentTakeoverTabIds(agentList(), pendingTakeovers()));

  const activeApproval = createMemo(() => {
    const agent = activeAgent();
    return agent ? approvalOfThread(agent.id, agent.threadId) : undefined;
  });

  /**
   * Access and auto-approve of a joined server's agent, read from its host. Null for this
   * computer's agents, for a member, and for a host without `agent-admin-v1`.
   */
  const remoteAgentAdmin = createRemoteAgentAdmin(() => {
    const server = activeServer();
    const agent = activeAgent();
    return server && agent && ownsAgent(agent.id, server.id) ? { server, agentId: agent.id } : null;
  });
  const remoteAgentSettings = remoteAgentAdmin.settings;

  /** A new chat with the active agent, on this computer or on a host that serves `context-reset-v1`. */
  const clearActiveAgentContext = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "context-reset-v1")) return undefined;
    return async () => {
      await turnsPort().agent.clearContext(agent.id, server.id);
      forgetSavedChat(agent.id);
    };
  });

  /** This computer, an owner or admin, or a member with manage access to the agent. */
  const deletesAnyAgentMessage = createAgentMessageDeleteAccess(desktopAgentMessageDeleteAccess(activeServer));

  /**
   * "Delete history" of the active agent's own chat: on this computer, or on a host that serves
   * `chat-history-v1`, for a reader who can delete any message of the chat.
   */
  const deleteActiveAgentHistory = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "chat-history-v1")) return undefined;
    if (!deletesAnyAgentMessage(agent.id)) return undefined;
    return async () => {
      await turnsPort().agent.deleteHistory(agent.id, server.id);
      forgetSavedChat(agent.id);
      // A window around a search result keeps the messages that an empty snapshot does not name, so
      // the chat reads its latest page again.
      await loadLatestAgentMessages(agent.id);
    };
  });

  /** "Compact now", on this computer or on a host that serves `context-compact-v1`. */
  const compactActiveAgentContext = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "context-compact-v1")) return undefined;
    return () => turnsPort().agent.compactContext(agent.id, server.id);
  });

  /** As `compactActiveAgentContext`, for one side thread of the active agent. */
  const compactTaskContext = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "context-compact-v1")) return undefined;
    return (taskId: string) => turnsPort().agent.compactTaskContext({ agentId: agent.id, taskId }, server.id);
  });

  /** The Team API agent summary has no access, so a joined server's agent shows the host's answer. */
  const quickChatSettings = createQuickChatSettings();
  /* Quick Chat takes its agents from the main window, so only that window opens it with an agent. */
  const pointAndChat = createMemo(() => {
    const settings = quickChatSettings();
    const agentId = activeAgent()?.id;
    if (!settings?.supported || !settings.preference.enabled || settings.picker !== "ready") return undefined;
    if (!agentId || isAdditionalWindow()) return undefined;
    const serverId = activeServerId();
    return () => void quickChatPort().open({ agent: { serverId, agentId }, point: true });
  });
  const conversationAgent = createMemo(() => {
    const agent = activeAgent();
    const settings = remoteAgentSettings();
    const automation = remoteAgentAdmin.automation();
    const busyMessageMode = remoteAgentAdmin.busyMessageMode();
    const backupModels = remoteAgentAdmin.backupModels();
    const usageLimitReturn = remoteAgentAdmin.usageLimitReturn();
    const quickAcknowledgement = remoteAgentAdmin.quickAcknowledgement();
    const fastMode = remoteAgentAdmin.fastMode();
    const ultrafast = remoteAgentAdmin.ultrafast();
    const computerUse = remoteAgentAdmin.computerUse();
    const allowNewChat = remoteAgentAdmin.allowNewChat();
    return agent
      ? {
          ...agent,
          ...(settings ? { access: settings.access } : {}),
          ...(activeServer()?.kind === "remote" && automation !== undefined ? { allowAutomation: automation } : {}),
          ...(activeServer()?.kind === "remote" && busyMessageMode ? { busyMessageMode } : {}),
          ...(activeServer()?.kind === "remote" && backupModels ? { backupModels } : {}),
          ...(activeServer()?.kind === "remote" && usageLimitReturn ? { usageLimitReturn } : {}),
          ...(activeServer()?.kind === "remote" && quickAcknowledgement !== undefined ? { quickAcknowledgement } : {}),
          ...(activeServer()?.kind === "remote" && typeof fastMode === "boolean" ? { fastMode, ultrafast } : {}),
          ...(activeServer()?.kind === "remote" && computerUse !== undefined ? { computerUse } : {}),
          ...(activeServer()?.kind === "remote" && allowNewChat !== undefined ? { allowNewChat } : {}),
        }
      : agent;
  });
  /**
   * Who may change an agent's Permissions level: this computer for its own agents, and an owner or
   * admin of a joined server whose host has answered. The level belongs to the computer that runs
   * the agent, so a remote change is written on that host.
   */
  const permissionsEditable = () => activeServer()?.kind === "local" || remoteAgentSettings() !== null;

  /** The agent is named by the caller, because an approval card can outlive a switch to another agent. */
  async function writeAgentPermissions(input: UpdateAgentAdminSettingsInput): Promise<void> {
    if (!ownsAgent(input.agentId)) throw new Error(t("server.settings.unavailable"));
    if (activeServer()?.kind === "local") await agentsPort().agent.updateAgentAdminSettings(input, "local");
    else await remoteAgentAdmin.update(input);
  }

  /** Read from the local preference, or from the host. Unknown until a host answers. */
  const activeAgentAutoApproves = () =>
    activeServer()?.kind === "local" ? agentAutoApproves(activeAgent()?.id ?? "") : remoteAgentAdmin.autoApproves();

  /**
   * "Always allow" moves an agent at Ask first to Full access. Other levels have nothing to move to. The
   * approval card of the agent's own chat and the one of its open side thread use the same rule.
   */
  const alwaysAllowFor = (approval: { requestId: string | number } | undefined) => {
    const agent = conversationAgent();
    const autoApprove = activeAgentAutoApproves();
    if (!agent || !approval || !permissionsEditable() || autoApprove === undefined) return undefined;
    const access = agent.access ?? DEFAULT_AGENT_ACCESS;
    if (agentPermissionLevel({ access, autoApprove }) !== "ask") return undefined;
    // This card is answered first: the grant answers every card that still waits, so an answer sent
    // after it would find this one gone.
    return async () => {
      if (!(await respondToApprovalRequest(agent.id, approval.requestId, "accept"))) return false;
      if (!scopeIsCurrent()) return true;
      await writeAgentPermissions(agentPermissionUpdate(agent.id, "full"));
      return true;
    };
  };
  const alwaysAllowApproval = createMemo(() => alwaysAllowFor(activeApproval()));

  /** Whether this window runs the sign-in of the agent's provider: on this computer, or on a server it administers. */
  const composerSignIn = () => {
    const provider = conversationAgent()?.provider;
    return provider !== undefined && isKnownAgentProvider(provider) && connection.connectKind(provider) !== null;
  };
  /** Whether the composer offers the code sign-in for the agent's provider, when its Connect is slow or fails. */
  const composerCodeSignIn = () => {
    const provider = conversationAgent()?.provider;
    return (
      composerSignIn() &&
      provider !== undefined &&
      isKnownAgentProvider(provider) &&
      (connection.alternativeKind(provider) === "code" ||
        (provider === "codex" && connection.alternativeKind(provider) === "address"))
    );
  };

  /** Access of a joined server's agent goes to its host; every other field keeps the Team API route. */
  async function updateConversationAgent(agentId: string, updates: Omit<UpdateAgentInput, "agentId">): Promise<void> {
    if (!ownsAgent(agentId)) throw new Error(t("server.settings.unavailable"));
    if (activeServer()?.kind === "local") return updateAgent(agentId, updates);
    await updateRemoteAgent(remoteAgentAdmin, { agentId, ...updates }, ({ agentId: id, ...rest }) =>
      updateAgent(id, rest),
    );
  }

  /**
   * Provider downloads run on the computer the agents run on: this one, or a host the account
   * administers over `providers-v1`.
   */
  const providerDownloads = createMemo(
    () =>
      (activeServer()?.kind === "local" || providerAdminServerId() !== undefined) &&
      providerRuntimeDownloadsAvailable(),
  );
  /** Custom endpoints are added in the Providers section that this computer, or an administered host, shows. */
  const manageProviders = createMemo(() => activeServer()?.kind === "local" || providerAdminServerId() !== undefined);
  const openProviderSettings = (trigger: HTMLElement) => {
    const server = activeServer();
    if (server) openServerSettings(server.id, trigger, "providers");
  };
  /** The named browser profiles live on the computer that runs the agents: this one, or a host an admin manages. */
  const manageBrowserProfiles = createMemo(() => serverCanAdminister(activeServer(), BROWSER_PROFILES_CAPABILITY));
  const openBrowserProfileSettings = (trigger: HTMLElement) => {
    const server = activeServer();
    if (server) openServerSettings(server.id, trigger, "browser-profiles");
  };
  /** The browser sign-in opens on this computer, so it stays local. */
  const localProviderDownloads = createMemo(
    () => activeServer()?.kind === "local" && providerRuntimeDownloadsAvailable(),
  );

  /** Whether a usage limit holds this model and account now. */
  const usageLimited = (choice: AgentModelChoice) =>
    usageLimitedModels().some((limited) => sameAgentModelChoice(limited, choice));
  /** Whether a provider error holds this model and account now, so that a switch passes over it. */
  const providerFailed = (choice: AgentModelChoice) =>
    failedModels().some((failed) => sameAgentModelChoice(failed, choice));

  /** Whether the reader is the sender `senderId`: a member on a joined server, or anyone on this computer. */
  const isOwnSender = (senderId: string) => {
    const state = auth.centralAuth();
    return isReaderAuthor(senderId, {
      memberId: readerMemberId(),
      accountUserId: state.status === "signed_in" ? state.user.id : null,
      onOwnComputer: activeServer()?.kind === "local",
    });
  };
  /** The host deletes messages only with `message-delete-v1`. This computer always can. */
  const messageDeleteSupported = () => activeServerSupportsCapability(MESSAGE_DELETE_CAPABILITY);
  /** Whether the reader may delete `message` in the active agent's chat or side threads. */
  const canDeleteAgentMessage = (message: AgentMessage) =>
    readerCanDeleteMessage(message, {
      deleteAny: deletesAnyAgentMessage(activeAgent()?.id),
      isOwnSender,
    });
  const deleteActiveAgentMessage = (messageId: string) => {
    const agentId = activeAgent()?.id;
    return agentId ? deleteAgentMessage(agentId, messageId) : Promise.resolve();
  };
  /** The Delete action of the active agent's chat. A host without `message-delete-v1` has none. */
  const deleteMessageAction = () => (messageDeleteSupported() ? deleteActiveAgentMessage : undefined);
  /** Pin and Unpin of the active server. A host without `message-pins-v1` has none; this computer always has. */
  const messagePinsAction = () => (activeServerSupportsCapability(MESSAGE_PINS_CAPABILITY) ? messagePins : undefined);
  /** An older host does not name the thread of a search result, so its `@` list finds thread titles only. */
  const searchThreadsAction = () =>
    activeServerSupportsCapability(THREAD_MESSAGE_SEARCH_CAPABILITY) ? searchActiveAgentThreads : undefined;
  function searchActiveAgentThreads(query: string) {
    const agentId = activeAgent()?.id;
    return agentId ? searchAgentThreadMessages(agentId, query) : Promise.resolve([]);
  }
  const { t } = useText();
  const agentTasks = useAgentTasks();
  const agentThreads = useAgentThreads();
  const threadActivity = createThreadActivity();
  const settlementServer = (serverId?: string) => serverId ?? activeServerId();
  /**
   * The settle state that the sidebar shows, from the same window store. The sidebar of the main window
   * reads it; a chat window has no sidebar, so it reads it here.
   */
  const threadSettlement = createServerThreadSettlement({
    supported: (serverId) =>
      (serverId === undefined || serverId === settlementServer()) &&
      activeServerSupportsCapability(THREAD_SETTLEMENT_CAPABILITY),
    unanswered: () => {
      const server = activeServer();
      return server !== undefined && !serverAnswersCapabilities(server);
    },
    server: settlementServer,
    servers: () => (platform.chatWindow ? [settlementServer()] : []),
    connection: () => activeServer()?.connectionSequence,
    scope: settlementServer,
    read: (serverId) => sidebarPort().agent.getThreadSettlement(settlementServer(serverId)),
    update: (serverId, input) => sidebarPort().agent.updateThreadSettlement(input, settlementServer(serverId)),
    seed: (serverId, input) => sidebarPort().agent.seedThreadSettlement(input, settlementServer(serverId)),
  });
  const headerPreferences = createActiveThreadPreferences(settlementServer, threadSettlement);
  /** The active agent's threads. A host without side threads shows only the agent's own chat. */
  const threads = createMemo((): ConversationThreads | undefined => {
    const agent = activeAgent();
    if (!agent || !agentTasks.available()) return undefined;
    return conversationThreads({
      drafts: conversationController.threadDrafts(),
      // Read when a list shows, after the visits below exist.
      visits: { visits: (scope) => chatVisits.visits(scope) },
      serverId: activeServerId(),
      reconnecting:
        activeServer()?.kind === "remote" &&
        (!serverScope.loaded() || activeServer()?.hostRestart?.state === "restarting"),
      onOpenIndependent: openIndependent,
      // The agent's own `updatedAt` also moves for its side threads and settings; the chat's last message is its real activity.
      agent: {
        id: agent.id,
        updatedAt: conversations[agent.id]?.messages.at(-1)?.createdAt ?? agent.updatedAt ?? agent.time,
      },
      tasks: agentTasks,
      tabs: agentThreads,
      approvals: approvals(),
      prompts: Object.values(pendingPrompts()).filter((event) => event?.type === "prompt"),
      takeovers: pendingTakeovers(),
      raisedWaits: threadActivity.raised,
      newThreadTitle: t("conversation.chats.new"),
      mainTitle: t("conversation.sessions.main"),
      mainChat: () => threadActivity.mainChat(agent.id),
      onRespondApproval: (approval, decision, options) =>
        respondToApprovalRequest(approval.agentId, approval.requestId, decision, options),
      contextStates: threadContextStates,
      onCompactContext: compactTaskContext(),
      onOpenMainMessage: (messageId) => openAgentMessage(agent.id, messageId),
      onCopyLink: (id) =>
        copyEntityLink({
          serverId: activeServer()?.id,
          agentId: agent.id,
          sessionId: id === MAIN_THREAD_ID ? null : id,
        }),
      // A chat window shows one agent, so its new session does not move to another agent.
      draftAgents: platform.chatWindow ? undefined : { agents: agentList(), open: openAgentThread },
      // The Chats tab settles as the sidebar does, for all devices of the user.
      settlement: agentThreadSettlement(
        threadSettlement,
        undefined,
        agent.id,
        activeServerSupportsCapability(THREAD_SETTLEMENT_ARCHIVED_CAPABILITY),
      ),
    });
  });
  /** The chat that the user has open keeps its place in the Chats tab and the switcher. */
  const chatVisits = createChatVisits(() => {
    const agent = activeAgent();
    const header = threads()?.header;
    return agent && header ? { serverId: activeServerId(), agentId: agent.id, header } : undefined;
  });
  const lineage = conversationLineage({
    agent: activeAgent,
    agents: agentList,
    tasks: agentTasks,
    tabs: agentThreads,
    waits: () => ({
      approvals: approvals(),
      prompts: Object.values(pendingPrompts()).filter((event) => event?.type === "prompt"),
      takeovers: pendingTakeovers(),
    }),
    offline: () =>
      activeServer()?.kind === "remote" &&
      (activeServer()?.state !== "online" || activeServer()?.hostRestart?.state === "restarting"),
    selectAgent,
  });
  // A worker can belong to another agent. The sidebar reads those lists in the main window; a chat
  // window has no sidebar.
  createEffect(
    () => (platform.chatWindow && agentTasks.available() ? agentList().map((agent) => agent.id) : []),
    (ids) => agentTasks.loadTasksInBackground(ids),
  );
  const alwaysAllowThreadApproval = createMemo(() => alwaysAllowFor(threads()?.approval));
  /** The thread that the conversation shows: the open side thread, or the agent's own chat. */
  const openThreadId = () => threads()?.open?.threadId;
  const headerSnooze = createMemo((): ConversationHeaderSnooze | undefined => {
    const agent = activeAgent();
    if (!agent) return undefined;
    const serverId = activeServerId();
    const threadId = openThreadId() ?? MAIN_THREAD_ID;
    const pref = headerPreferences.preference(serverId, agent.id, threadId);
    const until = pref.snoozed?.until;
    const snoozedUntil = until !== undefined && (isIndefiniteSnooze(until) || until > Date.now()) ? until : undefined;
    return {
      snoozedUntil,
      onSnooze: (preset: ThreadSnoozePreset) => {
        const now = Date.now();
        const previous = headerPreferences.preference(serverId, agent.id, threadId);
        headerPreferences.update(
          serverId,
          agent.id,
          threadId,
          sidebarThreadSnoozePatch({ phase: "done", eventAt: now, unread: false }, threadSnoozeUntil(preset, now), now),
        );
        toast.success(t("sidebar.snooze.done", { preset: t(SNOOZE_PRESET_LABELS[preset]) }), {
          id: "sidebar-chat-snooze",
          action: {
            label: t("menu.undo"),
            onClick: () => {
              headerPreferences.update(serverId, agent.id, threadId, sidebarThreadUndoSettlePatch(previous));
            },
          },
        });
      },
      onUnsnooze: () => {
        headerPreferences.update(serverId, agent.id, threadId, sidebarThreadUnsnoozePatch());
      },
    };
  });
  /** The thread whose waits the conversation shows. A new thread draft has no turn, so it has none. */
  const shownThreadId = () => {
    const open = threads()?.open;
    return open === undefined ? activeAgent()?.threadId : open?.threadId;
  };
  const activeBrowserTakeover = createMemo(() => {
    const agent = activeAgent();
    const threadId = shownThreadId();
    const event = agent && threadId ? pendingPrompts()[attentionKey(agent.id, threadId)] : undefined;
    return event?.type === "browser-takeover-requested" && event.request.threadId === threadId
      ? event.request
      : undefined;
  });
  const activePrompt = createMemo(() => {
    const agent = activeAgent();
    const threadId = shownThreadId();
    const event = agent && threadId ? pendingPrompts()[attentionKey(agent.id, threadId)] : undefined;
    return event?.type === "prompt" && event.threadId === threadId ? event : undefined;
  });

  // The timeline leaves the waiting prompt's message out, so its block is read here.
  const activePromptUiBlock = createMemo(() => {
    const agent = activeAgent();
    const prompt = activePrompt();
    if (!agent || !prompt) return undefined;
    const requestKey = promptRequestKey(prompt.turnId, prompt.requestId);
    const messages =
      threads()?.open === undefined ? conversations[agent.id]?.messages : threads()?.conversation?.messages;
    return (messages ?? []).findLast((message) => messagePromptRequestKey(message) === requestKey)?.uiBlock;
  });
  /**
   * A usage limit holds the active agent's queued message. The chat asks where to send it, unless the
   * agent switches by itself to a saved backup model that is ready. The usage limits of a joined
   * server's agents come from its host (`agent-usage-limit-v1`).
   */
  const usageLimitsShown = () => serverSupportsCapability(activeServer(), "agent-usage-limit-v1");
  const usageLimitAskFor = usageLimitAskFrom({
    // On a joined server, the same levels decide Delete of any message: an owner or admin, or a member
    // with manage access to the agent.
    available: (agentId) =>
      usageLimitsShown() && (activeServer()?.kind !== "remote" || deletesAnyAgentMessage(agentId)),
    // On a joined server, only an owner or admin saves the backup models of an agent.
    rememberable: () => serverCanAdminister(activeServer(), "agent-backup-models-v1"),
    usageLimits,
    waited: waitedUsageLimits,
    wait: (agentId, resetsAt) => setWaitedUsageLimits((current) => ({ ...current, [agentId]: resetsAt })),
    modelOptions,
    providers: () => agentStatus().providers,
    limited: usageLimited,
    update: updateConversationAgent,
  });
  const usageLimitAsk = createMemo((): UsageLimitAskCardProps | undefined => {
    // A joined server's agent has its backup models from the host, when the reader can read them.
    const agent = conversationAgent();
    if (!agent || !queues()[agent.id]?.deliveries.some((delivery) => delivery.status === "queued")) return undefined;
    return usageLimitAskFor(agent);
  });
  trackUsageLimitShown(() => {
    const ask = usageLimitAsk();
    const agent = activeAgent();
    return ask && agent ? { agentId: agent.id, ask } : undefined;
  });

  return (
    <>
      <Conversation
        snooze={headerSnooze()}
        contextState={contextStates()[activeAgent()?.id ?? ""]}
        platform={platform.appInfo()?.platform}
        photoPicker={platform.appInfo()?.photoPicker === true}
        onPointAndChat={pointAndChat()}
        onOpenMarketplace={() => setSkillsMarketplaceOpen(true)}
        connectors={connectors.active}
        // Connect on a catalog plugin runs over the chat, so the person stays in it. A connector's
        // connect step is on its page, so it and the name open the app in Marketplace.
        onOpenMarketplaceApp={(request) => {
          if (request.connect && !isConnectorId(request.appId)) {
            setPendingAppConnect(request.appId);
            return;
          }
          setPendingPluginConnect(request.connect);
          setPendingPluginSlug(request.appId);
          setSkillsMarketplaceOpen(true);
        }}
        // A setting card opens Settings of this computer, also in the chat of a joined server: app settings
        // belong to this computer. A tab that this window does not show has no Open.
        appSettingOpener={(settingId) => {
          const target = appSettingLinkTarget(settingId, platform.appInfo()?.platform);
          const shown = settingsTabShown(target.tab, {
            platform: platform.appInfo()?.platform,
            chatWindow: platform.chatWindow !== null,
          });
          return shown ? () => openAppSettingRow(target.tab, target.row) : undefined;
        }}
        onOpenMcpSignIn={(() => {
          const server = activeServer();
          if (!server || (server.kind === "remote" && !remoteMcpSignIn(server))) return undefined;
          return (mcpServerId: string) => setPendingAppConnect({ serverId: server.id, mcpServerId });
        })()}
        // The cloud computer card asks main for the live view link at the press and opens it with the
        // shell. Main asks this computer's service or the joined host, which decides who may open it.
        onOpenComputerLiveView={computerLiveViewOpener(
          activeServer(),
          (machineId, serverId) => appPort().agentComputer.liveView(machineId, serverId),
          openWithShell((url) => appPort().openUrl(url)),
        )}
        onFetchComputerScreenshot={async (machineId: string) => {
          const server = activeServer();
          if (!server) return null;
          try {
            const result = await appPort().agentComputer.manage(
              { operation: "screenshot", target: machineId, size: "standard", confirm: "no" },
              server.id,
            );
            return result.screenshot ?? null;
          } catch {
            return null;
          }
        }}
        mcpSignedIn={(mcpServerId) => {
          const known = mcpSignIns();
          return known?.serverId === activeServer()?.id && known?.states[mcpServerId]?.signedIn === true;
        }}
        refreshMcpSignIns={() => refreshMcpSignIns(activeServer()?.id)}
        serverInstall={{
          get servers() {
            return servers();
          },
          get loaded() {
            return serversLoaded();
          },
          retryConnection: (serverId) => serversPort().servers.retryConnection(serverId),
          onOpenServer: selectServer,
        }}
        onOpenUsage={(trigger) => usage.openUsage(activeServer()?.id ?? "local", trigger, activeAgent()?.id)}
        agentStatus={panelAgentStatus()}
        agentsConnecting={agentListConnecting() || (remoteLoading() && activeServer()?.state === "online")}
        sendsWaitForHost={sendsWaitForHost()}
        accountUsage={withHostAccountUsage(auth.accountUsage(), hostAccountLimits())}
        providerRuntimeStatuses={providerDownloads() ? providerRuntimeStatuses() : undefined}
        customProviders={activeCustomProviders()}
        // Only this computer's list has what each model accepts. See `onUpdateCustomProvider`.
        onUpdateCustomProvider={activeServer()?.kind === "local" ? localEndpoints.updateCustomProvider : undefined}
        // The custom agents are this computer's. A joined host's picker counts its own from its models.
        customAgents={activeServer()?.kind === "local" ? customAgents() : undefined}
        onDownloadProvider={providerDownloads() ? downloadProviderRuntime : undefined}
        onCancelProviderDownload={providerDownloads() ? cancelProviderRuntimeDownload : undefined}
        onConnectProvider={localProviderDownloads() || providerAdminServerId() ? connectFromComposer : undefined}
        canConnectProvider={(provider) => connection.connectKind(provider) !== null}
        onSignInProvider={composerSignIn() ? connectFromComposer : undefined}
        onSignInProviderAccount={providerAccounts() ? signInAccount : undefined}
        browserAlternative={
          conversationAgent()?.provider === "codex" && connection.alternativeKind("codex") === "address"
        }
        onSignInWithCodeProvider={composerCodeSignIn() ? signInWithCode : undefined}
        onManageProviders={manageProviders() ? openProviderSettings : undefined}
        onManageBrowserProfiles={manageBrowserProfiles() ? openBrowserProfileSettings : undefined}
        onOpenNotificationSettings={openNotificationLevels}
        onOpenServerSettings={openServerSettings}
        agent={conversationAgent()}
        agents={agentList()}
        mentionAgents={agentList().filter((agent) => !userPausedAgentIds().has(agent.id))}
        availableRoutineIds={activeRoutineIds()}
        routines={activeRoutines()}
        modelOptions={modelOptions()}
        messages={activeMessages()}
        messageReferences={(activeSavedChat() ?? conversations[activeAgent()?.id ?? ""])?.references ?? {}}
        missingMessageReferences={(activeSavedChat() ?? conversations[activeAgent()?.id ?? ""])?.missingReferences}
        unreadCount={activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.read?.unreadCount ?? 0) : 0}
        firstUnreadMessageId={
          activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.read?.firstUnreadMessageId ?? null) : null
        }
        historyLoading={props.historyLoading}
        historyLoadError={conversations[activeAgent()?.id ?? ""]?.loadError}
        onRetryHistory={props.onRetryHistory}
        loaded={activeSavedChat() !== undefined || conversations[activeAgent()?.id ?? ""]?.loaded === true}
        savedCopy={activeSavedChat() !== undefined}
        hasOlder={
          activeServerSupportsCapability("conversation-pagination") && activeAgent()
            ? ((activeSavedChat() ?? conversations[activeAgent()?.id ?? ""])?.page?.hasOlder ?? false)
            : false
        }
        unloadedHistory={unloadedHistory((activeSavedChat() ?? conversations[activeAgent()?.id ?? ""])?.page)}
        discontinuous={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.windowMode === "around" : false}
        loadingOlder={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.olderLoading === true : false}
        olderError={activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.olderError ?? null) : null}
        queue={activeQueue()}
        queueWaits={queueWaits()}
        steerWaits={steerWaits()}
        onSendSteerNow={sendSteerNow}
        browserTabs={browserTabs()}
        activeBrowserTabId={activeBrowserTabId()}
        browserVisibilitySuspended={browserVisibilitySuspended()}
        workspaceCovered={windowPage.conversationCovered()}
        browserControlState={browserControlState()}
        server={activeServer()}
        responseStyle={responseStyle()}
        presence={teamPresence()}
        currentUserEmail={props.account().email}
        currentUserChatColor={props.account().chatColor}
        isOwnSender={isOwnSender}
        // The local browser mounts a native view in the first window. Joined tabs use a live view.
        browserEnabled={
          !platform.landingPreview &&
          !platform.chatWindow &&
          (!isAdditionalWindow() || activeServer()?.kind !== "local") &&
          activeServerSupportsCapability("browser-control")
        }
        openLinksInBrowser={generalSettings().externalLinkTarget.kind === "openbot"}
        remoteDesktopSessionActive={Boolean(activeRemoteDesktopSession())}
        remoteDesktopVisible={remoteDesktopWorkspaceVisible()}
        remoteDesktopEnabled={
          !platform.landingPreview && !platform.chatWindow && activeServerSupportsCapability("remote-desktop")
        }
        prompt={activePrompt()}
        promptUiBlock={activePromptUiBlock()}
        approval={activeApproval()}
        usageLimitAsk={usageLimitAsk()}
        usageLimited={usageLimitsShown() ? usageLimited : undefined}
        providerFailed={usageLimitsShown() ? providerFailed : undefined}
        browserTakeover={activeBrowserTakeover()}
        activeTurnId={activeAgent() ? activeTurns()[activeAgent()?.id ?? ""] : null}
        subagentTurnId={stoppableSubagentTurn(activeAgent())}
        activityDetail={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.detail : undefined}
        activityRunning={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.running : undefined}
        activityKind={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.activity : undefined}
        backgroundWorkSince={(taskId) => {
          const agentId = activeAgent()?.id;
          return agentId ? backgroundWork()[backgroundWorkKey(agentId, taskId)] : undefined;
        }}
        turnStepLines={turnStepLines()}
        skillsMarketplaceOpen={skillsMarketplaceOpen()}
        mcpSettingsOpen={skillsMarketplaceOpen() || pendingAppConnect() !== null}
        globalOverlayOpen={
          globalSearchOpen() ||
          joinServerOpen() ||
          serverSettingsOpen() ||
          appSettingsOpen() ||
          skillsMarketplaceOpen() ||
          pendingAppConnect() !== null ||
          quitShortcutHintShown()
        }
        settingsRequest={settingsRequest()}
        messageFocusRequest={messageFocusRequest()}
        onSelectAgent={selectAgent}
        agentWaits={agentWaits()}
        agentTakeoverTabIds={agentTakeoverTabs()}
        onUpdateAgent={updateConversationAgent}
        onSetAgentAvatar={setAgentAvatar}
        onSendMessage={sendMessage}
        onMarkRead={() => markAgentMessagesRead()}
        // A joined server marks one message unread only through `conversation-unread-from-v1`.
        onMarkUnread={
          activeServerSupportsCapability(CONVERSATION_UNREAD_FROM_CAPABILITY)
            ? (messageId) => {
                const agentId = activeAgent()?.id;
                return agentId ? markAgentMessagesUnread(agentId, messageId) : Promise.resolve();
              }
            : undefined
        }
        onDeleteMessage={deleteMessageAction()}
        canDeleteMessage={canDeleteAgentMessage}
        messagePins={messagePinsAction()}
        sendToChannel={sendToChannel()}
        onLoadOlder={() => void loadOlderAgentMessages()}
        onLoadLatest={() => (activeAgent() ? loadLatestAgentMessages(activeAgent()?.id ?? "") : Promise.resolve())}
        onSearchMessages={(query) =>
          activeAgent()
            ? searchAgentMessages(activeAgent()?.id ?? "", query)
            : Promise.resolve({ messageIds: [], total: 0 })
        }
        onSearchThreads={searchThreadsAction()}
        onOpenSearchMessage={async (messageId) => {
          const agentId = activeAgent()?.id;
          if (agentId) await openAgentMessage(agentId, messageId);
        }}
        onTypingChange={setTeamTyping}
        onAnswerPrompt={(answers, options) => answerPrompt(answers, options, openThreadId())}
        onPromptResolutionPresented={presentPromptResolution}
        onRespondToApproval={respondToApproval}
        onAlwaysAllowApproval={alwaysAllowApproval()}
        onAlwaysAllowThreadApproval={alwaysAllowThreadApproval()}
        agentAutoApproves={activeAgentAutoApproves()}
        remoteBackupModelsLoaded={remoteAgentAdmin.backupModels() !== undefined}
        remotePlanCardLoaded={remoteAgentAdmin.quickAcknowledgement() !== undefined}
        remoteComputerUseLoaded={remoteAgentAdmin.computerUse() !== undefined}
        remoteNewChatLoaded={remoteAgentAdmin.allowNewChat() !== undefined}
        remoteBusyMessageModeLoaded={remoteAgentAdmin.busyMessageMode() !== undefined}
        onUpdateAgentPermissions={permissionsEditable() ? writeAgentPermissions : undefined}
        defaultBusyMessageMode={
          activeServer()?.kind === "remote"
            ? remoteAgentAdmin.defaultBusyMessageMode()
            : generalSettings().busyMessageMode
        }
        agentDefaults={generalSettings().agentDefaults}
        agentMemoryLimit={generalSettings().agentMemoryLimit}
        onClearAgentContext={clearActiveAgentContext()}
        onDeleteAgentHistory={deleteActiveAgentHistory()}
        onCompactAgentContext={compactActiveAgentContext()}
        onRespondToBrowserTakeover={(decision, options) => respondToBrowserTakeover(decision, openThreadId(), options)}
        onCancelQueuedMessage={cancelQueuedMessage}
        lineage={lineage}
        waits={activeWaits()}
        threads={threads()}
        onCancelWait={cancelWait}
        onSteerQueuedMessage={steerQueuedMessage}
        onSendQueuedMessageNow={sendQueuedMessageNow}
        onUpdateQueuedMessage={updateQueuedMessage}
        onReorderQueue={reorderQueue}
        onActivateBrowserTab={activateBrowserTab}
        onCloseBrowserTab={closeBrowserTab}
        onOpenRemoteDesktop={openRemoteDesktopWorkspace}
        onStop={stopActiveTurn}
      />
      <ProviderSignInDialogs api={connection} opener="composer" />
    </>
  );
}
