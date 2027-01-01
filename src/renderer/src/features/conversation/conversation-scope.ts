import { isKnownAgentProvider, providerDisplayName } from "@pokebots/contracts/agent-providers";
import {
  type FileQuoteTarget,
  fileQuoteId,
  fileQuoteTarget,
  isScreenQuoteId,
  limitedQuoteText,
} from "@pokebots/contracts/chat-tag-references";
import { isNarrationItemId } from "@pokebots/contracts/conversation-narration";
import {
  chatQueueWait,
  customProviderOfModel,
  isCustomProviderHarness,
  type McpSignInRelayPage,
  relayableSignInLink,
  type UpdateAgentInput,
} from "@pokebots/contracts/ipc";
import { AGENT_FAST_MODE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_SPEED_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import { PULLS_CAPABILITY } from "@pokebots/contracts/team-protocol/pulls-v1";
import { isInternalTask } from "@pokebots/team-client/chat-lineage";
import { pullRequestKeysIn } from "@pokebots/team-client/pull-request-model";
import { toast } from "@pokebots/ui";
import type { QuestionPromptComposerAnswer } from "@pokebots/ui/components/QuestionPromptBubble";
import type { AgentMessage } from "@pokebots/ui/data";
import type { QuoteRequest } from "@pokebots/ui/features/conversation/ComposerEditor";
import { MAIN_THREAD_ID, type ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { UnreadMessagesChipProps } from "@pokebots/ui/features/conversation/UnreadMessages";
import { currentText } from "@pokebots/ui/text";
import { prefersReducedMotion, usesTouchLayout } from "@pokebots/ui/utils";
import { errorReference } from "@pokebots/user-errors";
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  onSettled,
  untrack,
  useContext,
} from "solid-js";
import { actionToast } from "../../action-toast";
import { toAgentMessage } from "../../app-message-projection";
import { writeClipboardText } from "../../clipboard";
import { holdNativeBrowserPage } from "../../native-browser-page";
import { createScopeGuard } from "../../scope-lifetime";
import { appendVoiceTranscript } from "../../voice-recording";
import { cardMessages, liveSource } from "../pull-requests/pull-requests-port";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { serverAdminPort } from "../servers/servers-port";
import { createShiplyTarget, type ShiplyPaneContent, type ShiplyPaneView } from "../shiply/shiply-target";
import { onShortcutCommand } from "../shortcuts/shortcut-commands";
import { codexLiveAccess } from "../speech/codex-live-access";
import { speechPort } from "../speech/speech-port";
import { createAttachmentImportSounds } from "./attachment-import-sounds";
import { createChangeMarkerActions } from "./change-marker-actions";
import type { ChatSearchMatch } from "./chat-search";
import { useConversationController } from "./conversation-controller-context";
import { agentConversationKey, composerDraftKey, promptRequestKey } from "./conversation-keys";
import { conversationPort } from "./conversation-port";
import { conversationRuntime } from "./conversation-runtime";
import { conversationSurfaceTarget } from "./conversation-surface-target";
import type {
  AgentSettingsRequest,
  ComposerDraft,
  ConversationProps,
  ConversationTarget,
  RightPanelMode,
  SidePanelPane,
} from "./conversation-types";
import { desktopGeminiLiveAvailable } from "./desktop-gemini-live";
import { lastAgentReply, lastCodeBlock } from "./last-reply";
import {
  invalidateSoleServerOwner,
  onOpenLinkInPanel,
  openUrlInBrowserPanel,
  prefetchSoleServerOwner,
  soleServerOwner,
} from "./link-panel-handlers";
import { createManagedVoiceNotice, managedVoiceChoice } from "./managed-voice-notice";
import { openSettingsModelPicker } from "./open-model-picker";
import { isPhoneWeb } from "./phone-web";
import {
  clearQuotedTextHighlight,
  highlightQuotedText,
  messageTextBlocks,
  revealFileQuote,
  stopRevealingFileQuote,
  workspaceAgentOfPath,
} from "./quoted-text";
import type { SkillSuggestionSaveResult } from "./SkillSuggestionChatCard";
import { resolveDefaultSidePanelAction, resolveEmptySidePanelAction } from "./side-panel-fallback";
import { createActivityStore } from "./stores/activity-store";
import { createBrowserStore } from "./stores/browser-store";
import { createComposerActions } from "./stores/composer-actions";
import { conversationOwnerId, createComposerStore, currentConversationTarget } from "./stores/composer-store";
import { useGeminiLive } from "./stores/gemini-live-preference";
import { createLostSendMatches } from "./stores/lost-send-matches";
import { createMcpServersStore } from "./stores/mcp-servers-store";
import { createMessageActions } from "./stores/message-actions";
import { createMessagePinsStore } from "./stores/message-pins-store";
import { createPanelsStore, isSidePanelMode } from "./stores/panels-store";
import { pendingSendMessage } from "./stores/pending-send-message";
import { PENDING_SEND_ID_PREFIX, type PendingSend, pendingSendHeld } from "./stores/pending-send-store";
import { createQueueStore } from "./stores/queue-store";
import { createReplyJumpStore } from "./stores/reply-jump-store";
import { createScrollStore } from "./stores/scroll-store";
import { createSearchStore } from "./stores/search-store";
import { createSettingsStore, runtimeSettingsEqual } from "./stores/settings-store";
import { createSideQuestionStore } from "./stores/side-question-store";
import { createSkillsStore } from "./stores/skills-store";
import { createThreadComposerActions } from "./stores/thread-composer-actions";
import { createThreadQueue } from "./stores/thread-queue-edit";
import { createVoiceConversation } from "./stores/voice-conversation-store";
import type { VoiceTarget } from "./stores/voice-session-store";
import { createVoiceStore, type VoiceRecordingTarget } from "./stores/voice-store";

/**
 * How long a wheel, touch or key input waits for the scroll that it causes: both this time and this
 * number of frames. A busy page can paint one frame in 250ms, and the scroll then comes after that time.
 */
const READER_INPUT_WINDOW_MS = 250;
const READER_INPUT_FRAMES = 15;
/** A reader who scrolls down follows again at the bottom, within the rounding of a fractional scroll. */
const READER_RETURN_PX = 4;
/** The browser scrolls to the bottom that it last painted, which can be this many layouts old. */
const READER_RETURN_LAYOUTS = 3;

/**
 * Settings requests that a chat has already opened. The request stays set after it is handled, and the
 * chat mounts again when the user comes back from another page; it must not open a new routine again.
 */
const handledSettingsRequests = new WeakSet<AgentSettingsRequest>();

/**
 * Message focus requests that a chat has already scrolled to. The request also stays set, so a chat that
 * mounts again, after a channel or another page, must not scroll back to the message that was picked before.
 */
const handledMessageFocusRequests = new WeakSet<NonNullable<ConversationProps["messageFocusRequest"]>>();
/** How many frames a message focus request waits for the virtualized row of its message to be drawn. */
const MESSAGE_FOCUS_ROW_FRAMES = 4;

/** An http or https page that the built-in browser can show. A relayed sign-in page needs this computer's browser. */
function builtInBrowserPage(url: string): boolean {
  const page = URL.parse(url);
  return (page?.protocol === "http:" || page?.protocol === "https:") && relayableSignInLink(url) === null;
}

/**
 * Whether a wheel or a swipe over `target` scrolls something inside the chat, such as a long code block.
 * It stops there until that part is at its end.
 */
function nestedScrollTakes(target: EventTarget | null, chat: HTMLElement, up: boolean): boolean {
  let element = target instanceof Element ? target : null;
  for (; element && element !== chat; element = element.parentElement) {
    const room = up ? element.scrollTop : element.scrollHeight - element.clientHeight - element.scrollTop;
    if (room >= 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return true;
  }
  return false;
}

/**
 * How fast the chat glides to a new message: each 70ms covers about 63% of the distance that is left,
 * so the move ends in about 280ms, as a new bubble enters in Grok Bot. It starts fast and slows down.
 */
const CHAT_GLIDE_TIME_CONSTANT_MS = 70;
/**
 * The most time one step of the glide counts. After a long frame the glide goes on in steps and does
 * not jump the rest of the way, while the bubble that it follows still enters.
 */
const CHAT_GLIDE_MAX_STEP_MS = 34;
/** A message that enters above the working face moves the chat up in the time of its own entrance. */
const CHAT_PUSH_DURATION_MS = 280;
const CHAT_PUSH_EASING = "cubic-bezier(0.2, 0.9, 0.3, 1)";
/** After a chat opens or loads, its first follows jump: the reader did not see the earlier place. */
const CHAT_GLIDE_OPEN_DELAY_MS = 600;
/** How long after the last streamed text of an answer the chat still follows at once. */
const ANSWER_SETTLE_MS = 300;
/** How long after a media load the chat follows the bottom at once: the layout that the load causes. */
const MEDIA_SETTLE_MS = 150;
/** The events after which a picture or a video can change its size in the transcript. */
const MEDIA_LAYOUT_EVENTS = ["load", "error", "loadedmetadata"] as const;
/**
 * After the user sends, the chat goes to the new message at once, as Grok Bot's does. A glide would
 * move the chat up while the composer closes and moves it down, so the two would go against each other.
 */
const SENT_MESSAGE_PIN_MS = 400;

export function createConversationViewScope(props: ConversationProps) {
  const controller = useConversationController();
  /** A view shows one agent or one channel for its whole life, so each branch below is fixed. */
  const channel = untrack(() => props.channel);
  const agentReady = () => props.agentStatus.phase === "ready";
  /** The agent has no final status yet: the host is starting it, or its first status has not arrived. */
  const agentStarting = () => props.agentStatus.phase === "starting" || props.agentStatus.phase === "restarting";
  /**
   * Whether Send may take a message. A ready agent takes it. While the joined server connects, its
   * status is old or a placeholder, so a "starting" phase proves nothing and the message waits in the
   * outbox. A stopped or blocked agent never takes one.
   */
  const canSend = () => agentReady() || (props.sendsWaitForHost === true && agentStarting());
  /** A side thread covers the agent's own chat, which stays mounted under it. */
  const sideThreadOpen = () => props.threads?.open !== undefined;
  /** The one chat that this view shows: the channel, the open side thread, or the agent's own chat. */
  const conversationTarget = () => conversationSurfaceTarget(props, channel?.id);
  const providerUpdateRequired = () =>
    props.agentStatus.providers?.find(
      (provider) => provider.id === props.agent?.provider && provider.state === "outdated",
    );
  const {
    drafts: agentDrafts,
    setDrafts: setAgentDrafts,
    channelDrafts,
    setChannelDrafts,
    editingAgentId,
    setEditingAgentId,
    editingServerId,
    setEditingServerId,
    editingDeliveryId,
    setEditingDeliveryId,
    editingEditId,
    setEditingEditId,
    editingDraftBackup,
    setEditingDraftBackup,
    editingOriginalAttachmentIds,
    setEditingOriginalAttachmentIds,
    editingPendingSave,
    setEditingPendingSave,
    persistDrafts,
    composerFocusRequest,
    setComposerFocusRequest,
    pendingSends,
    attachmentUploads,
    showComposerActions,
    setShowComposerActions,
    importingDrafts,
    setImportingDrafts,
    pastePreviews,
    setPastePreviews,
    composerErrors,
    setComposerErrors,
    composerErrorReferences,
    setComposerErrorReferences,
    conversationErrors,
    setConversationErrors,
    conversationErrorRuns,
    voicePhase,
    setVoicePhase,
    voiceModelProgress,
    setVoiceModelProgress,
    voiceElapsedSeconds,
    setVoiceElapsedSeconds,
    voiceLiveTranscript,
    setVoiceLiveTranscript,
    voiceFinalTarget,
    setVoiceFinalTarget,
    voiceRecordingFailure,
    setVoiceRecordingFailure,
    voiceThreadKey,
    setVoiceThreadKey,
    voiceLevels,
    setVoiceLevels,
    voiceLimitReached,
    setVoiceLimitReached,
    markingRead,
    setMarkingRead,
    submitting,
    setSubmitting,
    dropActive,
    setDropActive,
    rightPanels,
    setRightPanels,
    settingsProvider,
    setSettingsProvider,
    settingsModel,
    setSettingsModel,
    settingsReasoning,
    setSettingsReasoning,
    browserAddress,
    setBrowserAddress,
    browserPipBounds,
    setBrowserPipBounds,
    sidebarFilePreview,
    setSidebarFilePreview,
    openReactionMessageId,
    setOpenReactionMessageId,
    expandedEmojiMessageId,
    setExpandedEmojiMessageId,
    copiedMessageId,
    setCopiedMessageId,
    chatSearchOpen,
    setChatSearchOpen,
    chatSearchQuery,
    setChatSearchQuery,
    chatSearchMatches,
    setChatSearchMatches,
    activeChatSearchIndex,
    setActiveChatSearchIndex,
    chatSearchMessageIds,
    setChatSearchMessageIds,
    chatSearchTotal,
    setChatSearchTotal,
    sidePanelWidth,
    setSidePanelWidth,
    hiddenAwaitingReplyIds,
    setHiddenAwaitingReplyIds,
    sideQuestions: sideQuestionStates,
    setSideQuestions,
    sidePanels,
    setSidePanels,
    sidePanelShown,
    setSidePanelShown,
    resources,
  } = controller;
  const drafts = channel ? channelDrafts : agentDrafts;
  const setDrafts = channel ? setChannelDrafts : setAgentDrafts;
  /**
   * Chat-scoped composer errors, keyed by conversation.
   *
   * The previous server-scoped `composerError` string leaked one chat's banner
   * into unrelated chats on the same server. Every write is keyed by
   * `composerDraftKey(target)` so navigating between chats never carries stale
   * state, and dismissal removes only the current chat's entry.
   *
   * Async completions must pass an explicit target captured at operation start;
   * reading `currentConversationTarget(props)` at completion time would
   * attribute the failure to whichever chat the user has since opened.
   *
   * `cause` is the failure behind the sentence. The banner shows its code.
   */
  const setScopedComposerError = (error: string | null, targetOverride?: ConversationTarget, cause?: unknown): void => {
    const target = targetOverride ?? currentConversationTarget(props);
    if (!target) return;
    const key = composerDraftKey(target);
    const reference = error === null || cause === undefined ? null : errorReference(cause);
    setComposerErrorReferences((current) => {
      if (reference && error) return { ...current, [key]: { message: error, reference } };
      if (!(key in current)) return current;
      const { [key]: _removed, ...next } = current;
      return next;
    });
    if (error === null) {
      setComposerErrors((current) => {
        if (!(key in current)) return current;
        const { [key]: _removed, ...next } = current;
        return next;
      });
      return;
    }
    setComposerErrors((current) => (current[key] === error ? current : { ...current, [key]: error }));
  };
  const panels = createPanelsStore({
    props,
    rightPanels,
    setRightPanels,
    panels: sidePanels,
    setPanels: setSidePanels,
    settingsProvider,
    settingsModel,
    settingsReasoning,
    setBrowserPipBounds,
    sidebarFilePreview,
    setSidebarFilePreview,
    setComposerError: setScopedComposerError,
    nextFilePreviewGeneration: () => {
      resources.filePreviewRequestGeneration += 1;
      return resources.filePreviewRequestGeneration;
    },
    currentFilePreviewGeneration: () => resources.filePreviewRequestGeneration,
    invalidateFilePreviewGeneration: () => {
      resources.filePreviewRequestGeneration += 1;
    },
  });
  const {
    skillSettingsRequest,
    openSkillSettings,
    instructionsSettingsRequest,
    openInstructionsSettings,
    chatsTabRequest,
    openChatsTab,
    agentSettingRowRequest,
    openAgentSettingRow,
    handleAgentSettingRowRequest,
    routineSettingsRequest,
    activeRightPanel,
    settingsOpen,
    filesOpen,
    panelSubagentId,
    openSubagentPanel,
    panelThreadId,
    openPanelThread,
    forgetPanelThread,
    sidePanel,
    sidePanelOpen,
    setSidePanelMaximized,
    removeSidePanelPane,
    removeSidePanelFile,
    moveSidePanelFile,
    openSidePanelFile,
    filePreviewOpen,
    setActiveRightPanel,
    openRoutineSettings,
    handleRoutineSettingsRequest,
    clearRoutineSettingsRequest,
    openRoutineRunMessage,
    showBrowserPip,
    saveBrowserPipBounds,
    hideBrowserPanel,
    previewAttachment,
    attachmentAction,
    attachmentDownloads,
    openSharedFile,
    openThreadFile,
    openWorkspaceFile,
    openWorkspaceFolder,
    openWorkspaceFolderEntry,
    previewQuoteId,
    previewFileKey,
    previewWorkspaceAgentId,
    sidebarFileBack,
    openSidebarFileBack,
    openSidebarFileExternally,
    downloadSidebarFile,
    downloadMessageImageFile,
    revealSidebarFile,
    clearSidebarFilePreview,
  } = panels;
  const changeMarkerActions = createChangeMarkerActions(props, Boolean(channel), {
    skill: openSkillSettings,
    instructions: openInstructionsSettings,
  });
  const sideQuestions = createSideQuestionStore({
    props,
    questions: sideQuestionStates,
    setQuestions: setSideQuestions,
    openPane: () => setActiveRightPanel("question"),
  });
  const {
    sideQuestionAvailable,
    sideQuestion,
    setSideQuestionDraft,
    openSideQuestion,
    askSideQuestion,
    deleteSideQuestion,
  } = sideQuestions;
  /**
   * Save on a skill question: the host writes the skill in the background, not in a turn of the
   * agent. When the host saved nothing or cannot be asked, the user's yes (`reply`) goes to the agent.
   * The yes goes to the chat of the click, because the user can open another chat while the host
   * writes (#7593). `saved` when the host saved the skill, `sent` when the yes went to the agent,
   * and null when the chat cannot send the yes now.
   */
  async function saveSkillSuggestion(messageId: string, reply: string): Promise<SkillSuggestionSaveResult> {
    const target = currentTarget();
    const agentId = props.agent?.id;
    if (agentId) {
      const input = { agentId, messageId };
      const save = props.runtime
        ? props.runtime.saveSkillSuggestion?.(input)
        : conversationPort().agent.saveSkillSuggestion(input, props.server?.id);
      // A failed request falls back to the yes, so the lesson is not lost.
      const result = await save?.catch(() => null);
      if (result?.saved === true) return "saved";
    }
    return sendCardMessage(reply, target) ? "sent" : null;
  }
  const skills = createSkillsStore({ props, settingsOpen });
  const { installedSkills, installedSkillsLoadFailed } = skills;
  const { mcpServers } = createMcpServersStore({ props });
  const composer = createComposerStore({
    props,
    drafts,
    setDrafts,
    conversationErrors,
    setConversationErrors,
    composerErrors,
    setComposerErrors,
    editingAgentId,
    editingServerId,
    editingDeliveryId,
    editingPendingSave,
    pastePreviews,
    seenMessageIds: resources.seenMessageIds,
  });
  const {
    currentTarget,
    currentEditingDeliveryId,
    currentDraft,
    currentConversationError,
    currentComposerError,
    currentChatError,
    unreferencedDraftAttachments,
    rowDraftAttachments,
    currentPastePreviews,
    composerHasContent,
    replyTarget,
    markMessageSeen,
    updateCurrentDraft,
    clearSubmittedDraft,
    clearConversationError,
    setConversationError,
    clearComposerError,
    setComposerErrorForTarget,
    clearChatErrors,
  } = composer;
  /** The code of the shown composer error. A later sentence without a cause shows no code. */
  const currentChatErrorReference = createMemo(() => {
    const target = currentTarget();
    const message = currentComposerError();
    if (!target || !message) return null;
    const entry = composerErrorReferences()[composerDraftKey(target)];
    return entry?.message === message ? entry.reference : null;
  });
  /** The run and account page behind the shown error. A later error of another run shows neither. */
  const currentChatErrorEntry = createMemo(() => {
    const target = currentTarget();
    const message = currentChatError();
    if (!target || !message) return null;
    const entry = conversationErrorRuns()[composerDraftKey(target)];
    return entry?.message === message ? entry : null;
  });
  /** The provider and model of the run behind the shown error. */
  const currentChatErrorRun = () => currentChatErrorEntry()?.run ?? null;
  /** The page that fixes the account behind the shown error (#2419). */
  const currentChatErrorLink = () => currentChatErrorEntry()?.link ?? null;
  /** The provider's text behind a general sentence, for the user to copy (#6410). */
  const currentChatErrorDetails = () => currentChatErrorEntry()?.details ?? null;
  /** True while a file import for the chat waits. An import for another chat does not stop this one. */
  const attachmentBusy = (target = currentTarget()) =>
    target !== undefined && importingDrafts().has(composerDraftKey(target));
  /**
   * A failed file of the chat stops a typed send until Retry or remove: the message would go
   * without it. A voice conversation turn does not carry the draft files, so it still sends.
   */
  const uploadFailed = (target = currentTarget()) =>
    target !== undefined && attachmentUploads.hasFailed(composerDraftKey(target));
  const syncAttachmentImports = () =>
    setImportingDrafts(new Set(Array.from(resources.importTargetAgents.values(), composerDraftKey)));
  const currentUploads = createMemo(() => {
    const target = currentTarget();
    return target ? attachmentUploads.list(composerDraftKey(target)) : [];
  });
  /** The X of an upload chip. A file that still uploads lands nowhere: its draft attachment is discarded. */
  const removeUpload = (requestId: string) => {
    attachmentUploads.remove(requestId);
    threadComposer.releaseImport(requestId);
    resources.importTargetAgents.delete(requestId);
    syncAttachmentImports();
    conversationRuntime(props).agent.discardAttachmentImport?.(requestId);
  };
  const retryUpload = (requestId: string) => conversationRuntime(props).agent.retryAttachmentImport?.(requestId);
  const currentPendingSends = createMemo(() => pendingSends.list(currentTarget()));
  // The host queues a message for a moment before it starts it. A send made while the agent was idle
  // stays in the chat for that moment, so it does not jump to the queue panel and back.
  // The host can report the queue before it answers the send. The message has no id here yet, so its
  // queued delivery is found by its text.
  const startingDeliveryIds = createMemo(() => {
    const ids = new Set<string>();
    // The host says why it waits: it does not start soon, so the message shows as queued.
    const wait = props.agent && chatQueueWait(props.queueWaits, props.agent.id);
    if (wait?.state === "queued" && wait.reason) return ids;
    const unanswered: string[] = [];
    for (const send of currentPendingSends()) {
      if (send.starting && send.messageId) ids.add(send.messageId);
      else if (send.state === "sending" && !send.queued) unanswered.push(send.text.trim());
    }
    if (unanswered.length === 0) return ids;
    // The newest delivery is the send. An earlier queued message with the same text stays in the panel.
    for (const delivery of [...(props.queue?.deliveries ?? [])].reverse()) {
      // The snapshot also keeps finished messages, and an earlier one can have the same text.
      const waiting = delivery.status === "queued" || delivery.status === "starting";
      if (!waiting || delivery.sender.kind !== "user" || ids.has(delivery.id)) continue;
      const index = unanswered.indexOf(delivery.text.trim());
      if (index < 0) continue;
      ids.add(delivery.id);
      unanswered.splice(index, 1);
    }
    return ids;
  });
  // A message goes, or the host starts its turn: the agent has no turn yet, but it soon works. A send
  // that waits behind a failed one does not go until Retry or Dismiss, so it does not count.
  const sendStarting = createMemo(() =>
    currentPendingSends().some((send) => send.state === "sending" || send.starting),
  );
  const queue = createQueueStore({ props, hiddenAwaitingReplyIds, startingDeliveryIds });
  const {
    activeDeliveries,
    orderedQueuedDeliveries,
    presentedQueueDeliveries,
    queuePanelVisible,
    queueOpen,
    renderedQueueDeliveries,
  } = queue;
  const awaitingReplies = channel
    ? createMemo(() => {
        const hidden = hiddenAwaitingReplyIds();
        return channel
          .awaitingReplies()
          .filter((row) => !(hidden.has(row.id) && (row.state === "replied" || row.state === "failed")));
      })
    : queue.awaitingReplies;
  const dismissAwaitingReplies = () => {
    setHiddenAwaitingReplyIds((ids) => new Set([...ids, ...awaitingReplies().map((row) => row.id)]));
    // The close button leaves with the block, so the focus goes back to the composer.
    setComposerFocusRequest((value) => value + 1);
  };
  const activity = createActivityStore({
    props,
    activeDeliveries,
    agentActivityLabels: resources.agentActivityLabels,
    turnRuntimes: resources.turnRuntimes,
  });
  const {
    renderedAgentActivity,
    activeStepActivity,
    agentActivitySpaceReserved,
    setAgentActivitySpaceReserved,
    agentActivity,
    runningTurnRuntime,
    providerSilentMinutes,
    providerOffline,
  } = activity;
  // A sent message makes room for the working agent's line at once. The chat then moves one time,
  // with the message, and not again when the line shows. The value names the chat, so that a switch
  // between two chats that both send makes the room again after the activity store resets it.
  createEffect(
    () =>
      !channel && currentPendingSends().length > 0
        ? agentConversationKey(props.server?.id ?? "local", props.agent?.id ?? "")
        : undefined,
    (sendingChat) => {
      if (sendingChat) setAgentActivitySpaceReserved(true);
    },
  );
  /** The name of what the agent's turns wait for. OpenCode or Pi serves a custom endpoint, so it names the endpoint (#3234). */
  const agentProviderName = () => {
    const agent = props.agent;
    if (!agent) return undefined;
    const endpoint = isCustomProviderHarness(agent.provider)
      ? customProviderOfModel(agent.model, props.customProviders ?? [])
      : undefined;
    return endpoint?.name ?? providerDisplayName(agent.provider);
  };
  const browser = createBrowserStore({
    props,
    browserOpenRequests: resources.browserOpenRequests,
    browserAddress,
    setBrowserAddress,
    setComposerError: setScopedComposerError,
    takeoverPageRequest: controller.browserTakeoverPageRequest,
    setTakeoverPageRequest: controller.setBrowserTakeoverPageRequest,
    panels: {
      activeRightPanel,
      setActiveRightPanel,
      closeBrowserPane,
    },
  });
  const {
    browserSidebarOpen,
    browserExpandedOpen,
    browserPipOpen,
    screenOpen,
    allBrowserTabs,
    browserTabs,
    pendingBrowserTabs,
    activeBrowserTab,
    browserTakeoverTab,
    browserTakeoverPreview,
    browserTakeoverResolution,
    respondToBrowserTakeover,
    openBrowserTakeoverTab,
    openWaitingAgent,
    canOpenBrowserTakeoverTab,
    localSignIn,
    activeBrowserControl,
    actingBrowserControl,
    browserControlAgent,
    browserControlForTab,
    browserControllerForTab,
    openBrowserAddress,
    closeBrowserTab,
    activateBrowserTab,
    showBrowserTabOf,
    browserTabOwner,
    reloadBrowserTab,
    stopBrowserTab,
    setBrowserColorScheme,
    navigateBrowserTab,
    takeBrowserControl,
    releaseBrowserControl,
    browserTeach,
    canTeachBrowserTask,
    openBrowserTeach,
    closeBrowserTeach,
    startBrowserTeach,
    stopBrowserTeach,
  } = browser;
  function showBrowserPanel() {
    setActiveRightPanel("browser");
    if (browserTabs().length === 0) void openBrowserAddress();
  }
  const targetPullServer = createMemo(() => {
    const server = props.server;
    return server && (server.kind === "local" || serverSupportsCapability(server, PULLS_CAPABILITY)) ? server.id : null;
  });
  const pullRequestSource = createMemo(() => {
    const id = targetPullServer();
    const call = props.runtime
      ? props.runtime.chatPullCalls
      : id
        ? (input: Parameters<typeof window.pokebots.chatPulls.run>[0]) => window.pokebots.chatPulls.run(input, id)
        : undefined;
    return call ? liveSource(call) : null;
  });
  const [openPullRequestKey, openPullRequest] = createSignal<string | null>(null);
  createEffect(pullRequestSource, () => {
    openPullRequest(null);
  });
  const messageWithCards = cardMessages<AgentMessage>(pullRequestSource);
  const shiply = createShiplyTarget({
    server: () => props.server,
    web: () => (props.runtime ? { calls: props.runtime.shiplyCalls } : undefined),
  });
  const [shiplyPickerOpen, setShiplyPickerOpen] = createSignal(false);
  /** What the Device pane shows instead of the devices of the server. It belongs to one chat. */
  const [shiplyView, setShiplyView] = createSignal<ShiplyPaneView | null>(null);
  const shiplyChat = () => `${props.server?.id ?? ""}:${props.agent?.id ?? channel?.name() ?? ""}`;
  const shiplyPane = () => {
    const view = shiplyView();
    return view && view.chat === shiplyChat() ? view : undefined;
  };
  let shiplyViews = 0;
  function showShiplyPane(view: ShiplyPaneContent) {
    shiplyViews += 1;
    setShiplyPickerOpen(false);
    setShiplyView({ ...view, chat: shiplyChat(), id: shiplyViews });
    openSidePanelPane("device");
  }
  /**
   * The work of a pane when its tab opens or closes, beyond the tab. A pane with no entry shows its mode
   * when it opens, and the feature that owns it releases its state. See docs/architecture/side-panel.md.
   */
  const sidePanelPaneActions: { [Pane in SidePanelPane]?: { open?: () => void; release?: () => void } } = {
    // The pane starts a tab, so it does not open empty.
    browser: { open: showBrowserPanel },
    // Closing the pane deletes the side question.
    question: { release: () => deleteSideQuestion() },
    device: { release: () => setShiplyView(null) },
  };
  /** Opens a pull request beside the chat. */
  function showPullRequest(key: string): void {
    openPullRequest(key);
    openSidePanelPane("pulls");
  }
  function openSidePanelPane(pane: SidePanelPane) {
    const open = sidePanelPaneActions[pane]?.open;
    if (open) open();
    else setActiveRightPanel(pane);
  }
  /** The thread tabs of the side panel. A room has one: the thread that opened last. */
  const sidePanelThreads = (): readonly ThreadItem[] => {
    if (!channel) return props.threads?.side.tabs ?? [];
    const rootId = panelThreadId();
    const tab = rootId === null ? undefined : channel.threads?.tab(rootId);
    return tab ? [tab] : [];
  };
  const sideThreadIds = () => sidePanelThreads().map((thread) => thread.id);
  /**
   * The side panel after its last tab closed: on a phone, or when the user closed the settings pane
   * itself, the panel closes. Otherwise it opens the bot/channel settings pane when available instead
   * of an empty launcher.
   */
  function showEmptySidePanel(closedPane?: SidePanelPane) {
    const action = resolveEmptySidePanelAction({
      phoneWeb: isPhoneWeb(),
      hasSettingsTarget: Boolean(props.agent || channel),
      closedPane,
    });
    if (action === "close") hideBrowserPanel();
    else if (action === "settings") openSidePanelPane("settings");
    else setActiveRightPanel("side-panel");
  }
  /** The side thread that the side panel shows, or null when its tab is gone. */
  const shownPanelThreadId = () => {
    const id = panelThreadId();
    return id !== null && sideThreadIds().includes(id) ? id : null;
  };
  /**
   * The panel button opens the side panel at its last file, pane or side thread, or at the bot/channel
   * settings pane when no tab is open. A file that is not loaded is read again. The panel lists the
   * panes until the file shows, so the panel opens also when the read fails.
   */
  function toggleSidePanel() {
    if (sidePanelOpen()) hideBrowserPanel();
    else showSidePanel();
  }
  /**
   * Opens the side panel of this chat at its last file, pane or side thread, or at the bot/channel
   * settings pane when no tab is open.
   * With `startsBrowser` false, a Browser pane with no tab does not open a page.
   */
  function showSidePanel(startsBrowser = true) {
    const { panes, selected, files, file } = sidePanel();
    const opens = (pane: SidePanelPane | undefined): pane is SidePanelPane =>
      pane !== undefined && (startsBrowser || pane !== "browser" || browserTabs().length > 0);
    const pane = selected && panes.includes(selected) && opens(selected) ? selected : null;
    const thread = shownPanelThreadId() ?? sideThreadIds()[0];
    if (file && files.some((item) => item.key === file)) {
      setActiveRightPanel("side-panel");
      openSidePanelFile(file);
    } else if (pane) openSidePanelPane(pane);
    else if (thread && selected === null) openPanelThread(thread);
    else if (opens(panes[0])) openSidePanelPane(panes[0]);
    else if (resolveDefaultSidePanelAction(Boolean(props.agent || channel)) === "settings")
      openSidePanelPane("settings");
    else setActiveRightPanel("side-panel");
  }
  /**
   * A side thread tab left the side panel. When it showed, the side thread next to it shows, else the
   * last pane. With no tab, the panel lists the panes.
   */
  function leavePanelThread(id: string, leave: () => void) {
    const shown = activeRightPanel() === "thread" && shownPanelThreadId() === id;
    const ids = sideThreadIds();
    const index = ids.indexOf(id);
    leave();
    if (!shown) return;
    const rest = ids.filter((other) => other !== id);
    const thread = rest[Math.min(Math.max(index, 0), rest.length - 1)];
    const pane = sidePanel().panes.at(-1);
    const file = sidePanel().files.at(-1);
    if (thread) openPanelThread(thread);
    else if (pane) openSidePanelPane(pane);
    else if (file) {
      setActiveRightPanel("side-panel");
      openSidePanelFile(file.key);
    } else showEmptySidePanel();
  }
  /** Closes the tab of a side thread in the side panel. The thread stays in the thread list. */
  function closePanelThread(id: string) {
    // The thread of a room opened over the chat alone, so its close gives the chat the room back.
    if (channel && sidePanel().panes.length === 0 && sidePanel().files.length === 0) {
      hideBrowserPanel();
      forgetPanelThread();
    } else leavePanelThread(id, () => (channel ? forgetPanelThread() : props.threads?.side.onClose(id)));
  }
  /** Moves the tab of a side panel thread back to the chat, and opens it there. */
  function movePanelThreadToChat(id: string) {
    leavePanelThread(id, () => props.threads?.side.onToChat(id));
  }
  /** Moves a chat tab to the side panel, and shows its thread there. */
  function moveThreadToPanel(id: string) {
    props.threads?.side.onToSide(id);
    openPanelThread(id);
  }
  // A side thread that shows can also leave the side panel from outside it: the thread list or a
  // notification opens it in the chat, or it is archived. The side thread next to it then shows, else
  // the last pane or file, as when its tab closes. A thread that is not in the list yet, as before the threads
  // load after a start, did not show, so the panel keeps it.
  createEffect(
    () => ({
      shown: activeRightPanel() === "thread" ? shownPanelThreadId() : null,
      requested: activeRightPanel() === "thread" ? panelThreadId() : null,
      ids: sideThreadIds(),
      pane: sidePanel().panes.at(-1),
      file: sidePanel().files.at(-1)?.key,
    }),
    (next, previous) => {
      if (next.shown !== null || !previous?.shown || next.requested !== previous.shown) return;
      const index = previous.ids.indexOf(previous.shown);
      const thread = next.ids[Math.min(Math.max(index, 0), next.ids.length - 1)];
      if (thread) openPanelThread(thread);
      else if (next.pane) openSidePanelPane(next.pane);
      else if (next.file) {
        setActiveRightPanel("side-panel");
        openSidePanelFile(next.file);
      } else showEmptySidePanel();
    },
  );
  /** The subagent that the side panel shows now, or null. */
  const shownSubagentId = () => (activeRightPanel() === "subagent" ? panelSubagentId() : null);
  /** A click on a subagent opens it on the side; a click on the subagent that shows closes its pane. */
  function toggleSubagentPanel(subagentId: string) {
    if (shownSubagentId() === subagentId) closeSidePanelPane("subagent");
    else openSubagentPanel(subagentId);
  }
  /** Closes the tab of a pane. The next tab takes its place; with no tab, the panel falls back to settings or closes. */
  function closeSidePanelPane(pane: SidePanelPane) {
    sidePanelPaneActions[pane]?.release?.();
    const shown = sidePanelOpen() && sidePanel().selected === pane;
    const next = removeSidePanelPane(pane);
    if (shown) showSidePanelInPlaceOf(next, pane);
  }
  /**
   * Closes the browser pane when its last tab closes. The full view and picture in picture are outside the
   * side panel, so the pane closes from them too. The browser store calls this from an effect, where the
   * panel mode that a write sets does not show yet, so this does not read the mode.
   */
  function closeBrowserPane() {
    showSidePanelInPlaceOf(removeSidePanelPane("browser"), "browser");
  }
  /** Shows the next tab of the side panel after a tab closed; with no tab, falls back to settings or closes. */
  function showSidePanelInPlaceOf(next: SidePanelPane | null, closedPane?: SidePanelPane) {
    const thread = sideThreadIds()[0];
    const file = sidePanel().files.at(-1);
    if (next) openSidePanelPane(next);
    else if (thread) openPanelThread(thread);
    else if (file) {
      // The closed pane must not stay on screen while the file reads, or after a failed read.
      setActiveRightPanel("side-panel");
      openSidePanelFile(file.key);
    } else showEmptySidePanel(closedPane);
  }
  /**
   * Closes the tab of a file. When the file showed, the file next to it shows, else the last pane or
   * side thread. With no tab, the panel lists the panes.
   */
  function closeSidePanelFile(key: string) {
    const shown = filePreviewOpen() && sidePanel().file === key;
    const next = removeSidePanelFile(key);
    if (!shown) return;
    // The closed file must not show under the next tab while it loads, or after a failed read.
    clearSidebarFilePreview();
    if (next) {
      setActiveRightPanel("side-panel");
      openSidePanelFile(next);
      return;
    }
    const pane = sidePanel().panes.at(-1);
    const thread = sideThreadIds()[0];
    if (pane) openSidePanelPane(pane);
    else if (thread) openPanelThread(thread);
    else showEmptySidePanel();
  }
  /** Closes the tab of the file that shows. */
  function closeShownSidePanelFile() {
    const key = sidePanel().file;
    if (key) closeSidePanelFile(key);
  }
  const viewIsMounted = createScopeGuard();
  let attachmentPicker: HTMLInputElement | undefined;
  /*
   * A channel stores the message and shows it in the transcript before the send answers with its id.
   * Until then the pending copy and the stored message would stand together, so the reader saw the
   * message twice for a moment. Here a send takes the first own message that came after it and has
   * its text, or, while it is the only one in flight, the first own message after it. The own
   * messages that were already on screen when the send started do not count, so an earlier message
   * with the same text is not taken.
   */
  const ownMessagesBefore = new Map<string, ReadonlySet<string>>();
  const channelSentIds = createMemo((): ReadonlyMap<string, string> => {
    const found = new Map<string, string>();
    if (!channel) return found;
    const sends = currentPendingSends();
    const waiting = sends.filter((send) => send.state === "sending" && !send.messageId);
    for (const id of ownMessagesBefore.keys())
      if (!waiting.some((send) => send.clientMessageId === id)) ownMessagesBefore.delete(id);
    if (waiting.length === 0) return found;
    const own = props.messages.filter((message) => channel.ownMessage(message));
    const taken = new Set(sends.flatMap((send) => (send.messageId ? [send.messageId] : [])));
    for (const send of waiting) {
      const before = ownMessagesBefore.get(send.clientMessageId);
      if (!before) {
        ownMessagesBefore.set(send.clientMessageId, new Set(own.map((message) => message.id)));
        continue;
      }
      const after = own.filter((message) => !before.has(message.id) && !taken.has(message.id));
      const match =
        after.find((message) => message.body.trim() === send.text.trim()) ??
        (waiting.length === 1 ? after[0] : undefined);
      if (!match) continue;
      found.set(send.clientMessageId, match.id);
      taken.add(match.id);
    }
    return found;
  });
  /** The host's id of a sent message: its answer, or in a channel the stored message that came first. */
  const sentMessageId = (send: PendingSend) => send.messageId ?? channelSentIds().get(send.clientMessageId) ?? null;
  // The host rows on screen: a sent message hands over to its row in the transcript or the queue.
  // Built only while a send waits for its row, so a streaming reply does not rebuild it for nothing.
  const drawnHostIds = createMemo(() =>
    currentPendingSends().some((send) => sentMessageId(send))
      ? new Set([
          ...props.messages.map((message) => message.id),
          ...presentedQueueDeliveries().map((delivery) => delivery.id),
        ])
      : new Set<string>(),
  );
  /**
   * The host can report the queue before it answers the send. A `late` send has no id then, so its
   * row and its queued delivery would stand together. Here a send takes a user delivery that came
   * after it and has its text. The deliveries that were there when the send started do not count,
   * so an earlier queued message with the same text is not taken.
   */
  const deliveriesBefore = new Map<string, ReadonlySet<string>>();
  const queuedSendIds = createMemo((): ReadonlySet<string> => {
    const found = new Set<string>();
    const waiting = currentPendingSends().filter((send) => send.queued && send.state === "sending");
    for (const id of deliveriesBefore.keys())
      if (!waiting.some((send) => send.clientMessageId === id)) deliveriesBefore.delete(id);
    if (waiting.length === 0) return found;
    const deliveries = (props.queue?.deliveries ?? []).filter((delivery) => delivery.sender.kind === "user");
    const taken = new Set<string>();
    for (const send of waiting) {
      const before = deliveriesBefore.get(send.clientMessageId);
      if (!before) {
        deliveriesBefore.set(send.clientMessageId, new Set(deliveries.map((delivery) => delivery.id)));
        continue;
      }
      const match = deliveries.find(
        (delivery) => !before.has(delivery.id) && !taken.has(delivery.id) && delivery.text.trim() === send.text.trim(),
      );
      if (!match) continue;
      found.add(send.clientMessageId);
      taken.add(match.id);
    }
    return found;
  });
  // Filtered here as well as settled below, so the two rows never stand together for a frame.
  // A send made while the agent works goes to the queue panel. The panel shows only what the host
  // reports, so the chat shows a failed send, and a send that the host is slow to answer (`late`),
  // until the host's row is drawn: a message is never out of view while a slow host answers, or
  // while an earlier send of the chat is in flight.
  const pendingMessages = createMemo(() => {
    // Read on each run, so the deliveries are recorded when the send starts and not when it is late.
    const queuedIds = queuedSendIds();
    return currentPendingSends()
      .filter((send) => {
        const messageId = sentMessageId(send);
        return !(messageId && drawnHostIds().has(messageId));
      })
      .filter((send) => !send.queued || send.state === "failed" || (send.late && !queuedIds.has(send.clientMessageId)))
      .map(pendingSendMessage);
  });
  /** The pending send a timeline row draws, by the row's message id. */
  const pendingSendFor = (messageId: string | undefined) =>
    messageId?.startsWith(PENDING_SEND_ID_PREFIX)
      ? currentPendingSends().find((send) => `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}` === messageId)
      : undefined;
  /** Whether a waiting send stands behind a failed or offline send of the chat. */
  const pendingSendIsHeld = (send: PendingSend) => pendingSendHeld(currentPendingSends(), send);
  // A send whose answer was lost and that the chat shows after all: the host stored it.
  const lostSendMatches = createLostSendMatches({
    sends: currentPendingSends,
    hostMessages: () => props.messages,
    queuedDeliveries: presentedQueueDeliveries,
    own: channel ? (message) => channel.ownMessage(message) : undefined,
  });
  // The host id of each sent message, to the key of the row its pending copy drew. The row keeps
  // that key after the send settles, so it stays mounted while the host's message replaces it.
  // A key goes to one message only: when a channel guess took the wrong message and the send's own
  // id comes later, the second message gets its own row and two rows never share a key.
  const handedOverRowKeys = createMemo<ReadonlyMap<string, string>>((previous = new Map()) => {
    const usedKeys = new Set(previous.values());
    const sent = currentPendingSends().flatMap((send) => {
      const messageId = sentMessageId(send);
      const rowKey = `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}`;
      if (!messageId || previous.has(messageId) || usedKeys.has(rowKey)) return [];
      usedKeys.add(rowKey);
      return [[messageId, rowKey] as const];
    });
    return sent.length ? new Map([...previous, ...sent]) : previous;
  });
  createEffect(
    () => ({
      target: currentTarget(),
      sent: currentPendingSends().some((send) => send.state === "sent"),
      drawnIds: drawnHostIds(),
      lost: lostSendMatches(),
    }),
    ({ target, sent, drawnIds, lost }) => {
      if (target && (sent || lost.size > 0)) pendingSends.settle(target, drawnIds, undefined, lost);
    },
  );
  const scroll = createScrollStore({
    props,
    markingRead,
    setMarkingRead,
    setComposerError: setScopedComposerError,
    pendingMessages,
    handedOverRowKeys,
    elements: {
      scrollElement: () => scrollElement,
      virtualRoot: () => virtualRoot,
      unreadMessagesDivider: () => unreadMessagesDivider,
    },
    sticky: {
      getStickToLatest: () => stickToLatest,
      setStickToLatest,
      getCurrentUnreadCount: () => currentUnreadCount,
      followLatest: (element) => glideConversationBottom(element),
    },
  });
  const [threadUnreadChip, setThreadUnreadChip] = createSignal<UnreadMessagesChipProps | undefined>(undefined);
  const {
    scrollFades,
    showScrollToLatest,
    unreadDividerVisible,
    newMessageCount,
    clearNewMessages,
    messageVirtualizer,
    timelineMessages,
    toggleRoutineRun,
    toggleAgentMessage,
    toggleDaySummary,
    updateAnswers,
    timelineIndexById,
    unreadBoundaryMessageId,
    updateScrollFade,
    updateVirtualScrollMargin,
    updateUnreadDividerVisibility,
    scheduleUnreadDividerVisibilityUpdate,
    markUnreadMessages,
    jumpToUnreadMessages,
    jumpToLatestMessage,
  } = scroll;
  const replyJump = createReplyJumpStore({
    props,
    scrollElement: () => scrollElement,
    timelineIndexById,
    scrollToIndex: (index) => messageVirtualizer.scrollToIndex(index),
    setStickToLatest,
  });
  const search = createSearchStore({
    props,
    chatSearchOpen,
    chatSearchQuery,
    activeChatSearchIndex,
    scrollElement: () => scrollElement,
    revealMatch: () => setStickToLatest(false),
    setChatSearchOpen,
    setChatSearchQuery,
    chatSearchMatches,
    setChatSearchMatches,
    chatSearchMessageIds,
    setChatSearchMessageIds,
    setChatSearchTotal,
    setActiveChatSearchIndex,
  });
  const { closeChatSearch, moveChatSearch, setChatSearchInputElement } = search;
  // The open side thread has its own search. It finds text only in the thread rows on the page, because
  // the host search (`onSearchMessages`) finds messages of the agent's own chat. The thread shows all
  // the messages that its snapshot has.
  const [threadSearchOpen, setThreadSearchOpen] = createSignal(false);
  const [threadSearchQuery, setThreadSearchQuery] = createSignal("");
  const [threadSearchMatches, setThreadSearchMatches] = createSignal<ChatSearchMatch[]>([]);
  const [activeThreadSearchIndex, setActiveThreadSearchIndex] = createSignal(-1);
  const [threadSearchMessageIds, setThreadSearchMessageIds] = createSignal<string[]>([]);
  const [threadScrollElement, setThreadScrollElement] = createSignal<HTMLElement>();
  const threadSearch = createSearchStore({
    props: {
      get messages() {
        return props.threads?.conversation?.messages.map((message) => ({ id: message.id, body: message.text })) ?? [];
      },
    },
    chatSearchOpen: threadSearchOpen,
    chatSearchQuery: threadSearchQuery,
    activeChatSearchIndex: activeThreadSearchIndex,
    scrollElement: threadScrollElement,
    revealMatch: () => undefined,
    setChatSearchOpen: setThreadSearchOpen,
    setChatSearchQuery: setThreadSearchQuery,
    chatSearchMatches: threadSearchMatches,
    setChatSearchMatches: setThreadSearchMatches,
    chatSearchMessageIds: threadSearchMessageIds,
    setChatSearchMessageIds: setThreadSearchMessageIds,
    setChatSearchTotal: () => undefined,
    setActiveChatSearchIndex: setActiveThreadSearchIndex,
  });
  // Another thread, or the agent's own chat, has other messages, so the search of the thread closes.
  // A new thread has no task (`null`), and the agent's own chat has no thread (`undefined`). A thread that
  // starts keeps its view when it gets its task.
  createEffect(
    () => {
      const open = props.threads?.open;
      return open === undefined ? undefined : (props.threads?.viewId ?? open?.id ?? null);
    },
    () => {
      if (untrack(threadSearchOpen)) threadSearch.closeChatSearch(false);
    },
  );
  // Both searches show the same highlights, so the search of the covered chat closes.
  createEffect(threadSearchOpen, (open) => {
    if (open && untrack(chatSearchOpen)) closeChatSearch(false);
  });
  /** The shortcut searches the chat that the user sees: the open side thread, or the agent's own chat. */
  const handleChatSearchShortcut = (event: KeyboardEvent) => {
    (sideThreadOpen() ? threadSearch : search).handleChatSearchShortcut(event);
  };
  const threadQueue = createThreadQueue({
    props,
    threadDrafts: controller.threadDrafts,
    setThreadDrafts: controller.setThreadDrafts,
    edit: controller.threadQueueEdit,
    setEdit: controller.setThreadQueueEdit,
    persist: persistDrafts,
  });
  const threadComposer = createThreadComposerActions({
    props,
    threadDrafts: controller.threadDrafts,
    setThreadDrafts: controller.setThreadDrafts,
    pastePreviews,
    setPastePreviews,
    draftLocked: threadQueue.draftLocked,
    keepsAttachment: threadQueue.keepsAttachment,
    pendingSends,
    requestFocus: () => setThreadFocusRequest((current) => current + 1),
  });
  const messagePins = createMessagePinsStore({ props });
  /** Moves the open thread's caret to the end of the dictated text. */
  const [threadFocusRequest, setThreadFocusRequest] = createSignal(0);
  /** Moves the focus to the open thread's message box, as text from a page does in the agent's chat. */
  const requestThreadFocus = () => setThreadFocusRequest((current) => current + 1);
  const managedVoiceNotice = createManagedVoiceNotice();
  const voice = createVoiceStore({
    props,
    managedVoiceNotice,
    resources,
    voicePhase,
    setVoicePhase,
    setVoiceModelProgress,
    voiceElapsedSeconds,
    setVoiceElapsedSeconds,
    setVoiceLiveTranscript,
    voiceThreadKey,
    setVoiceThreadKey,
    setVoiceLevels,
    retryState: {
      failure: voiceRecordingFailure,
      setFailure: setVoiceRecordingFailure,
      setFinalTarget: setVoiceFinalTarget,
    },
    drafts,
    setDrafts,
    setConversationErrors,
    setComposerError: setScopedComposerError,
    setComposerFocusRequest,
    clearConversationError,
    setConversationError,
    viewIsMounted,
    // A recording in one conversation does not end the notice of another.
    setVoiceLimitReached: (target, reached) =>
      setVoiceLimitReached((current) =>
        reached ? target : current?.agentId === target.agentId && current.serverId === target.serverId ? null : current,
      ),
    hooks: {
      saveEdit: (...args) => actions.saveQueuedMessageEdit(...args),
      submit: (...args) => actions.submitMessage(...args),
      restoreTranscript: (...args) => composer.restoreVoiceTranscript(...args),
    },
    thread: {
      isOpen: (key) => threadComposer.openDraftKey() === (key && threadComposer.currentKey(key)),
      appendTranscript: (key, text) => {
        threadComposer.setText(key, appendVoiceTranscript(threadComposer.draft(key).text, text));
        if (threadComposer.openDraftKey() === threadComposer.currentKey(key))
          setThreadFocusRequest((current) => current + 1);
      },
      send: async (recordedKey) => {
        // The transcript was just appended; the send reads the draft, so apply that write first.
        flush();
        const key = threadComposer.currentKey(recordedKey);
        const threads = props.threads;
        if (!threads || threadComposer.openDraftKey() !== key) return;
        // While a queued message is in the message box, Send saves it in its place.
        if (threadQueue.editsDraft(key)) {
          await threadComposer.importsEnded(key);
          await threadQueue.save(key);
        } else await threadComposer.send(threads, threadComposer.draft(key).text.trim());
        // The locked editor did not take the earlier focus request.
        if (threadComposer.openDraftKey() === key) setThreadFocusRequest((current) => current + 1);
      },
      reportError: (message) => actionToast.error(message),
      // The stop chime already played, so the notice is silent.
      reportLimit: () => toast.warning(currentText().t("composer.voice.limitReached")),
    },
  });
  const { startVoiceRecording, stopVoiceRecording, stopVoiceRecordingAndSend, cancelVoiceRecording } = voice;
  /**
   * Copies a conversation through an answer into a new thread. The branch opens in the chat, and its
   * composer takes the focus, so the user can type the new direction at once.
   */
  const branchThread = async (sourceTaskId: string | null, messageId: string) => {
    const onBranch = props.threads?.onBranch;
    if (!onBranch || !(await onBranch(sourceTaskId, messageId))) return;
    // The branch shows first, so that its editor takes the request.
    flush();
    setThreadFocusRequest((current) => current + 1);
  };
  /** Opens a new thread, and its composer takes the focus, so the user can type at once. */
  const startNewThread = () => {
    const onNew = props.threads?.header.onNew;
    if (!onNew) return;
    onNew();
    // The new thread shows first, so that its editor takes the request.
    flush();
    requestThreadFocus();
  };
  /** The upload chips of the open side thread. */
  const threadUploads = createMemo(() => {
    const key = threadComposer.openDraftKey();
    return key ? attachmentUploads.list(key) : [];
  });
  /** Dictates into the open side thread's draft. */
  const startThreadVoiceRecording = () => {
    const key = threadComposer.openDraftKey();
    if (key !== undefined) void startVoiceRecording(key);
  };
  /** The recording, or its preparation, is for the open side thread. */
  const threadVoiceOwned = () => {
    const key = threadComposer.openDraftKey();
    return key !== undefined && voicePhase() !== "idle" && voiceOwnerKey() === key;
  };
  /** The draft that the recording writes to now: a thread that starts gives its draft to its task. */
  const voiceOwnerKey = () => {
    const owner = voiceThreadKey();
    return owner === undefined ? undefined : threadComposer.currentKey(owner);
  };
  // A recording ends when the message box that it writes to closes or is covered: its text then stays
  // in the draft that it was for.
  createEffect(
    () => ({ key: threadComposer.openDraftKey(), owner: voiceOwnerKey(), recording: voicePhase() === "recording" }),
    ({ key, owner, recording }) => {
      if (recording && owner !== key) stopVoiceRecording();
    },
  );
  // Live text belongs to the conversation it is dictated into, not to whichever one is open.
  const voiceLiveText = () => {
    const live = voiceLiveTranscript();
    return live &&
      live.threadKey === undefined &&
      live.agentId === conversationOwnerId(props) &&
      live.serverId === (props.server?.id ?? "local")
      ? live.text
      : "";
  };
  const threadVoiceLiveText = () => {
    const live = voiceLiveTranscript();
    const key = threadComposer.openDraftKey();
    return live?.threadKey !== undefined && threadComposer.currentKey(live.threadKey) === key ? live.text : "";
  };
  const ownsVoiceTarget = (target: VoiceRecordingTarget | undefined, threadKey?: string) =>
    Boolean(
      target &&
        target.agentId === conversationOwnerId(props) &&
        target.serverId === (props.server?.id ?? "local") &&
        (target.threadKey === undefined ? undefined : threadComposer.currentKey(target.threadKey)) === threadKey,
    );
  const voiceFinalizing = () => ownsVoiceTarget(voiceFinalTarget());
  const threadVoiceFinalizing = () => {
    const key = threadComposer.openDraftKey();
    return key !== undefined && ownsVoiceTarget(voiceFinalTarget(), key);
  };
  const dictationFailureFor = (threadKey?: string) => {
    const failure = voiceRecordingFailure();
    if (!failure || voicePhase() !== "idle" || !ownsVoiceTarget(failure.target, threadKey)) return undefined;
    return {
      message: failure.message,
      onRetry: () => void voice.retryVoiceRecording(failure),
      onDiscard: () => {
        voice.discardVoiceRecordingFailure(failure);
        if (threadKey !== undefined) requestThreadFocus();
      },
    };
  };
  const voiceFailure = () => dictationFailureFor();
  const threadVoiceFailure = () => {
    const key = threadComposer.openDraftKey();
    return key === undefined ? undefined : dictationFailureFor(key);
  };
  const voiceLimitNotice = () => {
    const reached = voiceLimitReached();
    return Boolean(
      reached && reached.agentId === conversationOwnerId(props) && reached.serverId === (props.server?.id ?? "local"),
    );
  };
  const dismissVoiceLimitNotice = () => setVoiceLimitReached(null);
  // The notice explains the text in the message box, so it ends when that text is sent or cleared.
  createEffect(
    () => voiceLimitNotice() && !currentDraft().text.trim(),
    (emptied) => {
      if (emptied) dismissVoiceLimitNotice();
    },
  );
  // The open question form. The composer text answers it instead of steering the turn.
  const [promptComposerAnswer, setPromptComposerAnswer] = createSignal<QuestionPromptComposerAnswer>();
  const registerPromptComposerAnswer = (answer: QuestionPromptComposerAnswer) => {
    setPromptComposerAnswer(() => answer);
    // A new form can arrive before the old one goes, so the old one takes back only its own answer.
    return () => setPromptComposerAnswer((current) => (current === answer ? undefined : current));
  };
  /**
   * A question that comes while the message box has text does not take that text: the user wrote it
   * as a message. The composer answers the question again when that draft is sent or cleared. A
   * question that is already open when the chat or the app opens does not hold the draft.
   */
  const openPromptKey = () => promptRequestKey(props.prompt?.turnId, props.prompt?.requestId);
  const composerHasText = () => Boolean(currentDraft().text.trim() || voiceLiveText().trim());
  const [draftHeldPromptKey, setDraftHeldPromptKey] = createSignal<string | null>(null);
  let lastOpenPrompt: { chat: string; key: string | null } | undefined;
  createEffect(
    () => {
      // The question is the one of the shown thread: the agent's own chat (`undefined`), a side
      // thread, or a new thread (`null`). A return to the same chat is not a new question.
      const open = props.threads?.open;
      return {
        chat: JSON.stringify([
          agentConversationKey(props.server?.id ?? "local", conversationOwnerId(props) ?? ""),
          open === undefined ? null : (props.threads?.viewId ?? open?.id ?? ""),
        ]),
        key: openPromptKey(),
        hasText: untrack(composerHasText),
      };
    },
    ({ chat, key, hasText }) => {
      const arrived = lastOpenPrompt?.chat === chat && lastOpenPrompt.key !== key;
      lastOpenPrompt = { chat, key };
      if (arrived && key && hasText) setDraftHeldPromptKey(key);
    },
  );
  // Only the chat of the held question releases it, so a visit to another chat keeps the hold.
  createEffect(
    () => draftHeldPromptKey() !== null && draftHeldPromptKey() === openPromptKey() && !composerHasText(),
    (released) => {
      if (released) setDraftHeldPromptKey(null);
    },
  );
  const composerPromptAnswer = () => {
    const key = draftHeldPromptKey();
    return key !== null && key === openPromptKey() ? undefined : promptComposerAnswer();
  };
  const actions = createComposerActions({
    props,
    attachmentBusy,
    uploadFailed,
    syncAttachmentImports,
    setPastePreviews,
    attachmentImports: resources.importTargetAgents,
    canSend: () => canSend() && !providerUpdateRequired(),
    drafts,
    setDrafts,
    editingAgentId,
    setEditingAgentId,
    editingServerId,
    setEditingServerId,
    editingDeliveryId,
    setEditingDeliveryId,
    editingEditId,
    setEditingEditId,
    editingDraftBackup,
    setEditingDraftBackup,
    editingOriginalAttachmentIds,
    setEditingOriginalAttachmentIds,
    editingPendingSave,
    setEditingPendingSave,
    persistQueueEdit: persistDrafts,
    submitting,
    setSubmitting,
    voicePhase,
    voiceThreadKey,
    setComposerError: setScopedComposerError,
    setComposerFocusRequest,
    setShowComposerActions,
    orderedQueuedDeliveries,
    presentedQueueDeliveries,
    typing: {
      get idleTimer() {
        return resources.typingIdleTimer;
      },
      set idleTimer(timer: ReturnType<typeof setTimeout> | undefined) {
        resources.typingIdleTimer = timer;
      },
      get agentId() {
        return resources.typingAgentId;
      },
      set agentId(id: string | null) {
        resources.typingAgentId = id;
      },
    },
    voice: {
      get agentId() {
        return resources.voiceAgentId;
      },
      get serverId() {
        return resources.voiceServerId;
      },
      get submitRequest() {
        return resources.voiceSubmitRequest;
      },
      set submitRequest(request:
        | {
            agentId: string;
            serverId: string;
            draft: ComposerDraft;
            queuedEdit: { deliveryId: string; originalAttachmentIds: string[] } | undefined;
          }
        | undefined,) {
        resources.voiceSubmitRequest = request;
      },
    },
    stopComposerTyping: controller.stopComposerTyping,
    stopVoiceRecording,
    currentTarget,
    currentDraft,
    currentEditingDeliveryId,
    clearConversationError,
    clearSubmittedDraft,
    setConversationError,
    followSentMessage,
    pendingSends,
    attachmentPicker: () => attachmentPicker,
    promptComposerAnswer: composerPromptAnswer,
  });
  const {
    updateTeamTyping,
    addAttachments,
    pasteFiles,
    releaseCutAttachments,
    openAttachmentPicker,
    choosePhotos,
    editQueuedMessage,
    cancelQueuedMessageEdit,
    endQueuedMessageEdit,
    reorderPresentedQueue,
    submitComposer,
    steerComposer,
    submitOpposite,
    hostSteers,
    composerAnswersPrompt,
    sendSelectionInstruction,
    sendCardMessage,
    sendCardFile,
    retryPendingSend,
    editPendingSend,
    dismissPendingSend,
  } = actions;
  // The edited message left the queue: it started, also when its edit ran out of time, or somebody
  // deleted it. The edit ends here, so the message box never offers a Save that the host refuses.
  createEffect(
    () => {
      const deliveryId = currentEditingDeliveryId();
      if (submitting() || deliveryId === null || props.queue?.agentId !== props.agent?.id) return null;
      const delivery = props.queue?.deliveries.find((item) => item.id === deliveryId);
      // A pending Save owns the outcome until the host answers it. The host ends the edit of a
      // message that leaves the queue, so a row that still shows the edit is not trusted to end it.
      if (
        !delivery ||
        delivery.status === "queued" ||
        delivery.editing ||
        (delivery.status !== "cancelled" && editingPendingSave())
      )
        return null;
      return delivery;
    },
    (ended) => {
      if (ended) endQueuedMessageEdit(ended);
    },
  );
  const messageActions = createMessageActions({
    props,
    installedSkills,
    currentDraft,
    updateCurrentDraft,
    currentTarget,
    editingAgentId,
    editingServerId,
    editingDeliveryId,
    editingPendingSave,
    setOpenReactionMessageId,
    setExpandedEmojiMessageId,
    copiedMessageId,
    setCopiedMessageId,
    setComposerError: setScopedComposerError,
    setComposerFocusRequest,
  });
  const { replyToMessage, addPageText, setPageContext, reactToMessage, copyMessage, messageText, removeAttachment } =
    messageActions;
  const settings = createSettingsStore({
    props,
    runtimeSettingsAttempts: resources.runtimeSettingsAttempts,
    runtimeSettingsSaveTails: resources.runtimeSettingsSaveTails,
    settingsProvider,
    setSettingsProvider,
    settingsModel,
    setSettingsModel,
    settingsReasoning,
    setSettingsReasoning,
    setComposerError: setScopedComposerError,
    viewIsMounted,
    saveAgentPatch,
  });
  const { updateRuntimeSettings, selectAndConfirmModel, selectAndConfirmReasoning } = settings;
  let scrollElement: HTMLDivElement | undefined;
  let virtualRoot: HTMLDivElement | undefined;
  let agentActivitySlot: HTMLDivElement | undefined;
  let requiredInteractionElement: HTMLElement | undefined;
  let scrollResizeObserver: ResizeObserver | undefined;
  let unreadMessagesDivider: HTMLDivElement | undefined;
  let latestScrollFrame: number | undefined;
  let latestScrollSettleFrame: number | undefined;
  let lastScrollTop = 0;
  let lastMaxScrollTop = 0;
  let readerLeftLatest = false;
  let readerDragging = false;
  /** The reader scrolls down after a scroll up. The chat follows again when they get to the bottom. */
  let readerReturning = false;
  /** The newest places of the bottom since the reader left it. */
  let bottomsSinceLeft: number[] = [];
  /** The reader's last input, until its scroll has had time to arrive. */
  let readerIntent: { up: boolean; at: number; frames: number } | undefined;
  let readerIntentFrame: number | undefined;
  let lastTouchY: number | undefined;
  let currentUnreadCount = 0;
  let unreadOpening: {
    identity: string | undefined;
    pending: boolean;
    boundaryId: string | null | undefined;
    /** The chat opened at the divider and keeps it in view until the reader or a jump moves the chat. */
    holding: boolean;
    /** The opening frames are done, so a later growth is new content, not the opening layout. */
    settled: boolean;
  } = {
    identity: undefined,
    pending: false,
    boundaryId: undefined,
    holding: false,
    settled: false,
  };
  let conversationPanel: HTMLElement | undefined;
  const [browserSurface, setBrowserSurface] = createSignal<HTMLDivElement>();
  /** A link sign-in that the host relays, while it waits for the address that the browser shows. */
  const [messageLinkRelay, setMessageLinkRelay] = createSignal<{
    url: string;
    target: ConversationTarget;
    page: McpSignInRelayPage;
  } | null>(null);
  let browserResizeObserver: ResizeObserver | undefined;
  let browserWindowResizeHandler: (() => void) | undefined;
  let browserVisibilityFrame: number | undefined;
  let browserBoundsFrame: number | undefined;
  let browserVisibilityGeneration = 0;
  let stickToLatest = true;
  let lastConversationIdentity: string | undefined;
  let lastLoaded: "none" | "saved" | "live" | undefined;
  let chatGlideFrame: number | undefined;
  let chatGlideAfter = Number.POSITIVE_INFINITY;
  let sentMessagePinUntil = 0;
  /** The user's own message: follow the latest message, and go to it at once. */
  function followSentMessage(): void {
    setStickToLatest(true);
    stopChatGlides();
    sentMessagePinUntil = performance.now() + SENT_MESSAGE_PIN_MS;
  }
  /** Each move that the chat makes itself. `followReaderScroll` then sees only the moves of the reader. */
  function moveConversation(element: HTMLDivElement, top: number): void {
    element.scrollTop = top;
    lastScrollTop = element.scrollTop;
  }
  function followConversationBottom(element: HTMLDivElement): void {
    if (readerScrollsUp()) return;
    moveConversation(element, element.scrollHeight - element.clientHeight);
  }
  /**
   * Follows the bottom as `followConversationBottom` does, but scrolls over about 280ms
   * instead of at once. Each frame covers a share of the distance that is left, by the time that the
   * frame took, so a slow frame does not stop the glide and a write from elsewhere does not move the
   * chat back. A follow during a glide keeps that glide: it aims at the bottom of each frame.
   */
  function glideConversationBottom(element: HTMLDivElement): void {
    if (readerScrollsUp()) return;
    if (performance.now() < sentMessagePinUntil) {
      stopChatGlides();
      followConversationBottom(element);
      return;
    }
    if (pushConversationBottom(element)) return;
    // A picture that loads during a glide ends it: the glide would show the picture's growth as a move.
    if (chatGlideFrame !== undefined && !followAtOnce()) return;
    const distance = element.scrollHeight - element.clientHeight - element.scrollTop;
    if (distance <= 1 || distance > element.clientHeight || followAtOnce() || prefersReducedMotion()) {
      stopChatGlides();
      followConversationBottom(element);
      return;
    }
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(CHAT_GLIDE_MAX_STEP_MS, Math.max(0, now - last));
      last = now;
      const current = element.scrollTop;
      const left = element.scrollHeight - element.clientHeight - current;
      if (left <= 0.5) {
        if (left > 0) followConversationBottom(element);
        chatGlideFrame = undefined;
        return;
      }
      // Chromium can round away a fractional step and keep this callback running forever.
      // Move at least one CSS pixel on the last frames. The scroller clamps at the bottom.
      const stepSize = left * (1 - Math.exp(-elapsed / CHAT_GLIDE_TIME_CONSTANT_MS));
      moveConversation(element, current + Math.max(1, stepSize));
      chatGlideFrame = requestAnimationFrame(step);
    };
    chatGlideFrame = requestAnimationFrame(step);
  }
  let chatPush: Animation | undefined;
  /**
   * In the Natural style the working face stays in place while a message enters above it, as in Grok
   * Bot. A glide would move the face down under the new message and then back up. The chat goes to the
   * bottom at once, and the messages slide up from where they were painted. The list clips its rows
   * during the move, so the new message comes up from behind the face line and does not cover it.
   */
  function pushConversationBottom(element: HTMLDivElement): boolean {
    const list = virtualRoot;
    if (props.responseStyle !== "natural" || !list) return false;
    if (!agentActivitySlot?.querySelector(".agent-activity-entry")) return false;
    const distance = element.scrollHeight - element.clientHeight - element.scrollTop;
    if (distance <= 1 || distance > element.clientHeight || followAtOnce() || prefersReducedMotion()) return false;
    stopChatGlides();
    const before = element.scrollTop;
    followConversationBottom(element);
    const moved = element.scrollTop - before;
    if (moved <= 0) return true;
    list.dataset.pushing = "";
    let push: Animation | undefined;
    for (const row of list.children) {
      push = row.animate([{ transform: `translateY(${moved}px)` }, { transform: "translateY(0)" }], {
        duration: CHAT_PUSH_DURATION_MS,
        easing: CHAT_PUSH_EASING,
        composite: "add",
      });
    }
    chatPush = push;
    const finish = () => {
      if (chatPush !== push) return;
      chatPush = undefined;
      delete list.dataset.pushing;
    };
    push?.finished.then(finish, finish);
    if (!push) finish();
    return true;
  }
  /**
   * While a chat opens, while an answer shows as it arrives, and in the frame after an image or a video
   * loads, the chat goes to the bottom at once. A glide would keep the new lines of an answer below the
   * view. The last text comes with the end of its stream, so the follow stays at once a moment longer.
   * A picture from a joined server arrives seconds after its row, as a square box that then takes the
   * picture's shape. A glide would show each of these changes as a move of the transcript.
   */
  function followAtOnce(): boolean {
    const now = performance.now();
    if (scroll.answerStreams()) answerSettleUntil = now + ANSWER_SETTLE_MS;
    return now < chatGlideAfter || now < mediaSettleUntil || now < answerSettleUntil;
  }
  /** True when a follow of this chat goes to the bottom at once, not with a glide. */
  function followJumps(element: HTMLDivElement): boolean {
    return followAtOnce() || element.scrollHeight - element.clientHeight - element.scrollTop > element.clientHeight;
  }
  let mediaSettleUntil = 0;
  let answerSettleUntil = 0;
  function mediaLoaded(): void {
    mediaSettleUntil = performance.now() + MEDIA_SETTLE_MS;
  }
  function stopChatGlides(): void {
    if (chatGlideFrame !== undefined) cancelAnimationFrame(chatGlideFrame);
    chatGlideFrame = undefined;
  }
  function holdChatGlides(): void {
    stopChatGlides();
    chatGlideAfter = performance.now() + CHAT_GLIDE_OPEN_DELAY_MS;
  }
  onCleanup(stopChatGlides);
  let lastPanelAgentId: string | undefined;
  const [quoteRequest, setQuoteRequest] = createSignal<QuoteRequest | undefined>(undefined);
  let lastRuntimeSettingsSignature: string | undefined;
  /** Gives `false` when no agent is open. A refused save rejects, so that its caller can show why. */
  async function saveAgentPatch(
    updates: Omit<UpdateAgentInput, "agentId">,
    targetAgentId = props.agent?.id,
  ): Promise<boolean> {
    const agentId = targetAgentId;
    if (!agentId) return false;
    await props.onUpdateAgent(agentId, updates);
    return true;
  }
  // The Speed select shows the new value while the save runs. The saved agent then holds it.
  const [fastModeDraft, setFastModeDraft] = createSignal<{ agentId: string; fastMode: boolean; ultrafast: boolean }>();
  const fastMode = () => {
    const draft = fastModeDraft();
    return draft && draft.agentId === props.agent?.id ? draft.fastMode : props.agent?.fastMode === true;
  };
  const ultrafast = () => {
    const draft = fastModeDraft();
    return draft && draft.agentId === props.agent?.id ? draft.ultrafast : props.agent?.ultrafast === true;
  };
  /**
   * The Speed select of the model pickers, in the chat header and in the agent settings: on this
   * computer, or on a joined server with `agent-speed-v1` or `agent-fast-mode-v1`. The picker shows it
   * only for a model that the host lists with a fast tier (Codex, and Claude since its client lists
   * `fast`). Only `agent-speed-v1` lists Ultrafast tiers and Claude models, so on an older host the
   * picker offers Standard and Fast, and no Claude fast mode.
   */
  const fastModeChange = () =>
    props.server?.kind === "local" ||
    serverSupportsCapability(props.server, AGENT_SPEED_CAPABILITY) ||
    serverSupportsCapability(props.server, AGENT_FAST_MODE_CAPABILITY)
      ? (next: boolean, nextUltrafast: boolean) => requestFastMode(next, nextUltrafast)
      : undefined;
  /**
   * The agent that waits for the user to confirm fast mode. Claude fast mode costs more per token, and
   * a Claude subscription pays for it from usage credits also when the plan has usage left.
   */
  const [fastModeConfirmation, setFastModeConfirmation] = createSignal<string>();
  function requestFastMode(next: boolean, nextUltrafast: boolean): void {
    const agentId = props.agent?.id;
    if (next && agentId && settingsProvider() === "claude") {
      setFastModeConfirmation(agentId);
      return;
    }
    void changeFastMode(next, nextUltrafast);
  }
  // The confirmation belongs to the agent on the screen. It ends when a different agent opens, so it
  // does not open again when the user comes back to that agent.
  createEffect(
    () => props.agent?.id,
    (agentId) => {
      if (agentId !== untrack(fastModeConfirmation)) setFastModeConfirmation(undefined);
    },
  );
  const fastModeConfirmationOpen = () => {
    const agentId = fastModeConfirmation();
    return agentId !== undefined && agentId === props.agent?.id;
  };
  function confirmFastMode(): void {
    if (!fastModeConfirmationOpen()) return;
    setFastModeConfirmation(undefined);
    void changeFastMode(true, false);
  }
  function cancelFastModeConfirmation(): void {
    setFastModeConfirmation(undefined);
  }
  async function changeFastMode(next: boolean, nextUltrafast: boolean): Promise<void> {
    const agentId = props.agent?.id;
    if (!agentId) return;
    const draft = { agentId, fastMode: next, ultrafast: next && nextUltrafast };
    setFastModeDraft(draft);
    setScopedComposerError(null);
    const { t, errorMessage } = currentText();
    let saved = false;
    let failure = t("composer.error.changeFastMode");
    try {
      saved = await saveAgentPatch({ fastMode: next, ...(draft.ultrafast ? { ultrafast: true } : {}) }, agentId);
    } catch (error) {
      failure = errorMessage(error, failure);
    }
    if (fastModeDraft() !== draft) return;
    setFastModeDraft(undefined);
    if (!saved && props.agent?.id === agentId) setScopedComposerError(failure);
  }

  onSettled(() => {
    const importSounds = createAttachmentImportSounds();
    const unsubscribeImport = conversationRuntime(props).agent.onAttachmentImport((event) => {
      if (event.type === "progress") {
        attachmentUploads.progress(event.requestId, event.sent);
        return;
      }
      // A retry runs again in the chat of the failed import, also when a side thread is open now.
      const retried = event.type === "started" ? attachmentUploads.get(event.requestId) : undefined;
      const threadKey = event.type === "started" ? undefined : threadComposer.releaseImport(event.requestId);
      if (event.type === "started") {
        // A side thread covers the agent's own chat, so a file dropped or picked there goes to the thread.
        if (!retried && threadComposer.openDraftKey() !== undefined) {
          const threadKey = threadComposer.openDraftKey();
          const target = currentTarget();
          if (threadComposer.claimImport(event.requestId, event.serverId)) {
            importSounds.started(event.requestId);
            // The chip of each file shows its progress, as in the agent's own chat.
            if (threadKey && target && event.files.length > 0)
              attachmentUploads.start(event.requestId, target, event.files, threadKey);
          }
          return;
        }
        const target = retried?.target ?? currentTarget();
        if (target?.serverId === event.serverId) {
          resources.importTargetAgents.set(event.requestId, target);
          clearConversationError(target);
          importSounds.started(event.requestId);
          // A set over the attachment limits names no files. Main refuses it whole, with a banner.
          if (event.files.length > 0) attachmentUploads.start(event.requestId, target, event.files);
        }
        syncAttachmentImports();
        setScopedComposerError(null);
      } else if (threadKey !== undefined) {
        attachmentUploads.remove(event.requestId);
        if (event.type === "error") {
          importSounds.cancel(event.requestId);
          // A side thread's chip has no Retry, so the files are not kept for one.
          conversationRuntime(props).agent.discardAttachmentImport?.(event.requestId);
          const { t, errorMessage } = currentText();
          actionToast.error(errorMessage(event.message, t("composer.upload.failed")));
        } else {
          // A cancelled import completes with no attachments.
          if (event.attachments.length > 0) importSounds.finished(event.requestId, "success");
          else importSounds.cancel(event.requestId);
          threadComposer.addFiles(threadKey, event.serverId, event.attachments);
        }
      } else if (event.type === "error") {
        const target = resources.importTargetAgents.get(event.requestId);
        resources.importTargetAgents.delete(event.requestId);
        syncAttachmentImports();
        if (target) {
          importSounds.finished(event.requestId, "error");
          // The chip of the file shows the failure, with Retry. An import with no chip has the banner.
          // Electron puts the IPC channel in front of the sentence; the chip and the banner show only the sentence.
          const { t, errorMessage } = currentText();
          const message = errorMessage(event.message, t("composer.upload.failed"));
          if (attachmentUploads.get(event.requestId)) attachmentUploads.fail(event.requestId, message);
          else
            setConversationErrors((current) => ({
              ...current,
              [composerDraftKey(target)]: message,
            }));
        } else importSounds.cancel(event.requestId);
        // Only a chip offers Retry, so the files of an import with none are not kept for one.
        if (!attachmentUploads.get(event.requestId))
          conversationRuntime(props).agent.discardAttachmentImport?.(event.requestId);
      } else {
        const target = resources.importTargetAgents.get(event.requestId);
        if (target) {
          // A cancelled import completes with no attachments.
          if (event.attachments.length > 0) importSounds.finished(event.requestId, "success");
          else importSounds.cancel(event.requestId);
          void addAttachments(event.attachments, target).finally(() => {
            resources.importTargetAgents.delete(event.requestId);
            attachmentUploads.remove(event.requestId);
            syncAttachmentImports();
          });
        } else {
          // The user removed the chip while the file uploaded, so the file lands nowhere.
          importSounds.cancel(event.requestId);
          syncAttachmentImports();
          for (const attachment of event.attachments) {
            void conversationRuntime(props).agent.discardDraftAttachment(attachment.id, event.serverId);
          }
        }
      }
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      // ⇧Esc focuses the message box; it closes nothing and cancels no edit.
      if (event.key !== "Escape" || event.shiftKey || event.defaultPrevented) return;
      // An open popover or menu, such as a routine chip, the model picker or the side panel's add
      // menu, closes on this key from a document listener that runs after this one. Closing the
      // panel under it too discards the edit the person was making.
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      )
        return;
      if (browserExpandedOpen() && !props.globalOverlayOpen) {
        event.preventDefault();
        setActiveRightPanel("browser");
        return;
      }
      if (threadSearchOpen() && sideThreadOpen()) {
        event.preventDefault();
        threadSearch.closeChatSearch();
        return;
      }
      // A side thread covers the search and the queued message edit of the agent's own chat. Escape in
      // the thread does not close or cancel what the user cannot see.
      if (chatSearchOpen() && !sideThreadOpen()) {
        event.preventDefault();
        closeChatSearch();
        return;
      }
      if (currentEditingDeliveryId() && !sideThreadOpen()) {
        void cancelQueuedMessageEdit();
        return;
      }
      setOpenReactionMessageId(null);
      setExpandedEmojiMessageId(null);
      hideBrowserPanel();
    };
    const closeActiveRemoteBrowserTab = (event: KeyboardEvent) => {
      if (
        props.server?.kind !== "remote" ||
        !screenOpen() ||
        props.browserVisibilitySuspended ||
        event.key.toLowerCase() !== "w" ||
        (!event.ctrlKey && !event.metaKey) ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const tab = activeBrowserTab();
      if (!tab) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void closeBrowserTab(tab.id);
    };
    // The reaction picker opens in a portal, outside `.message-actions`, so a press in it is not outside.
    const closeMessageMenus = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".message-actions, .reaction-picker")) return;
      setOpenReactionMessageId(null);
      setExpandedEmojiMessageId(null);
    };
    const keyboardTarget = conversationPanel?.ownerDocument ?? document;
    const keyboardWindow = keyboardTarget.defaultView ?? window;
    /**
     * A panel over the workspace content leaves this conversation mounted, so these
     * listeners stay on the document; `inert` on the covered markup does not reach
     * them. Escape would then cancel a queued-message edit the user cannot see -
     * restoring the previous draft and discarding the attachments added to it - and
     * the search shortcut would open a search behind the panel. Both belong to the
     * pane the user is looking at, and that is no longer this one.
     *
     * `closeActiveRemoteBrowserTab` needs no wrapper: it already returns early on
     * `browserVisibilitySuspended`, which the same panel sets.
     */
    const whenVisible = (handler: (event: KeyboardEvent) => void) => (event: KeyboardEvent) => {
      if (props.workspaceCovered) return;
      handler(event);
    };
    const escapeListener = whenVisible(closeOnEscape);
    const chatSearchListener = whenVisible(handleChatSearchShortcut);
    // The menu items and the keys of the shortcut list that act on the chat in view.
    const whenShown = (handler: () => boolean) => () => (props.workspaceCovered ? false : handler());
    /** The messages in view: the open side thread's, which covers the agent's own chat. */
    const shownMessages = (): readonly AgentMessage[] => {
      const thread = sideThreadOpen() ? props.threads?.conversation : undefined;
      if (!thread) return props.messages;
      return thread.messages.map((message) => toAgentMessage(message, thread.agentId));
    };
    const removeShortcutCommands = [
      onShortcutCommand(
        "findInChat",
        whenShown(() => {
          (sideThreadOpen() ? threadSearch : search).openChatSearch();
          return true;
        }),
      ),
      onShortcutCommand(
        "copyLastReply",
        whenShown(() => {
          const reply = lastAgentReply(shownMessages());
          const { t } = currentText();
          if (!reply) {
            actionToast.warning(t("app.shortcuts.noReply"), { id: "shortcut-copy" });
            return true;
          }
          // A failed copy shows its error by the message box, and sets no copied mark.
          void copyMessage(reply).then(() => {
            if (copiedMessageId() === reply.id)
              actionToast.success(t("app.shortcuts.copiedReply"), { id: "shortcut-copy" });
          });
          return true;
        }),
      ),
      onShortcutCommand(
        "copyLastCode",
        whenShown(() => {
          const reply = lastAgentReply(shownMessages());
          const code = reply ? lastCodeBlock(reply.body) : undefined;
          const { t, errorMessage } = currentText();
          if (reply?.partial) {
            actionToast.warning(t("chat.preview.copyLater"), { id: "shortcut-copy" });
            return true;
          }
          if (code === undefined) {
            actionToast.warning(t(reply ? "app.shortcuts.noCode" : "app.shortcuts.noReply"), { id: "shortcut-copy" });
            return true;
          }
          void writeClipboardText(code).then(
            () => actionToast.success(t("app.shortcuts.copiedCode"), { id: "shortcut-copy" }),
            (error: unknown) =>
              actionToast.error(errorMessage(error, t("chat.actions.copyFailed")), { id: "shortcut-copy" }),
          );
          return true;
        }),
      ),
      onShortcutCommand(
        "openModelPicker",
        whenShown(() => {
          // The model picker is a row of the agent settings, so the key opens them and then the picker.
          if (!props.agent || props.channel) return false;
          setActiveRightPanel("settings");
          openSettingsModelPicker(window);
          return true;
        }),
      ),
      onShortcutCommand(
        "stopAgent",
        whenShown(() => {
          // The open side thread's Stop, as its own button does, or the agent's own chat.
          if (sideThreadOpen()) {
            if (!props.threads?.conversation?.activeTurnId) return false;
            props.threads.onStop();
            return true;
          }
          if (!props.activeTurnId) return false;
          props.onStop();
          return true;
        }),
      ),
    ];
    keyboardTarget.addEventListener("keydown", escapeListener);
    keyboardWindow.addEventListener("keydown", closeActiveRemoteBrowserTab);
    keyboardTarget.addEventListener("keydown", chatSearchListener);
    window.addEventListener("pointerdown", closeMessageMenus);
    const readerInput = scrollElement;
    const endReaderDrag = () => {
      readerDragging = false;
    };
    readerInput?.addEventListener("wheel", readerWheel, { passive: true });
    readerInput?.addEventListener("touchmove", readerTouchMove, { passive: true });
    readerInput?.addEventListener("touchend", readerTouchEnd);
    readerInput?.addEventListener("touchcancel", readerTouchEnd);
    readerInput?.addEventListener("pointerdown", readerPointerDown);
    readerInput?.addEventListener("focusin", readerFocusIn);
    // Media events do not bubble. The capture phase sees them before the picture takes its shape.
    for (const type of MEDIA_LAYOUT_EVENTS) readerInput?.addEventListener(type, mediaLoaded, true);
    keyboardTarget.addEventListener("keydown", readerKeyDown);
    keyboardWindow.addEventListener("pointerup", endReaderDrag);
    keyboardWindow.addEventListener("pointercancel", endReaderDrag);
    let viewportHeight = scrollElement?.clientHeight ?? 0;
    scrollResizeObserver = new ResizeObserver(() => {
      updateVirtualScrollMargin();
      // A taller composer makes the chat shorter. The chat keeps its distance from the bottom in the
      // same frame, as in Grok Bot, so the last message moves with the composer and is never cut off.
      // A glide that is running keeps the distance that it has left.
      const viewportGrowth = scrollElement ? scrollElement.clientHeight - viewportHeight : 0;
      viewportHeight = scrollElement?.clientHeight ?? 0;
      if (scrollElement && stickToLatest && viewportGrowth < 0 && !readerScrollsUp())
        moveConversation(scrollElement, scrollElement.scrollTop - viewportGrowth);
      const contentGrew =
        scrollElement !== undefined && scrollElement.scrollHeight - scrollElement.clientHeight > lastMaxScrollTop;
      const readerAbove = scrollElement !== undefined && readerAboveShrinkingContent(scrollElement);
      if (scrollElement && stickToLatest) {
        if (!readerAbove) glideConversationBottom(scrollElement);
      }
      // An image or a preview that lays out after the opening grows a row above the divider. The chat
      // has no browser scroll anchoring, so without this the divider moves down out of view.
      // An input of the reader that waits for its scroll ends the hold, so the chat does not move first.
      else if (scrollElement && unreadOpening.holding && !readerIntent) {
        // A reply that the agent still writes grows below the view. The reader did not move the chat
        // since it opened, so the chat follows the reply, and the divider can go above the view.
        if (unreadOpening.settled && contentGrew && props.activeTurnId) {
          setStickToLatest(true);
          glideConversationBottom(scrollElement);
        } else scrollToUnreadDivider(scrollElement);
      }
      updateScrollFade();
      updateUnreadDividerVisibility();
    });
    if (scrollElement) scrollResizeObserver.observe(scrollElement);
    if (virtualRoot) scrollResizeObserver.observe(virtualRoot);
    if (agentActivitySlot) scrollResizeObserver.observe(agentActivitySlot);
    if (requiredInteractionElement) scrollResizeObserver.observe(requiredInteractionElement);
    requestAnimationFrame(() => {
      if (!scrollElement) return;
      updateVirtualScrollMargin();
      if (stickToLatest) followConversationBottom(scrollElement);
      updateScrollFade(scrollElement);
      updateUnreadDividerVisibility();
    });
    return () => {
      scrollResizeObserver?.disconnect();
      scrollResizeObserver = undefined;
      unsubscribeImport();
      importSounds.dispose();
      keyboardTarget.removeEventListener("keydown", escapeListener);
      keyboardWindow.removeEventListener("keydown", closeActiveRemoteBrowserTab);
      keyboardTarget.removeEventListener("keydown", chatSearchListener);
      for (const remove of removeShortcutCommands) remove();
      window.removeEventListener("pointerdown", closeMessageMenus);
      readerInput?.removeEventListener("wheel", readerWheel);
      readerInput?.removeEventListener("touchmove", readerTouchMove);
      readerInput?.removeEventListener("touchend", readerTouchEnd);
      readerInput?.removeEventListener("touchcancel", readerTouchEnd);
      readerInput?.removeEventListener("pointerdown", readerPointerDown);
      readerInput?.removeEventListener("focusin", readerFocusIn);
      for (const type of MEDIA_LAYOUT_EVENTS) readerInput?.removeEventListener(type, mediaLoaded, true);
      keyboardTarget.removeEventListener("keydown", readerKeyDown);
      keyboardWindow.removeEventListener("pointerup", endReaderDrag);
      keyboardWindow.removeEventListener("pointercancel", endReaderDrag);
    };
  });

  createEffect(
    () => ({
      request: props.messageFocusRequest,
      agentId: props.agent?.id,
      loaded: props.loaded,
      // Without a request, the effect does nothing, so it does not read and join every message id.
      messageIds: props.messageFocusRequest ? props.messages.map((message) => message.id).join("\u0000") : "",
      index: props.messageFocusRequest ? timelineIndexById().get(props.messageFocusRequest.messageId) : undefined,
    }),
    ({ request, agentId, loaded, index }) => {
      if (!request || request.agentId !== agentId || !loaded || handledMessageFocusRequests.has(request)) return;
      const focus = (frame: number) =>
        requestAnimationFrame(() => {
          if (handledMessageFocusRequests.has(request)) return;
          // A message in a group of agent messages has no row of its own, so the group row is the target.
          const messageId = CSS.escape(request.messageId);
          const target = scrollElement?.querySelector<HTMLElement>(
            `[data-chat-search-message="${messageId}"], [data-chat-search-group~="${messageId}"]`,
          );
          if (!target) {
            // A virtualized chat draws only the rows near the view, as after a tab opens at the latest
            // message. The row of the message is drawn first, then found in a later frame.
            if (index === undefined || frame >= MESSAGE_FOCUS_ROW_FRAMES) return;
            messageVirtualizer.scrollToIndex(index);
            focus(frame + 1);
            return;
          }
          handledMessageFocusRequests.add(request);
          // The message the user picked replaces the opening at the unread divider.
          unreadOpening = { ...unreadOpening, pending: false, holding: false };
          stickToLatest = false;
          // A page that loaded just before the request queued a scroll to the latest message. That scroll
          // must not move the transcript away from the message the user picked, so it is cancelled and
          // its other updates run here.
          if (latestScrollFrame !== undefined) cancelAnimationFrame(latestScrollFrame);
          if (latestScrollSettleFrame !== undefined) cancelAnimationFrame(latestScrollSettleFrame);
          latestScrollFrame = undefined;
          latestScrollSettleFrame = undefined;
          // A glide to the bottom that started before, as when a tab opens, also stops.
          stopChatGlides();
          updateVirtualScrollMargin();
          target.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" });
          updateScrollFade();
          updateUnreadDividerVisibility();
          // The rows above the message measure after this scroll, so the message centres again once.
          requestAnimationFrame(() => {
            if (stickToLatest || !target.isConnected) return;
            target.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" });
            updateScrollFade();
          });
        });
      focus(0);
    },
  );

  function quoteSelection(messageId: string, text: string) {
    // A passage past the message limit would make the composer drop it with the text after it.
    const quoted = limitedQuoteText(text);
    setQuoteRequest((current) => ({ id: (current?.id ?? 0) + 1, messageId, text: quoted }));
  }

  /*
   * What `@` can tag beside the agents: the agent's own browser tabs and its side threads that are
   * not closed, newest first. A channel has many agents, so it tags neither. A tab of an old agent run
   * has only an owner thread, and the host shares only a tab with an owner agent.
   */
  const taggableBrowserTabs = createMemo(() =>
    props.channel ? [] : browserTabs().filter((tab) => tab.ownerAgentId === props.agent?.id),
  );
  const taggableThreads = createMemo(() =>
    props.channel
      ? []
      : (props.threads?.tasks ?? [])
          .filter((task) => task.closedAt === null && !isInternalTask(task))
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
  );

  /** Shows the browser tab, or the side thread, that a tag names. A tab or a thread that is gone does nothing. */
  function openTaggedReference(kind: "tab" | "thread", id: string) {
    if (kind === "tab") {
      if (!browserTabs().some((tab) => tab.id === id)) return;
      if (activeBrowserTab()?.id !== id) activateBrowserTab(id);
      // The same gesture as a preview card: open the page, not the list of tabs.
      setActiveRightPanel("browser-expanded");
      return;
    }
    if (!props.threads?.tasks.some((task) => task.id === id && task.closedAt === null)) return;
    if (sideThreadIds().includes(id)) openPanelThread(id);
    else moveThreadToPanel(id);
  }

  /** The message that a quote jump opened. A long message draws only its start, and the passage can be later. */
  const [quotedMessageId, setQuotedMessageId] = createSignal<string | null>(null);

  /** Scrolls to the passage that a quote points to and marks it. A file passage opens in the side panel. */
  function openQuote(messageId: string, text: string) {
    // A part of the screen is in no message and no file, so there is nothing to show.
    if (isScreenQuoteId(messageId)) return;
    stopRevealingFileQuote();
    const file = fileQuoteTarget(messageId);
    if (file) {
      const shown = filePreviewOpen() && previewQuoteId() === fileQuoteId({ ...file, lines: undefined });
      if (shown || openQuotedFile(file)) revealFileQuote(document, file, text);
      return;
    }
    setQuotedMessageId(messageId);
    flush();
    if (showQuotedText(messageId, text)) setQuotedMessageId(null);
    else void revealQuote(messageId, text);
  }

  /* An attachment opens from its record, so it must be in a loaded message. */
  function openQuotedFile(file: FileQuoteTarget): boolean {
    if (file.source !== "attachment") {
      if (file.source === "shared") openSharedFile(file.path);
      // A channel quote names an absolute path, so its workspace gives the agent.
      else
        openWorkspaceFile(
          file.path,
          undefined,
          props.channel ? workspaceAgentOfPath(props.agents, file.path) : undefined,
        );
      return true;
    }
    const attachment = props.messages
      .flatMap((message) => message.attachments ?? [])
      .find((candidate) => candidate.id === file.attachmentId);
    if (!attachment) {
      setScopedComposerError(currentText().t("attachment.error.preview", { name: file.name }));
      return false;
    }
    void previewAttachment(attachment);
    return true;
  }

  /* A row far away is not drawn, and a message outside the loaded pages is loaded first. */
  async function revealQuote(messageId: string, text: string) {
    const agentId = props.agent?.id;
    const row = await replyJump.reveal(messageId, undefined, agentId);
    if (row && props.agent?.id === agentId) showQuotedText(messageId, text);
    // The message stays open for the reader; a later jump to it must open it again.
    setQuotedMessageId((current) => (current === messageId ? null : current));
  }

  function showQuotedText(messageId: string, text: string): boolean {
    const panel = conversationPanelElement();
    // A side thread covers the agent's own chat. The passage that is on screen is the one to mark.
    const blocks = (panel ? messageTextBlocks(panel, messageId) : []).filter(
      (block) => block.closest(".conversation-covered") === null,
    );
    const visible = blocks.length > 0 ? blocks : scrollElement ? messageTextBlocks(scrollElement, messageId) : [];
    const firstBlock = visible[0];
    if (!firstBlock) return false;
    const range = highlightQuotedText(visible, text);
    (range?.startContainer.parentElement ?? firstBlock).scrollIntoView({
      behavior: "auto",
      block: "center",
      inline: "nearest",
    });
    if (scrollElement?.contains(firstBlock)) {
      stickToLatest = false;
      unreadOpening.holding = false;
      updateScrollFade();
      updateUnreadDividerVisibility();
    }
    return true;
  }

  // The virtualizer publishes its first range and height after the page arrives. Follow when the
  // list has a height to scroll, without running the opening effects for each row measurement.
  const listReady = createMemo(() => messageVirtualizer.getTotalSize() > 0);
  createEffect(
    () => {
      const lastMessage = props.messages[props.messages.length - 1];
      return {
        agentId: props.agent?.id,
        serverId: props.server?.id ?? "local",
        activeTurnId: props.activeTurnId,
        queueSignature: props.queue?.deliveries.map((delivery) => `${delivery.id}:${delivery.status}`).join("|"),
        lastMessageBody: lastMessage?.body,
        lastMessageStatus: lastMessage?.status,
        deliverySignature: lastMessage?.exchange?.deliveries
          .map((delivery) => `${delivery.id}:${delivery.status}:${delivery.position}`)
          .join("|"),
        // The live page takes the place of a saved copy at once, as a first load does, and not in a glide.
        loaded: props.loaded ? (props.savedCopy ? ("saved" as const) : ("live" as const)) : ("none" as const),
        prompt: props.prompt,
        unreadCount: props.unreadCount,
        ready: listReady(),
      };
    },
    ({ agentId, serverId, unreadCount, loaded, ready }) => {
      currentUnreadCount = unreadCount;
      const conversationIdentity = `${serverId}:${agentId ?? ""}`;
      if (conversationIdentity !== lastConversationIdentity) {
        if (lastConversationIdentity !== undefined) closeChatSearch(false);
        lastConversationIdentity = conversationIdentity;
        setStickToLatest(true);
        holdChatGlides();
      }
      if (loaded !== lastLoaded) {
        lastLoaded = loaded;
        holdChatGlides();
      }
      if (latestScrollFrame !== undefined) cancelAnimationFrame(latestScrollFrame);
      if (latestScrollSettleFrame !== undefined) cancelAnimationFrame(latestScrollSettleFrame);
      const followLatest = stickToLatest;
      // A follow that would jump goes before the paint. Otherwise a chat whose rows arrive paints a
      // frame at the top of its first rows, and the follow in the next frame comes after that paint. A
      // chat with unread messages opens at the divider.
      if (ready && followLatest && unreadCount === 0 && scrollElement && followJumps(scrollElement)) {
        updateVirtualScrollMargin();
        followConversationBottom(scrollElement);
      }
      latestScrollFrame = requestAnimationFrame(() => {
        latestScrollFrame = undefined;
        if (!scrollElement) return;
        updateVirtualScrollMargin();
        if (followLatest) glideConversationBottom(scrollElement);
        updateScrollFade(scrollElement);
        updateUnreadDividerVisibility();
        latestScrollSettleFrame = requestAnimationFrame(() => {
          latestScrollSettleFrame = undefined;
          if (!scrollElement) return;
          // A later layout, such as the activity line, can leave the first follow short of the
          // bottom. Stay there only while this follow is still on; do not turn it back on.
          if (followLatest && stickToLatest) glideConversationBottom(scrollElement);
          updateScrollFade(scrollElement);
          updateUnreadDividerVisibility();
        });
      });
    },
  );

  function scrollToUnreadDivider(element: HTMLDivElement): void {
    const divider = unreadMessagesDivider;
    if (!divider?.isConnected) return;
    const readRow = divider.closest(".virtual-chat-row")?.previousElementSibling;
    const viewTop = element.getBoundingClientRect().top - element.scrollTop;
    const dividerTop = divider.getBoundingClientRect().top - viewTop;
    const readTop = readRow instanceof HTMLElement ? readRow.getBoundingClientRect().top - viewTop : dividerTop;
    // A long read row shows only its end, so the divider stays in view. An offset, not an index:
    // the virtualizer would otherwise move back to the divider row as rows measure.
    messageVirtualizer.scrollToOffset(Math.max(0, readTop, dividerTop - element.clientHeight / 3));
  }

  /*
   * A chat with unread messages opens at the divider, with the end of the last read row above it, so
   * the reader sees where they stopped. It runs after the effect above, so it cancels that effect's
   * follow. A boundary that the chat has not loaded yet waits for its page; a different boundary,
   * such as a message that arrives later, or a scroll by the reader ends the wait. After the opening,
   * the chat holds the divider in view while rows lay out, until the reader moves the chat.
   */
  createEffect(
    () => {
      const boundaryId = unreadBoundaryMessageId();
      const boundaryIndex = boundaryId ? timelineIndexById().get(boundaryId) : undefined;
      return {
        identity: `${props.server?.id ?? "local"}:${props.agent?.id ?? ""}`,
        // A saved copy opens at a divider that it holds. Without one, the opening waits for the live page.
        loaded: props.loaded && (!props.savedCopy || boundaryIndex !== undefined),
        boundaryId,
        boundaryIndex,
        ready: listReady(),
      };
    },
    ({ identity, loaded, boundaryId, boundaryIndex, ready }) => {
      if (identity !== unreadOpening.identity) {
        unreadOpening = { identity, pending: true, boundaryId: undefined, holding: false, settled: false };
      }
      // A later boundary, such as a message that arrived while the reader was away, is not where they opened.
      if (boundaryId !== unreadOpening.boundaryId) unreadOpening.holding = false;
      if (!unreadOpening.pending || !loaded) return;
      unreadOpening.boundaryId ??= boundaryId;
      if (!boundaryId || boundaryId !== unreadOpening.boundaryId || readerLeftLatest) {
        unreadOpening.pending = false;
        return;
      }
      if (boundaryIndex === undefined || !ready) return;
      unreadOpening.pending = false;
      unreadOpening.holding = true;
      stickToLatest = false;
      if (latestScrollFrame !== undefined) cancelAnimationFrame(latestScrollFrame);
      if (latestScrollSettleFrame !== undefined) cancelAnimationFrame(latestScrollSettleFrame);
      latestScrollFrame = undefined;
      latestScrollSettleFrame = undefined;
      // A virtualized chat draws only the rows near the view, so the divider row is drawn first.
      if (!unreadMessagesDivider?.isConnected) messageVirtualizer.scrollToIndex(boundaryIndex);
      const opening = unreadOpening;
      const openAtDivider = (settle: boolean) =>
        requestAnimationFrame(() => {
          // A scroll by the reader or a jump ends the hold, so it also cancels these frames.
          if (unreadOpening !== opening || !opening.holding || !scrollElement || !viewIsMounted()) return;
          if (readerIntent) {
            opening.settled = true;
            return;
          }
          // A scroll event that an earlier follow queued can land at the bottom before this frame.
          stickToLatest = false;
          // The first jump can still meet the previous page's height. Use the existing opening
          // frames to bring an unmounted divider into range. An older page can change its index.
          if (!unreadMessagesDivider?.isConnected) {
            const index = timelineIndexById().get(boundaryId);
            if (index !== undefined) messageVirtualizer.scrollToIndex(index);
          } else scrollToUnreadDivider(scrollElement);
          updateScrollFade(scrollElement);
          updateUnreadDividerVisibility();
          if (settle) opening.settled = true;
          else openAtDivider(true);
        });
      openAtDivider(false);
    },
  );

  onCleanup(() => {
    stopRevealingFileQuote();
    clearQuotedTextHighlight();
    if (latestScrollFrame !== undefined) cancelAnimationFrame(latestScrollFrame);
    if (latestScrollSettleFrame !== undefined) cancelAnimationFrame(latestScrollSettleFrame);
    clearReaderIntent();
  });

  createEffect(
    () => {
      const agent = props.agent;
      if (!agent) return null;
      const queued = agent.pendingRuntime;
      return {
        signature: [
          agent.id,
          agent.provider,
          agent.model,
          agent.reasoningEffort,
          queued?.provider,
          queued?.model,
          queued?.reasoningEffort,
          queued?.providerAccountId,
        ].join("\u0000"),
        provider: queued?.provider ?? agent.provider,
        model: queued?.model ?? agent.model,
        reasoningEffort: queued?.reasoningEffort ?? agent.reasoningEffort,
      };
    },
    (agent) => {
      if (!agent) return;
      const pendingSettings = resources.runtimeSettingsAttempts.get(
        untrack(() => agentConversationKey(props.server?.id ?? "local", props.agent?.id ?? "")),
      );
      const provider = agent.provider;
      if (
        pendingSettings?.pending &&
        (!isKnownAgentProvider(provider) ||
          !runtimeSettingsEqual(pendingSettings.settings, {
            provider,
            model: agent.model,
            reasoningEffort: agent.reasoningEffort,
          }))
      ) {
        setSettingsProvider(pendingSettings.settings.provider);
        setSettingsModel(pendingSettings.settings.model);
        setSettingsReasoning(pendingSettings.settings.reasoningEffort);
        return;
      }
      if (agent.signature === lastRuntimeSettingsSignature) return;
      lastRuntimeSettingsSignature = agent.signature;
      // A provider that this build does not know has no picker tab; the picker shows it from the agent.
      if (isKnownAgentProvider(provider)) setSettingsProvider(provider);
      setSettingsModel(agent.model);
      setSettingsReasoning(agent.reasoningEffort);
    },
  );

  /** Returns the panel mode of the agent after the reset. A read of `rightPanels` gives the new value after the flush only. */
  function resetPanelsForAgent(agentId: string | undefined, panel: RightPanelMode | undefined): RightPanelMode {
    const previousAgentId = lastPanelAgentId;
    lastPanelAgentId = agentId;
    clearRoutineSettingsRequest();
    resources.filePreviewRequestGeneration += 1;
    const preview = untrack(sidebarFilePreview);
    if (preview && preview.ownerAgentId !== agentId) {
      setSidebarFilePreview(null);
      setRightPanels((current) => ({ ...current, [preview.ownerAgentId]: "none" }));
    }
    if (!previousAgentId || !agentId || (panel !== "settings" && panel !== "file-preview" && panel !== "files"))
      return panel ?? "none";
    setRightPanels((current) => ({ ...current, [agentId]: "none" }));
    return "none";
  }

  /**
   * The side panel stays open or closed when another agent or channel opens. An open panel shows the last tab
   * of the new chat, or the list of panes. The browser full view and picture in picture stay as they are.
   * The change does not open a browser page: the address is still the one of the previous chat.
   */
  function keepSidePanelShown(agentId: string | undefined, panel: RightPanelMode): void {
    if (!agentId) return;
    if (untrack(sidePanelShown)) {
      if (panel === "none") showSidePanel(false);
    } else if (isSidePanelMode(panel)) setActiveRightPanel("none", agentId);
  }

  // One effect, so a settings request that selects the agent opens its panel after the agent change
  // closes the old one. As two effects, either order was possible.
  createEffect(
    () => {
      const agentId = conversationOwnerId(props);
      return { agentId, panel: agentId ? rightPanels()[agentId] : undefined, request: props.settingsRequest };
    },
    ({ agentId, panel, request }) => {
      const settingsRequested =
        request !== null && agentId === request.agentId && !handledSettingsRequests.has(request);
      if (agentId !== lastPanelAgentId) {
        const reset = resetPanelsForAgent(agentId, panel);
        if (!settingsRequested) keepSidePanelShown(agentId, reset);
        // The user can type to the agent they opened. Edit agent leaves the focus where it is, and a touch
        // screen does not open its keyboard over the transcript.
        if (agentId && !channel && !settingsRequested && !usesTouchLayout())
          setComposerFocusRequest((value) => value + 1);
      }
      // Only a change of this chat's panel records the state: the panels of other chats do not show.
      else if (panel === "none" || isSidePanelMode(panel)) setSidePanelShown(isSidePanelMode(panel));
      if (!request || !settingsRequested) return;
      handledSettingsRequests.add(request);
      if (request.routine) openRoutineSettings(request.routine);
      else setActiveRightPanel("settings", agentId);
    },
  );

  createEffect(
    () => ({
      agentId: props.agent?.id,
      activeTab: activeBrowserTab(),
      screenOpen: screenOpen(),
      activeBrowserTabId: props.activeBrowserTabId,
      onActivateBrowserTab: activateBrowserTab,
      suspended: props.browserVisibilitySuspended,
      // Read here, not in the callback: the prop can be a compiled memo, and the callback has no owner.
      browserDisabled: untrack(() => props.browserEnabled === false),
    }),
    ({ activeTab, screenOpen, activeBrowserTabId, onActivateBrowserTab, suspended, browserDisabled }) => {
      if (browserDisabled || suspended) return;
      setBrowserAddress(activeTab?.url ?? "https://www.google.com");
      if (screenOpen && activeTab && activeTab.id !== activeBrowserTabId) {
        onActivateBrowserTab(activeTab.id);
      }
    },
  );

  const browserPageVisible = () =>
    browserExpandedOpen() &&
    Boolean(browserSurface()) &&
    !props.browserVisibilitySuspended &&
    !props.globalOverlayOpen &&
    !props.remoteDesktopVisible;
  // A local tab's page is a native view above this window and would cut the toasts, so they wait
  // until the page is hidden. A host's tab shows in the window, under the toasts.
  createEffect(
    () => props.browserEnabled !== false && browserPageVisible() && !props.runtime && props.server?.kind === "local",
    (shown) => (shown ? holdNativeBrowserPage() : undefined),
  );
  let lastBrowserVisible = false;
  createEffect(
    () => ({
      agentId: props.agent?.id,
      // Tracked, so a switch to a server with no browser tears down the last view's observers.
      browserEnabled: props.browserEnabled !== false,
      surface: browserSurface(),
      visible: browserPageVisible(),
    }),
    ({ agentId, browserEnabled, visible, surface }) => {
      const generation = ++browserVisibilityGeneration;
      if (browserVisibilityFrame !== undefined) cancelAnimationFrame(browserVisibilityFrame);
      browserResizeObserver?.disconnect();
      browserResizeObserver = undefined;
      if (browserWindowResizeHandler) window.removeEventListener("resize", browserWindowResizeHandler);
      browserWindowResizeHandler = undefined;
      if (browserBoundsFrame !== undefined) cancelAnimationFrame(browserBoundsFrame);
      browserBoundsFrame = undefined;
      if (!browserEnabled) {
        lastBrowserVisible = false;
        return;
      }
      if (!visible) {
        if (lastBrowserVisible) {
          lastBrowserVisible = false;
          void conversationRuntime(props).browser.setVisible({ visible: false });
        }
        return;
      }
      browserVisibilityFrame = requestAnimationFrame(() => {
        browserVisibilityFrame = undefined;
        if (
          generation !== browserVisibilityGeneration ||
          props.agent?.id !== agentId ||
          !browserExpandedOpen() ||
          !surface?.isConnected
        ) {
          return;
        }
        const syncBounds = () => {
          if (
            generation !== browserVisibilityGeneration ||
            props.agent?.id !== agentId ||
            !browserExpandedOpen() ||
            !surface?.isConnected
          ) {
            return;
          }
          const bounds = surface.getBoundingClientRect();
          lastBrowserVisible = true;
          void conversationRuntime(props).browser.setVisible({
            visible: true,
            target: "main",
            bounds: {
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
            },
          });
        };
        syncBounds();
        const scheduleBoundsSync = () => {
          if (browserBoundsFrame !== undefined) cancelAnimationFrame(browserBoundsFrame);
          browserBoundsFrame = requestAnimationFrame(() => {
            browserBoundsFrame = undefined;
            syncBounds();
          });
        };
        browserResizeObserver = new ResizeObserver(scheduleBoundsSync);
        browserResizeObserver.observe(surface);
        if (conversationPanel) browserResizeObserver.observe(conversationPanel);
        browserWindowResizeHandler = scheduleBoundsSync;
        window.addEventListener("resize", browserWindowResizeHandler);
      });
    },
  );

  let lastBrowserPipOpen = false;
  createEffect(
    () => ({ agentId: props.agent?.id, open: browserPipOpen(), browserEnabled: props.browserEnabled !== false }),
    ({ open, browserEnabled }) => {
      if (!browserEnabled) {
        lastBrowserPipOpen = false;
        return;
      }
      if (!open) {
        if (lastBrowserPipOpen) {
          lastBrowserPipOpen = false;
          void conversationRuntime(props).browser.closePictureInPicture();
        }
        return;
      }
      lastBrowserPipOpen = true;
      void conversationRuntime(props)
        .browser.openPictureInPicture(untrack(browserPipBounds) ?? undefined)
        .then(saveBrowserPipBounds);
    },
  );

  const removeBrowserPictureInPictureListener = conversationRuntime(props).browser.onPictureInPictureEvent((event) => {
    if (event.type === "bounds-changed") {
      saveBrowserPipBounds(event.bounds);
      return;
    }
    setActiveRightPanel(event.type === "dock" ? "browser-expanded" : "none");
  });

  onCleanup(() => {
    browserVisibilityGeneration += 1;
    if (browserVisibilityFrame !== undefined) cancelAnimationFrame(browserVisibilityFrame);
    if (browserBoundsFrame !== undefined) cancelAnimationFrame(browserBoundsFrame);
    browserResizeObserver?.disconnect();
    if (browserWindowResizeHandler) window.removeEventListener("resize", browserWindowResizeHandler);
    removeBrowserPictureInPictureListener();
    if (props.browserEnabled !== false) {
      void conversationRuntime(props).browser.setVisible({ visible: false });
      void conversationRuntime(props).browser.closePictureInPicture();
    }
  });

  /** The built-in browser can open this link here: the browser is on, and the link is a page it shows. */
  function canOpenInBuiltInBrowser(url?: string): boolean {
    return (
      props.browserEnabled !== false &&
      !props.browserVisibilitySuspended &&
      (url === undefined || builtInBrowserPage(url))
    );
  }

  /**
   * Opens the link in a new tab of the built-in browser and shows the browser panel immediately so
   * clicks do not wait behind remote roundtrips. False when no tab opened. A joined server runs the
   * tab on the host. Other members with access can see it.
   */
  async function openInBuiltInBrowser(url: string): Promise<boolean> {
    return openUrlInBrowserPanel(url, {
      canOpen: canOpenInBuiltInBrowser,
      activePanel: activeRightPanel,
      hasBrowserPane: () => sidePanel().panes.includes("browser"),
      hasBrowserTabs: () => browserTabs().length > 0,
      hasPendingOpens: () => pendingBrowserTabs().length > 0,
      openAddress: (targetUrl) => openBrowserAddress(targetUrl, true),
      openBrowserPanel: () => setActiveRightPanel("browser"),
      restorePanel: (mode) => setActiveRightPanel(mode),
      removeBrowserPane: () => {
        removeSidePanelPane("browser");
      },
      hideBrowserPanel,
    });
  }

  // Warm the sole-owner check while the remote server is online so chat link clicks do not block
  // on a directory roundtrip, and clear cached status immediately when offline or role changes.
  createEffect(
    () => {
      const server = props.server;
      if (!props.openLinksInBrowser || server?.kind !== "remote") return undefined;
      return {
        id: server.id,
        role: server.role,
        state: server.state,
        connectionSequence: server.connectionSequence,
      };
    },
    (server) => {
      if (!server) return;
      if (server.role !== "owner" || server.state !== "online") {
        invalidateSoleServerOwner(server.id);
        return;
      }
      prefetchSoleServerOwner(server, serverAdminPort({ id: server.id, kind: "remote" }).listMembers);
    },
  );

  // The native menu of a link can open it in this chat's side panel. The person chose it, so it opens
  // on a joined server too, where the tab runs on the host.
  onCleanup(onOpenLinkInPanel(openInBuiltInBrowser));

  /**
   * `ownBrowser` skips the built-in browser: an account page, such as Google's verification page,
   * must open where the user signed in to the provider (#2419).
   */
  async function openExternalMessageUrl(url: string, options: { ownBrowser?: boolean } = {}) {
    const [pullKey] = options.ownBrowser ? [] : pullRequestKeysIn(url);
    if (pullKey && untrack(pullRequestSource)?.find(pullKey)) {
      showPullRequest(pullKey);
      return;
    }
    const target = currentTarget();
    const runtime = conversationRuntime(props);
    try {
      // A relayed sign-in always uses this computer. Only desktop chat views set openLinksInBrowser.
      if (!options.ownBrowser && props.openLinksInBrowser && canOpenInBuiltInBrowser(url)) {
        const server = props.server;
        const agentId = props.agent?.id;
        const channelHasNoTabOwner = () => channel && !props.agent && !channel.browserOwner();
        const usePanel =
          !channelHasNoTabOwner() &&
          (server?.kind !== "remote" || (await soleServerOwner(server, serverAdminPort(server).listMembers)));
        // The directory request can outlive this chat. Never open its URL in a different agent's tab.
        if (!viewIsMounted() || props.server?.id !== server?.id || props.agent?.id !== agentId) return;
        // A message click needs no room tab when no member can own it.
        if (channelHasNoTabOwner()) {
          await runtime.openUrl(url);
          return;
        }
        if (usePanel) {
          // The browser reports a failed tab. Do not send the same URL to a second browser.
          await openInBuiltInBrowser(url);
          return;
        }
      }
      if (target && runtime.agent.openMessageLink) {
        const page = await runtime.agent.openMessageLink({ agentId: target.agentId, url }, target.serverId);
        if (page) setMessageLinkRelay({ url, target, page });
      } else await runtime.openUrl(url);
    } catch (error) {
      setScopedComposerError(currentText().t("composer.error.openLink"), target, error);
    }
  }

  /** Opens the relayed sign-in page of a link again, after the user checked its host name. */
  async function openMessageLinkRelay(): Promise<void> {
    const relay = messageLinkRelay();
    if (!relay) throw new Error(currentText().t("error.mcp.relayEnded"));
    await conversationRuntime(props).openUrl(relay.url);
  }

  /** The address that the browser shows at the end of a relayed link sign-in. Main sends only its query. */
  async function pasteMessageLinkRelay(address: string): Promise<void> {
    const relay = messageLinkRelay();
    const paste = conversationRuntime(props).agent.pasteMessageLink;
    if (!relay || !paste) throw new Error(currentText().t("error.mcp.relayEnded"));
    await paste({ url: relay.url, address }, relay.target.serverId);
    if (messageLinkRelay() === relay) setMessageLinkRelay(null);
  }

  /** Ends the relayed sign-in of a link on the host. */
  function cancelMessageLinkRelay(): void {
    const relay = messageLinkRelay();
    setMessageLinkRelay(null);
    const cancel = conversationRuntime(props).agent.cancelMessageLink;
    if (relay && cancel) void cancel({ url: relay.url }, relay.target.serverId).catch(() => undefined);
  }

  /**
   * Dismiss the current chat's banner. Removes both the transient composer
   * error and the keyed conversation error for this chat only, so dismissal
   * never clears another chat and a dismissed banner does not reappear on
   * rerender, navigation, or reconnect unless a new error is recorded.
   */
  function dismissCurrentChatErrors(): void {
    const target = currentTarget();
    if (!target) return;
    clearChatErrors(target);
  }

  const currentChatConversationKey = createMemo(() => {
    const target = currentTarget();
    return target ? composerDraftKey(target) : null;
  });

  const setConversationPanelElement = (element: HTMLElement) => {
    conversationPanel = element;
  };
  const conversationPanelElement = () => conversationPanel;
  const setScrollElement = (element: HTMLDivElement) => {
    scrollElement = element;
    scrollFades.adopt(element);
    updateVirtualScrollMargin();
  };
  /*
   * Following the latest message again, by request or because the reader came back, ends the reader's hold.
   * A jump away, such as to a search match, holds the chat as a scroll up does: a smooth scroll starts at
   * the bottom, and its first scroll events must not follow the latest message again.
   */
  function setStickToLatest(value: boolean) {
    if (!value) {
      leaveLatest();
      return;
    }
    stickToLatest = true;
    readerLeftLatest = false;
    unreadOpening.holding = false;
    // The request is newer than an input that still waits for its scroll.
    clearReaderIntent();
  }
  /**
   * The reader moved up, so the chat stops following new content until the reader moves down again
   * or asks for the latest message. While a reply streams, the content grows many times a second and
   * each growth moves a following chat back to the bottom; a scroll of less than 80px still counts as
   * the bottom, and a scroll event that the chat's own follow queued can arrive after the reader's
   * input. So the reader decides, not the distance. The queued follow is cancelled too.
   */
  function leaveLatest() {
    readerLeftLatest = true;
    readerReturning = false;
    bottomsSinceLeft = [lastMaxScrollTop];
    stopFollowingLatest();
  }
  function stopFollowingLatest() {
    stickToLatest = false;
    unreadOpening.holding = false;
    if (latestScrollFrame !== undefined) cancelAnimationFrame(latestScrollFrame);
    if (latestScrollSettleFrame !== undefined) cancelAnimationFrame(latestScrollSettleFrame);
    latestScrollFrame = undefined;
    latestScrollSettleFrame = undefined;
    // A glide aims at the bottom of each frame, so it would pull the chat back from a jump target.
    stopChatGlides();
  }
  /**
   * Tab or a screen reader can move the focus to a control above the view. The chat then scrolls up
   * with no wheel, key, touch or drag, so the chat stops following, as after a jump to a search match.
   * A return to the bottom follows again. A click focuses without a scroll. Chromium scrolls before
   * `focusin`, so the chat is already above its last scroll event. A dialog or menu that closes gives
   * the focus back to its opener without a scroll; the opener can be above the view by then, and the
   * chat continues to follow.
   */
  function readerFocusIn() {
    if (readerDragging || !scrollElement) return;
    if (scrollElement.scrollTop < lastScrollTop) {
      stopFollowingLatest();
      updateScrollFade(scrollElement);
    }
    // A focus that moved the chat down also leaves the unread divider; the hold must not move the focus out of view.
    else if (scrollElement.scrollTop > lastScrollTop) unreadOpening.holding = false;
  }
  /**
   * Content that gets shorter, such as a plan that closes, keeps the bottom in view by itself when the
   * chat is at the bottom. A following chat that was more than 80px above the bottom was moved by a
   * scroll that the chat could not give to the reader. A follow would jump the chat to the old bottom,
   * and the content would then slide back as it gets shorter, so this resize does not follow. The chat
   * continues to follow: growth, or a follow that was queued before, still moves it to the bottom.
   */
  function readerAboveShrinkingContent(element: HTMLDivElement): boolean {
    const maxScrollTop = element.scrollHeight - element.clientHeight;
    const previousMaxScrollTop = lastMaxScrollTop;
    noteBottom(maxScrollTop);
    return (
      maxScrollTop < previousMaxScrollTop &&
      maxScrollTop - element.scrollTop > 1 &&
      previousMaxScrollTop - element.scrollTop > 80
    );
  }
  /**
   * A scroll is the reader's when the chat moves the way that the reader's last input asked, soon after
   * it, or while the reader drags the scroll bar or a text selection. Input that moves something else,
   * such as a code block that scrolls, a sideways swipe or a key in a field, does not move the chat.
   */
  const followReaderScroll = (element: HTMLElement) => {
    const moved = element.scrollTop - lastScrollTop;
    const maxScrollTop = element.scrollHeight - element.clientHeight;
    lastScrollTop = element.scrollTop;
    noteBottom(maxScrollTop);
    if (moved < 0 && (readerDragging || readerIntent?.up === true)) leaveLatest();
    else if (moved > 0 && (readerDragging || readerIntent?.up === false)) {
      readerReturning = true;
      // A scroll up ends the hold at the unread divider in `leaveLatest`; a scroll down ends it here.
      unreadOpening.holding = false;
    }
    if (readerLeftLatest) {
      // A small move down, as a finger makes when it leaves a trackpad, does not follow again.
      if (readerReturning && element.scrollTop >= Math.min(...bottomsSinceLeft) - READER_RETURN_PX) {
        readerLeftLatest = false;
        stickToLatest = true;
      }
      return;
    }
    // Distance only rejoins. A follow that has not yet landed, or a correction to the last row
    // above the activity line, can sit more than 80px from the real bottom while a turn runs.
    if (maxScrollTop - element.scrollTop <= 80) stickToLatest = true;
  };
  /** Content can grow between the reader's scroll and its event, so the bottom that the reader saw counts too. */
  function noteBottom(maxScrollTop: number) {
    lastMaxScrollTop = maxScrollTop;
    if (bottomsSinceLeft.at(-1) !== maxScrollTop)
      bottomsSinceLeft = [...bottomsSinceLeft, maxScrollTop].slice(-READER_RETURN_LAYOUTS);
  }
  /**
   * The reader asked to scroll up, and the browser has not reported the scroll yet. A follow in this
   * time would move the chat back to the bottom, and the scroll up would be lost.
   */
  function readerScrollsUp(): boolean {
    return readerIntent?.up === true;
  }
  function clearReaderIntent() {
    readerIntent = undefined;
    if (readerIntentFrame !== undefined) cancelAnimationFrame(readerIntentFrame);
    readerIntentFrame = undefined;
  }
  function noteReaderIntent(up: boolean) {
    readerIntent = { up, at: performance.now(), frames: 0 };
    // The reader takes the scroll: the content shows at its real place at once.
    stopChatGlides();
    readerIntentFrame ??= requestAnimationFrame(expireReaderIntent);
  }
  function expireReaderIntent() {
    readerIntentFrame = undefined;
    if (!readerIntent) return;
    readerIntent.frames += 1;
    if (readerIntent.frames < READER_INPUT_FRAMES || performance.now() - readerIntent.at < READER_INPUT_WINDOW_MS) {
      readerIntentFrame = requestAnimationFrame(expireReaderIntent);
      return;
    }
    readerIntent = undefined;
    // The input did not move the chat, so the chat goes to the content that arrived in this time.
    if (scrollElement && stickToLatest) glideConversationBottom(scrollElement);
  }
  function readerWheel(event: WheelEvent) {
    // Ctrl with the wheel zooms, and a sideways swipe can report a small vertical delta.
    if (event.ctrlKey || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const up = event.deltaY < 0;
    if (scrollElement && nestedScrollTakes(event.target, scrollElement, up)) return;
    noteReaderIntent(up);
  }
  function readerKeyDown(event: KeyboardEvent) {
    // A control that used the key, such as the rows of a trace dialog, did not scroll the chat. A key in
    // a side thread does not scroll the agent's own chat under it.
    if (event.defaultPrevented || sideThreadOpen()) return;
    // A key in a field, such as the composer, moves the caret. A scroll soon after it is not the reader's.
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    )
      return;
    if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") noteReaderIntent(true);
    else if (event.key === "ArrowDown" || event.key === "PageDown" || event.key === "End") noteReaderIntent(false);
    else if (event.key === " ") noteReaderIntent(event.shiftKey);
  }
  function readerTouchMove(event: TouchEvent) {
    const y = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
    // A finger that moves down scrolls the chat up.
    if (y !== undefined && lastTouchY !== undefined && y !== lastTouchY) {
      const up = y > lastTouchY;
      if (!scrollElement || !nestedScrollTakes(event.target, scrollElement, up)) noteReaderIntent(up);
    }
    lastTouchY = y;
  }
  function readerTouchEnd() {
    lastTouchY = undefined;
  }
  /* Only the main button drags. A context menu can take the release of another button. */
  function readerPointerDown(event: PointerEvent) {
    if (event.button === 0) {
      readerDragging = true;
      stopChatGlides();
    }
  }
  const setVirtualRootElement = (element: HTMLDivElement) => {
    virtualRoot = element;
    updateVirtualScrollMargin();
    scrollResizeObserver?.observe(element);
  };
  const setUnreadMessagesDividerElement = (element: HTMLDivElement) => {
    unreadMessagesDivider = element;
  };
  // The NEW line animates in when it shows a place that the last line did not mark: a chat that
  // opens at its unread messages, or Mark unread. The virtualizer draws a row again when it scrolls
  // back into view, and that draw shows the line at once.
  let animatedUnreadBoundary: string | undefined;
  const unreadDividerArrives = (): boolean => {
    const boundary = untrack(
      () => `${props.server?.id ?? "local"}:${conversationOwnerId(props) ?? ""}:${unreadBoundaryMessageId() ?? ""}`,
    );
    if (boundary === animatedUnreadBoundary) return false;
    animatedUnreadBoundary = boundary;
    return true;
  };
  const setAgentActivitySlotElement = (element: HTMLDivElement) => {
    agentActivitySlot = element;
    scrollResizeObserver?.observe(element);
  };
  const setRequiredInteractionElement = (element: HTMLElement | undefined) => {
    if (requiredInteractionElement) scrollResizeObserver?.unobserve(requiredInteractionElement);
    requiredInteractionElement = element;
    if (element) scrollResizeObserver?.observe(element);
  };
  const setBrowserSurfaceElement = (element: HTMLDivElement | undefined) => {
    setBrowserSurface(element);
  };
  const setAttachmentPickerElement = (element: HTMLInputElement) => {
    attachmentPicker = element;
  };
  const voiceVisit = createMemo(() =>
    JSON.stringify([props.server?.id, props.agent?.id, props.threads?.header.activeId, props.threads?.viewId]),
  );
  const [reservation, setReservation] = createSignal<{ visit: string; taskId: string }>();
  const voiceTarget = (): VoiceTarget | undefined => {
    const target = conversationTarget();
    if (target?.kind !== "agent") return undefined;
    const serverId = props.server?.id ?? "local";
    if (target.draft) {
      const held = reservation();
      return held && held.visit === voiceVisit()
        ? { serverId, agentId: target.agentId, taskId: held.taskId }
        : undefined;
    }
    // A selected task may still be loading. It must never become a call to the agent's own chat.
    if (!target.taskId && props.threads && props.threads.header.activeId !== MAIN_THREAD_ID) return undefined;
    return { serverId, agentId: target.agentId, taskId: target.taskId };
  };
  const draftVoice = () => props.threads?.open === null && !props.threads.starting;
  const supportsVoice = (thread: boolean) =>
    !props.runtime ||
    props.runtime.geminiLive !== undefined ||
    (props.runtime.liveVoice !== undefined &&
      (!thread || props.runtime.liveVoiceThreads === true) &&
      codexLiveAccess(props.agentStatus.providers) !== "signIn");
  const voiceConversationAvailable = () => {
    if (channel) return false;
    if (draftVoice())
      return (
        supportsVoice(true) &&
        (props.runtime
          ? !!props.runtime.reserveLiveThread
          : managedVoiceChoice("desktop") !== "local" &&
            (props.server?.kind !== "remote" || serverSupportsCapability(props.server, "live-voice-draft-v1")))
      );
    const target = voiceTarget();
    return !!target && supportsVoice(!!target.taskId);
  };
  const voiceConversationOpen = () => {
    const target = voiceTarget();
    return !!target && controller.voiceSessions.active(target);
  };
  let voiceAttempt = 0;
  let ownedVoice: VoiceTarget | undefined;
  const stopOwnedVoice = () => {
    voiceAttempt++;
    if (ownedVoice) controller.voiceSessions.stop(ownedVoice);
    ownedVoice = undefined;
  };
  onCleanup(stopOwnedVoice);
  let lastVisit = voiceVisit();
  createEffect(
    () => ({ visit: voiceVisit(), current: voiceTarget(), held: reservation() }),
    ({ visit, current, held }) => {
      if (lastVisit !== visit) voiceAttempt++;
      lastVisit = visit;
      if (
        ownedVoice &&
        (!current ||
          ownedVoice.serverId !== current.serverId ||
          ownedVoice.agentId !== current.agentId ||
          ownedVoice.taskId !== current.taskId)
      )
        stopOwnedVoice();
      if (held && held.visit !== visit) setReservation(undefined);
    },
  );
  // An ordinary conversation with Gemini may never need an agent. The task appears on its first tool.
  createEffect(
    () => {
      const held = reservation();
      if (!held || held.visit !== voiceVisit() || !props.threads?.tasks.some((task) => task.id === held.taskId)) return;
      return {
        held,
        header: props.threads.header,
        from: threadComposer.openDraftKey(),
        to: threadComposer.sideDraftKey(held.taskId),
      };
    },
    (ready) => {
      if (!ready || ready.held.visit !== voiceVisit()) return;
      if (ready.from && ready.to) threadComposer.moveDraft(ready.from, ready.to);
      ready.header.onOpen(ready.held.taskId);
    },
  );
  async function toggleVoiceConversation() {
    const target = voiceTarget();
    if (target && controller.voiceSessions.active(target)) {
      controller.voiceSessions.stop(target);
      return;
    }
    const agentId = props.agent?.id;
    if (!agentId || !voiceConversationAvailable()) return;
    const visit = voiceVisit();
    const attempt = ++voiceAttempt;
    const current = () => viewIsMounted() && voiceVisit() === visit && voiceAttempt === attempt;
    const serverId = props.server?.id ?? "local";
    const fresh = draftVoice();
    try {
      if (!props.runtime) {
        const gemini = useGeminiLive() && (await desktopGeminiLiveAvailable(serverId));
        if (!current()) return;
        if (gemini) {
          const choice = await managedVoiceNotice.ask("desktop");
          if (!choice || (fresh && choice !== "cloud")) return;
        } else if (
          fresh &&
          (!(await speechPort().voice.getSpeechSettings()).codexLive ||
            (props.server?.kind === "remote" && !serverSupportsCapability(props.server, "live-voice-thread-v1")) ||
            codexLiveAccess(props.agentStatus.providers) === "signIn")
        ) {
          if (current()) toast.error(currentText().t("error.team.liveVoiceUnsupported"));
          return;
        }
      } else if (props.runtime.geminiLive) {
        if ((await managedVoiceNotice.ask(props.runtime.managedVoice?.accountId ?? "desktop")) !== "cloud") return;
      }
      if (!current()) return;
      let next = target;
      if (fresh && !target) {
        const runtime = props.threads?.runtime?.current;
        const runOn = props.threads?.draftRunOn;
        const input = { agentId, ...(runtime ? { runtime } : {}), ...(runOn !== undefined ? { runOn } : {}) };
        const taskId = props.runtime
          ? await props.runtime.reserveLiveThread?.(input)
          : await window.pokebots.voice.reserveLiveThread(input, serverId);
        if (!taskId || !current()) return;
        setReservation({ visit, taskId });
        next = { agentId, serverId, taskId };
      }
      if (next && current()) {
        ownedVoice = next;
        controller.voiceSessions.start(next);
      }
    } catch {
      if (current()) toast.error(currentText().t("conversation.voice.error"));
    }
  }
  function endVoiceConversation(target: VoiceTarget) {
    if (controller.voiceSessions.active(target)) stopOwnedVoice();
  }
  // Focus the panel's thread first so the call pill, transcript and subsequent typed turns agree.
  function panelVoice(id: string) {
    if (channel || !supportsVoice(true) || !agentReady() || !props.threads?.side.thread(id)) return undefined;
    return {
      send: "start" as const,
      onToggle: () => {
        if (shownPanelThreadId() !== id) return;
        movePanelThreadToChat(id);
        flush();
        if (viewIsMounted() && voiceTarget()?.taskId === id) void toggleVoiceConversation();
      },
    };
  }
  /**
   * Sends one spoken turn to a side thread of the agent. The thread list is of the agent that this view
   * shows, so a turn for a thread of another agent is not sent.
   */
  const sendToThread = (target: VoiceTarget & { taskId: string }, text: string): Promise<boolean> => {
    if (
      props.agent?.id !== target.agentId ||
      (props.server?.id ?? "local") !== target.serverId ||
      !controller.voiceSessions.active(target)
    )
      return Promise.resolve(false);
    const thread = props.threads?.side.thread(target.taskId);
    return thread ? thread.onSend(text, []) : Promise.resolve(false);
  };
  /** Starts a voice conversation with an agent's chat or side thread. It ends with the owner that calls this. */
  const startVoiceConversation = (target: VoiceTarget) => {
    const taskId = target.taskId;
    const thread = taskId ? untrack(() => props.threads?.side.thread(taskId)?.task) : undefined;
    return createVoiceConversation({
      agentId: target.agentId,
      serverId: props.server?.id ?? "local",
      voice: conversationRuntime(props).voice,
      submit: (draft, conversationTarget, submittedSnapshot, voice) =>
        taskId
          ? sendToThread({ ...target, taskId }, draft.text)
          : actions.submitMessage(draft, conversationTarget, submittedSnapshot, voice),
      ...(thread ? { thread: { taskId: thread.id, threadId: thread.threadId } } : {}),
      serverOnline: () => props.server?.kind !== "remote" || props.server.state === "online",
      progressUpdate: (message) => isNarrationItemId(message.id, props.agent?.provider),
    });
  };

  const singleSettingsPane = createMemo(
    () =>
      !channel &&
      activeRightPanel() === "settings" &&
      !sidePanel().maximized &&
      sidePanel().panes.length === 1 &&
      sidePanel().panes[0] === "settings" &&
      (props.threads?.side.tabs.length ?? 0) === 0 &&
      sidePanel().files.length === 0,
  );

  return {
    sideThreadOpen,
    threadSearch,
    threadSearchOpen,
    threadSearchQuery,
    threadSearchMatches,
    activeThreadSearchIndex,
    setThreadSearchQuery,
    setThreadScrollElement,
    threadComposer,
    threadQueue,
    threadFocusRequest,
    requestThreadFocus,
    branchThread,
    startNewThread,
    threadVoiceLiveText,
    threadVoiceFinalizing,
    threadVoiceFailure,
    threadVoiceOwned,
    replyJump,
    messagePins,
    voiceTarget,
    panelVoice,
    managedVoiceNotice,
    conversationTarget,
    voiceConversationAvailable,
    voiceConversationOpen,
    toggleVoiceConversation,
    endVoiceConversation,
    startVoiceConversation,
    sideQuestionAvailable,
    sideQuestion,
    setSideQuestionDraft,
    openSideQuestion,
    askSideQuestion,
    conversationPanelElement,
    setAgentActivitySlotElement,
    setBrowserSurfaceElement,
    setChatSearchInputElement,
    setConversationPanelElement,
    setAttachmentPickerElement,
    setScrollElement,
    setStickToLatest,
    followReaderScroll,
    setUnreadMessagesDividerElement,
    unreadDividerArrives,
    setVirtualRootElement,
    activeBrowserControl,
    actingBrowserControl,
    activeBrowserTab,
    allBrowserTabs,
    pendingBrowserTabs,
    browserTakeoverPreview,
    browserTakeoverResolution,
    browserTakeoverTab,
    respondToBrowserTakeover,
    openBrowserTakeoverTab,
    openWaitingAgent,
    canOpenBrowserTakeoverTab,
    localSignIn,
    activeChatSearchIndex,
    agentActivity,
    runningTurnRuntime,
    agentReady,
    agentStarting,
    canSend,
    providerUpdateRequired,
    agentActivitySpaceReserved,
    activateBrowserTab,
    showBrowserTabOf,
    browserTabOwner,
    attachmentAction,
    attachmentDownloads,
    attachmentBusy,
    uploadFailed,
    currentUploads,
    threadUploads,
    removeUpload,
    retryUpload,
    browserAddress,
    browserSidebarOpen,
    browserExpandedOpen,
    browserControlAgent,
    browserControlForTab,
    browserControllerForTab,
    browserTabs,
    chatSearchMatches,
    chatSearchOpen,
    chatSearchQuery,
    chatSearchTotal,
    closeBrowserTab,
    takeBrowserControl,
    releaseBrowserControl,
    browserTeach,
    canTeachBrowserTask,
    openBrowserTeach,
    closeBrowserTeach,
    startBrowserTeach,
    stopBrowserTeach,
    closeChatSearch,
    clearNewMessages,
    closeShownSidePanelFile,
    composerError: currentComposerError,
    currentComposerError,
    currentChatError,
    currentChatErrorReference,
    currentChatErrorRun,
    currentChatErrorLink,
    currentChatErrorDetails,
    currentChatConversationKey,
    dismissCurrentChatErrors,
    dismissAwaitingReplies,
    clearComposerError,
    setComposerErrorForTarget,
    clearChatErrors,
    composerFocusRequest,
    composerHasContent,
    copiedMessageId,
    quotedMessageId,
    copyMessage,
    messageText,
    pasteFiles,
    releaseCutAttachments,
    clearSubmittedDraft,
    currentDraft,
    currentTarget,
    currentConversationError,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    dropActive,
    editQueuedMessage,
    editingDeliveryId: currentEditingDeliveryId,
    cancelQueuedMessageEdit,
    editingPendingSave,
    sendStarting,
    expandedEmojiMessageId,
    scrollFades,
    filesOpen,
    activeRightPanel,
    panelSubagentId,
    shownSubagentId,
    shownPanelThreadId,
    openPanelThread,
    closePanelThread,
    movePanelThreadToChat,
    sidePanelThreads,
    moveThreadToPanel,
    toggleSubagentPanel,
    sidePanel,
    sidePanelOpen,
    singleSettingsPane,
    setSidePanelMaximized,
    openSidePanelPane,
    pullRequestSource,
    openPullRequest,
    openPullRequestKey,
    messageWithCards,
    showPullRequest,
    shiply,
    shiplyPane,
    showShiplyPane,
    shiplyPickerOpen,
    setShiplyPickerOpen,
    toggleSidePanel,
    closeSidePanelPane,
    openSidePanelFile,
    moveSidePanelFile,
    closeSidePanelFile,
    filePreviewOpen,
    handleChatSearchShortcut,
    hideBrowserPanel,
    jumpToLatestMessage,
    jumpToUnreadMessages,
    markMessageSeen,
    markUnreadMessages,
    markingRead,
    messageVirtualizer,
    timelineMessages,
    toggleRoutineRun,
    toggleAgentMessage,
    toggleDaySummary,
    updateAnswers,
    timelineIndexById,
    unreadBoundaryMessageId,
    moveChatSearch,
    newMessageCount,
    openAttachmentPicker,
    choosePhotos,
    openBrowserAddress,
    openExternalMessageUrl,
    canOpenInBuiltInBrowser,
    openInBuiltInBrowser,
    messageLinkRelay,
    openMessageLinkRelay,
    pasteMessageLinkRelay,
    cancelMessageLinkRelay,
    openReactionMessageId,
    openRoutineSettings,
    openRoutineRunMessage,
    openSharedFile,
    openSidebarFileExternally,
    downloadSidebarFile,
    downloadMessageImageFile,
    revealSidebarFile,
    openThreadFile,
    openWorkspaceFile,
    openWorkspaceFolder,
    openWorkspaceFolderEntry,
    previewQuoteId,
    previewFileKey,
    previewWorkspaceAgentId,
    sidebarFileBack,
    openSidebarFileBack,
    awaitingReplies,
    channel,
    pendingSends,
    pendingSendFor,
    pendingSendIsHeld,
    retryPendingSend,
    editPendingSend,
    dismissPendingSend,
    presentedQueueDeliveries,
    previewAttachment,
    props,
    queuePanelVisible,
    queueOpen,
    renderedQueueDeliveries,
    reactToMessage,
    navigateBrowserTab,
    reloadBrowserTab,
    stopBrowserTab,
    setBrowserColorScheme,
    removeAttachment,
    renderedAgentActivity,
    activeStepActivity,
    providerSilentMinutes,
    providerOffline,
    agentProviderName,
    reorderPresentedQueue,
    replyTarget,
    replyToMessage,
    addPageText,
    setPageContext,
    skillSettingsRequest,
    openSkillSettings,
    instructionsSettingsRequest,
    openInstructionsSettings,
    changeMarkerActions,
    chatsTabRequest,
    openChatsTab,
    agentSettingRowRequest,
    openAgentSettingRow,
    handleAgentSettingRowRequest,
    routineSettingsRequest,
    updateRuntimeSettings,
    scheduleUnreadDividerVisibilityUpdate,
    screenOpen,
    selectAndConfirmModel,
    selectAndConfirmReasoning,
    sendSelectionInstruction,
    sendCardMessage,
    sendCardFile,
    saveSkillSuggestion,
    quoteRequest,
    quoteSelection,
    openQuote,
    taggableBrowserTabs,
    taggableThreads,
    openTaggedReference,
    setActiveRightPanel,
    setBrowserAddress,
    setChatSearchQuery,
    setComposerError: setScopedComposerError,
    changeFastMode,
    fastMode,
    ultrafast,
    fastModeChange,
    fastModeConfirmationOpen,
    confirmFastMode,
    cancelFastModeConfirmation,
    setComposerFocusRequest,
    setDropActive,
    setExpandedEmojiMessageId,
    setOpenReactionMessageId,
    setRequiredInteractionElement,
    registerPromptComposerAnswer,
    handleRoutineSettingsRequest,
    setShowComposerActions,
    settingsModel,
    settingsProvider,
    settingsOpen,
    settingsReasoning,
    setSidePanelWidth,
    sidePanelWidth,
    sidebarFilePreview,
    showBrowserPip,
    showComposerActions,
    showScrollToLatest,
    startVoiceRecording,
    startThreadVoiceRecording,
    stopVoiceRecording,
    stopVoiceRecordingAndSend,
    cancelVoiceRecording,
    submitComposer,
    steerComposer,
    submitOpposite,
    hostSteers,
    composerAnswersPrompt,
    submitting,
    threadUnreadChip,
    setThreadUnreadChip,
    unreadDividerVisible,
    unreferencedDraftAttachments,
    rowDraftAttachments,
    currentPastePreviews,
    updateCurrentDraft,
    updateScrollFade,
    updateTeamTyping,
    updateUnreadDividerVisibility,
    voiceElapsedSeconds,
    voiceLevels,
    voiceLimitNotice,
    dismissVoiceLimitNotice,
    voiceLiveText,
    voiceFinalizing,
    voiceFailure,
    voicePhase,
    voiceModelProgress,
  };
}

export type ConversationViewScope = ReturnType<typeof createConversationViewScope>;

export const ConversationViewScopeContext = createContext<ConversationViewScope>();

export function useConversationViewScope(): ConversationViewScope {
  const scope = useContext(ConversationViewScopeContext);
  if (!scope) throw new Error("Conversation view scope is unavailable outside ConversationView.");
  return scope;
}
