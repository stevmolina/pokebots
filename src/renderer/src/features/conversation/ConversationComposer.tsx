import { agentSteersTurns, isKnownAgentProvider } from "@pokebots/contracts/agent-providers";
import { supportedAttachmentExtensions } from "@pokebots/contracts/attachment-files";
import {
  type AccountUsageLimit,
  canPreviewAttachment,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  routineRunsTurn,
} from "@pokebots/contracts/ipc";
import { ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/artifact-request-v1";
import {
  CLAUDE_ARTIFACT_REQUEST_CAPABILITY,
  TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY,
  TEAM_EML_ATTACHMENTS_CAPABILITY,
  TEAM_MEDIA_ATTACHMENTS_CAPABILITY,
  TEAM_MP4_ATTACHMENTS_CAPABILITY,
  TEAM_SVG_ATTACHMENTS_CAPABILITY,
  TEAM_ZIP_ATTACHMENTS_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { sourceText } from "@pokebots/i18n/source";
import { spentUsageWindow } from "@pokebots/team-client/plan-limits";
import { Button, CopyButton, Input, toast } from "@pokebots/ui";
import { createEffortShortcut, ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import { AwaitingReplies, composerProgress } from "@pokebots/ui/features/conversation/AwaitingReplies";
import { BackgroundWorkers } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import { ComposerAddMenu, ComposerArtifactChip } from "@pokebots/ui/features/conversation/ComposerAddMenu";
import { ComposerAttachmentRow } from "@pokebots/ui/features/conversation/ComposerAttachmentRow";
import { ComposerEditor } from "@pokebots/ui/features/conversation/ComposerEditor";
import { ComposerErrorBanner } from "@pokebots/ui/features/conversation/ComposerErrorBanner";
import {
  ComposerNotice,
  ComposerUpdateNotice,
  ComposerUsageLimitNotice,
} from "@pokebots/ui/features/conversation/ComposerNotice";
import { ComposerReplyPreview } from "@pokebots/ui/features/conversation/ComposerReplyPreview";
import { ComposerSendControl, type ComposerSendVoice } from "@pokebots/ui/features/conversation/ComposerSendControl";
import { ComposerStackCard } from "@pokebots/ui/features/conversation/ComposerStackCard";
import {
  ComposerCompactionNotice,
  ContextUsageMeter,
  contextUsageView,
} from "@pokebots/ui/features/conversation/ContextUsage";
import { ComposerVoiceControls } from "@pokebots/ui/features/conversation/VoiceRecordingMorph";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, createStore, Loading, lazy, onSettled, Show } from "solid-js";
import { reportErrorBanner, reportNotification } from "../../error-reports";
import {
  currentDevicePlatform,
  deviceSendShortcut,
  sendShortcutAriaKey,
  sendShortcutHintKey,
} from "../../send-shortcut-preference";
import { readableAgentError } from "../agents/agent-error-text";
import { machineState } from "../servers/machines-store";
import { onShortcutCommand } from "../shortcuts/shortcut-commands";
import { useAgentModelPicker } from "./agent-model-picker";
import { backgroundWorkerItems } from "./background-worker-items";
import { createComposerResize } from "./composer-resize";
import { createConnectCard } from "./connect-card";
import { resendClientMessageId } from "./connect-card-model";
import { useConversationController } from "./conversation-controller-context";
import { composerDraftKey } from "./conversation-keys";
import { useConversationViewScope } from "./conversation-scope";
import { useConversationSurface } from "./conversation-surface";
import { currentConversationTarget } from "./stores/composer-store";
import { pendingSendRetrySafe } from "./stores/pending-send-store";

// Module scope: the composer remounts on navigation, and a dismissed notice must stay dismissed.
const [dismissedCompactions, setDismissedCompactions] = createSignal<Record<string, string>>({});
// Keyed by provider account, then by chat: a recovered window clears every chat of that account.
const [dismissedUsageLimits, setDismissedUsageLimits] = createStore<Record<string, Record<string, string>>>({});

/** @internal Stable HMR boundary for conversation composer. */
/** How long a joined server is away before the notice above the message box says so. */
const RECONNECT_NOTICE_DELAY_MS = 2000;

export function ConversationComposer() {
  const {
    agentReady,
    agentStarting,
    canSend,
    providerUpdateRequired,
    attachmentAction,
    attachmentBusy,
    uploadFailed,
    awaitingReplies,
    toggleSubagentPanel,
    dismissAwaitingReplies,
    openWaitingAgent,
    composerFocusRequest,
    composerHasContent,
    currentChatConversationKey,
    currentChatError,
    currentChatErrorReference,
    currentChatErrorRun,
    currentChatErrorLink,
    currentChatErrorDetails,
    currentDraft,
    dismissCurrentChatErrors,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    editQueuedMessage,
    cancelQueuedMessageEdit,
    editingDeliveryId,
    editingPendingSave,
    openAttachmentPicker,
    pasteFiles,
    presentedQueueDeliveries,
    previewAttachment,
    openExternalMessageUrl,
    props,
    quoteRequest,
    openQuote,
    taggableBrowserTabs,
    taggableThreads,
    openTaggedReference,
    queuePanelVisible,
    queueOpen,
    renderedQueueDeliveries,
    removeAttachment,
    reorderPresentedQueue,
    replyTarget,
    setComposerFocusRequest,
    setAttachmentPickerElement,
    setShowComposerActions,
    showComposerActions,
    startVoiceRecording,
    stopVoiceRecording,
    cancelVoiceRecording,
    submitComposer,
    steerComposer,
    submitOpposite,
    hostSteers,
    composerAnswersPrompt,
    submitting,
    currentTarget,
    pendingSends,
    retryPendingSend,
    rowDraftAttachments,
    currentPastePreviews,
    updateCurrentDraft,
    updateTeamTyping,
    voiceElapsedSeconds,
    voiceLevels,
    voiceLimitNotice,
    dismissVoiceLimitNotice,
    voiceLiveText,
    voiceFinalizing,
    voiceFailure,
    voicePhase,
    voiceModelProgress,
    sideQuestionAvailable,
    openSideQuestion,
    voiceConversationAvailable,
    voiceConversationOpen,
    toggleVoiceConversation,
    sendStarting,
    channel,
    sideThreadOpen,
    shiply,
    setShiplyPickerOpen,
  } = useConversationViewScope();
  const modelPicker = useAgentModelPicker("composer");
  const effortShortcut = createEffortShortcut();
  const { t, sourceText: localizeSourceText } = useText();
  const messageLabel = () =>
    channel
      ? (channel.placeholder?.() ?? t("channel.composer.placeholder", { name: channel.name() }))
      : props.agent?.name
        ? t("composer.placeholder.message", { name: props.agent.name })
        : t("composer.placeholder.messageAgent");
  const [skillPickerRequest, setSkillPickerRequest] = createSignal(0);
  /** A skill belongs to one agent, and a channel message goes to the agents it routes to. */
  const pickSkill = () => (channel ? undefined : () => setSkillPickerRequest((current) => current + 1));
  /**
   * The draft goes to the side question, so that the chat gets nothing of it. A draft with attachments
   * stays: the side question cannot send files.
   */
  const askSideQuestion = () => {
    if (channel || !sideQuestionAvailable()) return undefined;
    return () => {
      const draft = currentDraft();
      const text = draft.attachments.length === 0 ? draft.text : "";
      if (text) updateCurrentDraft({ text: "" });
      openSideQuestion(text);
    };
  };
  /**
   * With nothing to send, Send starts a voice conversation, as on mobile. While the conversation runs,
   * the same button ends it. When Send cannot send to the agent, Send stays and is disabled.
   */
  const sendVoice = (): ComposerSendVoice | undefined => {
    if (!props.agent || !voiceConversationAvailable()) return undefined;
    if (composerHasContent() || editingDeliveryId() || voicePhase() !== "idle") return undefined;
    if (attachmentBusy() || uploadFailed() || submitting() || !agentReady() || providerUpdateRequired())
      return undefined;
    if (voiceConversationOpen()) return "end";
    // Between a send and its turn, Send stays, so the voice icon does not show for a moment before Stop.
    return sendStarting() ? undefined : "start";
  };
  // A pending Save keeps its exact request for retry. Block changes until retry or cancel.
  const artifactAvailable = () =>
    !channel &&
    props.agent?.provider === "claude" &&
    (props.server?.kind !== "remote" ||
      Boolean(
        props.server.compatibility?.capabilities.includes(ARTIFACT_REQUEST_CAPABILITY) ||
          props.server.compatibility?.capabilities.includes(CLAUDE_ARTIFACT_REQUEST_CAPABILITY),
      ));
  const savePending = () => Boolean(editingDeliveryId() && editingPendingSave());
  /** The composer parts that every chat has: the side threads get the same ones. */
  const surface = useConversationSurface("chat");
  const uploadFiles = () => surface.uploads()?.files ?? [];
  const composerAttachmentRow = () =>
    rowDraftAttachments().length > 0 || currentPastePreviews().length > 0 || uploadFiles().length > 0;
  const composerResize = createComposerResize({
    full: () => currentDraft().text.includes("\n") || composerAttachmentRow(),
    empty: () => currentDraft().text.length === 0,
    conversationKey: () => currentChatConversationKey() ?? "",
  });
  // A provider start, restart or server reconnect is short. Keys typed in it must not drop, so only a
  // lasting stop locks the text. Sending still waits for the agent. Without an agent, no draft keeps the text.
  const editorLocked = () => !agentReady() && !((props.agent || channel) && agentStarting());
  /** The server that this message will wait for: it does not answer now, and the outbox can hold the message. */
  const waitedServer = () => {
    const server = props.server;
    return props.sendsWaitForHost && canSend() && server && server.state !== "online" ? server : undefined;
  };
  /** What the message waits for: an offline computer, or a connection that comes back by itself. */
  const waitText = (server: NonNullable<ReturnType<typeof waitedServer>>) =>
    machineState(server) === "offline"
      ? t("server.connection.offline", { name: server.name })
      : t("server.connection.reconnecting", { name: server.name });
  /** Why the agent is not ready. The empty message box shows it, and Send while it is off. */
  const notReadyText = () => {
    const waited = waitedServer();
    if (waited) return waitText(waited);
    if (props.agentsConnecting) return t("common.connecting");
    // The host answers and only its status is late, so a message goes out at once.
    if (canSend()) return messageLabel();
    if (!props.runtime && props.server?.kind !== "remote") return t("composer.placeholder.cliSetup");
    // A host reports "starting" until its own status arrives. That is not news about the provider, so the
    // composer keeps saying it connects.
    if (props.server?.state === "online")
      return agentStarting() ? t("common.connecting") : t("composer.placeholder.hostSetup");
    if (props.server?.hostedSleep === "sleeping") return t("composer.placeholder.hostSleeping");
    if (props.server?.hostedSleep === "waking") return t("composer.placeholder.hostWaking");
    return t("composer.placeholder.connectHost");
  };
  /** A short drop mends itself, so the reconnect notice waits this long. */
  const [longWait, setLongWait] = createSignal(false);
  createEffect(
    () => waitedServer()?.id,
    (serverId) => {
      setLongWait(false);
      if (!serverId) return;
      const timer = setTimeout(() => setLongWait(true), RECONNECT_NOTICE_DELAY_MS);
      return () => clearTimeout(timer);
    },
  );
  /** Shown while the user writes. The empty box says the same in its placeholder. */
  const reconnectNotice = () => (longWait() && composerHasContent() ? waitedServer() : undefined);
  // Each chat gets its own queue panel. One shared panel animated the rows and the height of the
  // previous chat's queue into this one, and the chat jumped while it resized (#3770). The keyed
  // <Show> builds its child again only when the child function takes the key as a parameter.
  const queueOwner = () => {
    const target = currentConversationTarget(props);
    return target && `${target.serverId}:${target.agentId}`;
  };
  const controller = useConversationController();
  /** Fix on a thank-you card put a request in this draft. The notice stays until a send, Cancel or an empty draft. */
  const feedbackFix = () => {
    const target = currentConversationTarget(props);
    if (!target || channel) return undefined;
    const fix = controller.feedbackFixes()[composerDraftKey(target)];
    return fix && currentDraft().text.trim() ? { target, fix } : undefined;
  };
  // A slot that closes keeps the last rows in place, so the whole panel goes down behind the input in
  // one move, the way it came up. In a slot that stays open, a row that goes leaves on its own.
  const queueRows = () => (queueOpen() ? presentedQueueDeliveries() : renderedQueueDeliveries());
  // A channel has many speakers, so it has no voice input.
  const voiceAvailable = () =>
    !channel &&
    (!props.runtime ||
      props.runtime.managedVoice?.dictation() === true ||
      props.runtime.managedVoice?.localDictation?.() === true);
  const context = () =>
    props.contextState?.agentId === props.agent?.id && props.contextState?.threadId === props.agent?.threadId
      ? props.contextState
      : undefined;
  const newChat = () =>
    props.agent && props.onClearAgentContext ? { agent: props.agent, start: props.onClearAgentContext } : undefined;
  /** The "+" menu item: it shows also before the provider reports usage, when the ring has no New chat. */
  const newChatMenuItem = () => {
    const action = newChat();
    return action && { ...action, disabled: context()?.compaction?.status === "running" };
  };
  const compaction = () => {
    const value = context()?.compaction;
    return value && value.id !== dismissedCompactions()[currentChatConversationKey() ?? ""] ? value : null;
  };

  /**
   * The sign-in card of the agent's own chat: before a send when the provider is signed out, and after
   * a turn or a send that failed because the sign-in expired.
   */
  const connectCard = createConnectCard(() => {
    const provider = props.agent?.provider;
    const target = currentTarget();
    const key = currentChatConversationKey();
    if (!provider || !isKnownAgentProvider(provider) || !target || !key) return undefined;
    return {
      key,
      provider,
      status: props.agentStatus.providers?.find((item) => item.id === provider),
      error: currentChatError(),
      messages: props.messages,
      pending: pendingSends
        .list(target)
        .filter((send) => send.state !== "sent")
        .map((send) => ({
          clientMessageId: send.clientMessageId,
          state: send.state,
          error: send.error,
          deliveryUnconfirmed: send.deliveryUnconfirmed,
          retrySafe: pendingSendRetrySafe(send),
        })),
      // A channel routes each message to its members, so nothing runs again there.
      blocked: Boolean(channel || props.activeTurnId || presentedQueueDeliveries().length > 0 || props.discontinuous),
      isOwn: props.isOwnSender,
      accountId: props.agent?.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID,
      server: props.server,
      placement: props.threads?.placement,
      onSignIn: props.onSignInProvider,
      onSignInWithCode: props.onSignInWithCodeProvider,
      onSignInAccount: props.onSignInProviderAccount,
      browserAlternative: props.browserAlternative,
      resend: async (subject) => {
        if (subject.kind === "pending") {
          retryPendingSend(subject.id);
          return true;
        }
        const id = resendClientMessageId(subject.id);
        if (!id) return false;
        const result = await props.onSendMessage(subject.text, [], subject.replyToMessageId, target, id);
        return !("error" in result);
      },
      onShown: () =>
        reportNotification({
          operation: "provider",
          source: "provider",
          cause_code: "authentication",
          severity: "warning",
          presentation: "banner",
          provider,
        }),
    };
  });
  /**
   * An expired or refused OpenCode key is replaced in this server's Providers settings, so its
   * banner opens them (#2544, #9095). The banner holds the error in the reader's language, and
   * these texts have no placeholder, so each is compared whole.
   */
  const updateOpenCodeKey = () => {
    if (props.agent?.provider !== "opencode") return undefined;
    const error = currentChatError();
    const keyError = (["error.provider.opencodeKeyExpired", "error.provider.opencodeKeyRefused"] as const).some(
      (key) => error === localizeSourceText(sourceText(key)),
    );
    return keyError ? props.onManageProviders : undefined;
  };
  /**
   * The newest row of the chat is the note of the same expired sign-in, with its Sign in button, so the
   * banner would only repeat it (#11815). The banner reads the text as `readableAgentError` gives it.
   */
  const errorInChat = (error: string) => {
    const marker = props.messages.at(-1)?.actionMarker;
    return marker?.kind === "sign-in-failure" && readableAgentError(marker.text) === error;
  };
  /** The button of the error banner: the fix that the error names, or none. */
  const errorBannerAction = () => {
    const updateKey = updateOpenCodeKey();
    if (updateKey)
      return (
        <Button variant="outline" size="sm" type="button" onClick={(event) => updateKey(event.currentTarget)}>
          {t("composer.updateKey.action")}
        </Button>
      );
    // Google refuses Gemini until the user verifies the account on this page (#2419).
    const link = currentChatErrorLink();
    if (link)
      return (
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => void openExternalMessageUrl(link, { ownBrowser: true })}
        >
          {t("composer.verifyAccount.action")}
        </Button>
      );
    // The general sentence names no cause, so the user can copy the provider's text into a report (#6410).
    const details = currentChatErrorDetails();
    if (details)
      return (
        <CopyButton
          value={details}
          variant="outline"
          size="sm"
          label={t("agent.error.copyDetails")}
          onCopyError={() => toast.error(t("app.clipboard.copyFailed"))}
        />
      );
    return undefined;
  };
  /**
   * An ACP provider has no steer request, so its queued messages wait for the turn to end (#3689). A
   * custom agent steers when its model reports it (#4977).
   */
  const steers = () => !props.agent || agentSteersTurns(props.agent, props.modelOptions);
  /** Steer for a provider that can steer; else Send now, which stops the turn and runs the message next. */
  const sendQueued = () => (steers() ? props.onSteerQueuedMessage : props.onSendQueuedMessageNow);
  /** The running turn is a routine run's, which takes no steer: a message waits for the next turn. */
  const routineTurn = () => routineRunsTurn(props.queue?.deliveries, props.activeTurnId);
  /** Send now stops a routine run as it stops any turn; only Steer is refused. */
  const steerRefused = () => steers() && routineTurn();
  /** Tab sends the draft into the running turn, in place of Send and then Steer on its queue row. */
  const steerOnTab = () =>
    props.activeTurnId &&
    !channel &&
    sendQueued() &&
    !steerRefused() &&
    !editingDeliveryId() &&
    composerHasContent() &&
    voicePhase() === "idle" &&
    canSend() &&
    !attachmentBusy() &&
    !uploadFailed() &&
    !submitting()
      ? steerComposer
      : undefined;
  /** The editor behaviors of every chat, with this chat's Tab to steer. */
  const editorSurface = () => surface.editor(steerOnTab());
  /**
   * ⌘⇧Enter steers the first queued message, as Steer on its row does. With none, or while Steer on the
   * row would be refused, the key does nothing, and the editor gets no line break from it.
   */
  onSettled(() =>
    onShortcutCommand("steerQueued", () => {
      if (channel) return false;
      const first = presentedQueueDeliveries().find(
        (delivery) => delivery.status === "queued" && delivery.id !== editingDeliveryId(),
      );
      if (first && props.activeTurnId && !steerRefused()) sendQueued()?.(first.id);
      return true;
    }),
  );
  /**
   * Cmd+Enter (Ctrl+Enter) sends the message the opposite way to the busy-message mode. It needs the
   * same chat state as Tab, and an agent that can steer; otherwise it sends like Enter.
   */
  const submitOnModEnter = () => (steers() && steerOnTab() ? submitOpposite : undefined);
  /** A file the model cannot read is fixed by a send without it or a model change, not by waiting, so it is not shown as a failure. */
  const unreadableContent = () =>
    props.agent?.provider === "opencode" &&
    currentChatError() === localizeSourceText(sourceText("error.provider.opencodeUnreadableContent"));
  /**
   * A window that ended gives the quota back, and the reading that named it stays as it was until
   * something asks the provider again. So the clock is part of the state, not only the percentage.
   */
  const [now, setNow] = createSignal(Date.now());
  const agentAccountId = () => props.agent?.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
  /** A reading of another account of the same provider says nothing about the quota this agent uses. */
  const agentUsageLimit = (limit: AccountUsageLimit) =>
    limit.id === props.agent?.provider && (limit.accountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) === agentAccountId();
  /** The first plan window that is spent and has not ended yet, and whether the account keeps working on credits. */
  const usageExhausted = createMemo(() => {
    const provider = props.agent?.provider;
    // The usage of a provider that this build does not know has no notice.
    if (!provider || !isKnownAgentProvider(provider)) return null;
    const spent = spentUsageWindow(props.accountUsage?.limits, provider, agentAccountId(), props.agent?.model, now());
    if (!spent) return null;
    const { slot, window, covers, onCredits } = spent;
    return {
      provider,
      resetsAt: window.resetsAt,
      covers,
      onCredits,
      // Not the reset time: Codex sends the same window's reset a second or two apart between readings.
      // A window that ends clears the dismissal below, and the clock ends it when no reading comes.
      // Credits that run out show the notice again.
      key: JSON.stringify([slot, window.windowDurationMins, onCredits]),
    };
  });
  const usageNoticeAccount = () => {
    const status = props.agentStatus.providers?.find((provider) => provider.id === props.agent?.provider);
    const email = status?.accounts?.find((account) => account.id === agentAccountId())?.email ?? status?.email;
    return JSON.stringify([props.agent?.provider, agentAccountId(), email]);
  };
  const usageNotice = () => {
    const spent = usageExhausted();
    return spent &&
      !connectCard.shown() &&
      spent.covers &&
      dismissedUsageLimits[usageNoticeAccount()]?.[currentChatConversationKey() ?? ""] !== spent.key
      ? spent
      : null;
  };
  // Retain dismissal across navigation and identical readings. A recovered window can warn again,
  // including providers that report no reset time. A pending usage load is not recovery.
  createEffect(
    () => ({
      account: usageNoticeAccount(),
      spent: usageExhausted(),
      loaded: props.accountUsage?.limits.some(
        (limit) => agentUsageLimit(limit) && (limit.primary !== null || limit.secondary !== null),
      ),
    }),
    ({ account, spent, loaded }) => {
      if (loaded && !spent) {
        setDismissedUsageLimits((state) => {
          delete state[account];
        });
      }
    },
  );
  // The card has to leave on its own. Nothing else reads usage again until the next turn, and the
  // user waiting for the reset is the one least likely to send one.
  createEffect(
    () => usageExhausted()?.resetsAt ?? null,
    (resetsAt) => {
      if (resetsAt === null) return;
      const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, resetsAt * 1_000 - Date.now()));
      return () => window.clearTimeout(timer);
    },
  );
  const attachmentAccept = () => {
    const server = props.server;
    const local = server?.kind !== "remote";
    const capabilities = server?.compatibility?.capabilities ?? [];
    // A host that takes any file gets no filter, so the picker shows every file.
    if (local || capabilities.includes(TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY)) return undefined;
    return supportedAttachmentExtensions({
      eml: capabilities.includes(TEAM_EML_ATTACHMENTS_CAPABILITY),
      media: capabilities.includes(TEAM_MEDIA_ATTACHMENTS_CAPABILITY),
      zip: capabilities.includes(TEAM_ZIP_ATTACHMENTS_CAPABILITY),
      mp4: capabilities.includes(TEAM_MP4_ATTACHMENTS_CAPABILITY),
      svg: capabilities.includes(TEAM_SVG_ATTACHMENTS_CAPABILITY),
    })
      .map((extension) => `.${extension}`)
      .join(",");
  };
  const sendLabel = () => {
    if (editingDeliveryId()) return t("composer.send.saveQueued");
    if (voicePhase() === "recording") return t("composer.send.voice");
    return composerAnswersPrompt() ? t("composer.send.answer") : t("composer.send.message");
  };
  const sendKeyShortcuts = () =>
    voicePhase() === "recording" ? undefined : sendShortcutAriaKey(deviceSendShortcut(props.platform));
  const sendTitle = () => {
    if (voicePhase() === "recording") return undefined;
    // Send is off: the reason is more use than the shortcut.
    if (!canSend()) return notReadyText();
    const shortcut = deviceSendShortcut(props.platform);
    // While the agent works, Enter and Cmd+Enter (Ctrl+Enter) do opposite things: say which is which.
    if (shortcut === "enter" && submitOnModEnter()) {
      const chord = (props.platform ?? currentDevicePlatform()) === "darwin" ? "⌘Enter" : "Ctrl+Enter";
      return t(hostSteers() ? "composer.send.hint.busySteer" : "composer.send.hint.busyQueue", { chord });
    }
    return t(sendShortcutHintKey(shortcut, editingDeliveryId() ? "save" : "send"));
  };
  /** Send, or Stop while the agent works and the message box is empty. */
  const SendControl = () => (
    <ComposerSendControl
      stop={Boolean(
        (props.activeTurnId || props.subagentTurnId) &&
          !editingDeliveryId() &&
          !composerHasContent() &&
          voicePhase() !== "recording",
      )}
      onStop={props.onStop}
      voice={sendVoice()}
      onVoice={toggleVoiceConversation}
      label={sendLabel()}
      keyShortcuts={sendKeyShortcuts()}
      title={sendTitle()}
      disabled={
        attachmentBusy() ||
        uploadFailed() ||
        submitting() ||
        !canSend() ||
        Boolean(providerUpdateRequired()) ||
        voicePhase() === "preparing" ||
        voicePhase() === "requesting" ||
        voicePhase() === "transcribing"
      }
      busy={submitting()}
      onSend={submitComposer}
    />
  );
  const progress = createMemo(() =>
    composerProgress(
      backgroundWorkerItems({
        agent: props.agent,
        messages: props.messages,
        taskId: channel ? undefined : null,
        lineage: props.lineage,
        onOpenSubagent: toggleSubagentPanel,
      }),
      awaitingReplies(),
    ),
  );
  return (
    <Show
      when={!channel?.readOnly()}
      fallback={
        <p class="channel-preview-notice">{channel?.readOnlyNotice?.() ?? t("channel.conversation.archivedNotice")}</p>
      }
    >
      <ComposerBody />
    </Show>
  );
  function ComposerBody() {
    return (
      <div class={["composer-wrap", { "conversation-covered": sideThreadOpen() }]} inert={sideThreadOpen()}>
        {channel ? <channel.AboveComposer /> : null}
        {surface.speakingBar()}
        <BackgroundWorkers items={progress().workers} />
        {/* One card for everything above the input: see composer-stack.css. */}
        <div class="composer-stack">
          <ComposerStackCard when={progress().replies.length > 0 && progress().replies}>
            {(items) => (
              <AwaitingReplies
                items={items()}
                title={channel ? t("chat.awaiting.subtasks") : undefined}
                failedTitle={channel ? t("chat.awaiting.subtasksFailed") : undefined}
                onDismiss={dismissAwaitingReplies}
                onOpenAgent={openWaitingAgent}
                // A channel's rows are its sub-tasks, not queued replies.
                onSteer={
                  props.activeTurnId && !channel && steers() && !steerRefused() ? props.onSteerQueuedMessage : undefined
                }
                onStop={channel && !channel.readOnly() ? channel.stopAwaitingReply : undefined}
              />
            )}
          </ComposerStackCard>
          {surface.waitsCard()}
          <div
            class="agent-queue-slot"
            data-open={queueOpen() ? "true" : "false"}
            aria-hidden={queueOpen() ? undefined : "true"}
            inert={queueOpen() ? undefined : true}
          >
            <div class="agent-queue-slot-inner">
              <Show when={queuePanelVisible() ? queueOwner() : undefined} keyed>
                {(_owner) => (
                  <Loading>
                    <QueuePanel
                      deliveries={queueRows()}
                      // Only for an agent that is waiting. When the channel work is this agent's own,
                      // the activity line above already shows it working, and naming it twice reads as
                      // two different waits.
                      hold={props.queue?.hold?.agentId === props.agent?.id ? null : props.queue?.hold}
                      agents={props.agents}
                      skills={installedSkills()}
                      editingDeliveryId={editingDeliveryId()}
                      canSteer={Boolean(props.activeTurnId) && !steerRefused()}
                      onSteer={sendQueued()}
                      sendsNow={!steers()}
                      routineRuns={props.queue?.deliveries.some(
                        (delivery) =>
                          delivery.sender.kind === "routine" &&
                          (delivery.status === "starting" || delivery.status === "running"),
                      )}
                      onRunAsTask={props.threads?.onRunQueuedMessage}
                      onCancel={props.onCancelQueuedMessage}
                      onEdit={editQueuedMessage}
                      onReorder={reorderPresentedQueue}
                    />
                  </Loading>
                )}
              </Show>
            </div>
          </div>
          {surface.providerWaitCard()}
          {surface.imageInputCard()}
          <ComposerStackCard when={editingDeliveryId()}>
            {() => (
              <ComposerNotice
                body={t("composer.queueEdit.body")}
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    disabled={submitting() || attachmentBusy()}
                    onClick={() => void cancelQueuedMessageEdit()}
                  >
                    {t("composer.queueEdit.cancel")}
                  </Button>
                }
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={reconnectNotice()}>
            {(server) => (
              <ComposerNotice
                title={waitText(server())}
                body={[
                  server().issue ? localizeSourceText(server().issue?.message ?? "") : "",
                  t("composer.reconnect.body"),
                ]
                  .filter(Boolean)
                  .join(" ")}
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={feedbackFix()}>
            {(request) => (
              <ComposerNotice
                body={t("composer.feedbackFix.body", { number: String(request().fix.number) })}
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={() => controller.cancelFeedbackFix(request().target)}
                  >
                    {t("composer.feedbackFix.cancel")}
                  </Button>
                }
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={voiceLimitNotice()}>
            {() => (
              <ComposerNotice
                body={t("composer.voice.limitReached")}
                onDismiss={() => {
                  dismissVoiceLimitNotice();
                  setComposerFocusRequest((current) => current + 1);
                }}
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={replyTarget()}>
            {(message) => (
              <ComposerReplyPreview
                message={message()}
                agents={props.agents}
                skills={installedSkills()}
                disabled={voicePhase() === "transcribing"}
                onCancel={() => updateCurrentDraft({ replyToMessageId: null })}
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={providerUpdateRequired()}>
            {(status) => (
              <ComposerUpdateNotice
                provider={status().id}
                onUpdate={
                  props.providerRuntimeStatuses?.[status().id]?.availableVersion ? props.onDownloadProvider : undefined
                }
                updating={
                  props.providerRuntimeStatuses?.[status().id]?.phase === "downloading" ||
                  props.providerRuntimeStatuses?.[status().id]?.phase === "finishing"
                }
              />
            )}
          </ComposerStackCard>
          <ComposerStackCard when={connectCard.shown()}>{() => <connectCard.Card />}</ComposerStackCard>
          <ComposerStackCard when={usageNotice()}>
            {(spent) => (
              <ComposerUsageLimitNotice
                provider={spent().provider}
                resetsAt={spent().resetsAt}
                onCredits={spent().onCredits}
                onDismiss={() => {
                  const account = usageNoticeAccount();
                  const chat = currentChatConversationKey() ?? "";
                  const window = spent().key;
                  setDismissedUsageLimits((state) => {
                    state[account] = { ...state[account], [chat]: window };
                  });
                  setComposerFocusRequest((current) => current + 1);
                }}
                onShown={() =>
                  reportNotification({
                    operation: "turn",
                    source: "provider",
                    cause_code: "usage_limit",
                    severity: spent().onCredits ? "warning" : "error",
                    presentation: "banner",
                    provider: spent().provider,
                  })
                }
              />
            )}
          </ComposerStackCard>
          <Show when={compaction()?.id} keyed>
            {(id) => (
              <ComposerCompactionNotice
                startedAt={compaction()?.startedAt ?? 0}
                expectedMs={compaction()?.expectedMs}
                status={compaction()?.status}
                onDone={() =>
                  setDismissedCompactions((current) => ({ ...current, [currentChatConversationKey() ?? ""]: id }))
                }
              />
            )}
          </Show>
          <ComposerStackCard
            when={
              currentChatError() &&
              currentChatError() !== providerUpdateRequired()?.message &&
              !errorInChat(currentChatError() ?? "") &&
              !connectCard.handles(currentChatError())
                ? currentChatError()
                : null
            }
          >
            {(message) => (
              <ComposerErrorBanner
                message={message()}
                title={currentChatErrorRun() ?? undefined}
                tone={unreadableContent() ? "warning" : "danger"}
                reference={currentChatErrorReference()}
                onShown={() => reportErrorBanner(message(), "turn")}
                conversationKey={currentChatConversationKey()}
                onDismiss={() => {
                  dismissCurrentChatErrors();
                  setComposerFocusRequest((current) => current + 1);
                }}
                action={errorBannerAction()}
              />
            )}
          </ComposerStackCard>
          <Show when={artifactAvailable() && currentDraft().createArtifact}>
            <ComposerArtifactChip
              onRemove={editingDeliveryId() ? undefined : () => updateCurrentDraft({ createArtifact: false })}
            />
          </Show>
        </div>
        <div
          ref={composerResize.ref}
          class="composer"
          data-draft-kept=""
          data-compact={composerResize.expanded() ? undefined : ""}
          data-has-attachments={composerAttachmentRow() ? "" : undefined}
          onPointerDown={(event) => {
            if (!(event.target instanceof Element)) return;
            // The "+" menu and the image viewer are in portals, but their events come here too. Focus taken
            // from the menu closes it before the item gets the pointerup. The model picker panel opens
            // inside the composer: its search field and its gaps keep the focus.
            if (
              event.target.closest(
                "button, .composer-editor-surface, .ui-action-menu, .image-lightbox, .provider-model-popover",
              )
            )
              return;
            event.preventDefault();
            setComposerFocusRequest((current) => current + 1);
          }}
        >
          <ComposerAttachmentRow
            attachments={rowDraftAttachments()}
            pending={currentPastePreviews()}
            uploads={surface.uploads()?.files}
            onRemoveUpload={surface.uploads()?.onRemove}
            onRetryUpload={surface.uploads()?.onRetry}
            removeDisabled={voicePhase() === "transcribing" || savePending()}
            onRemove={(attachment) => removeAttachment(attachment.id)}
            macWindowControls={props.platform === "darwin"}
          />
          <div class="composer-input-label">
            <ComposerEditor
              onStepEffort={effortShortcut.move}
              agentId={props.agent?.id}
              agents={props.mentionAgents ?? props.agents}
              everyoneMention={
                Boolean(channel) &&
                (props.mentionAgents ?? props.agents).length + (channel?.guests?.()?.length ?? 0) > 1
              }
              guests={channel?.guests?.()}
              skills={installedSkills()}
              skillsLoadFailed={installedSkillsLoadFailed()}
              mcpServers={mcpServers()}
              attachments={currentDraft().attachments}
              value={currentDraft().text}
              disabled={submitting() || voicePhase() === "transcribing" || editorLocked() || savePending()}
              placeholder={
                !agentReady()
                  ? notReadyText()
                  : replyTarget()
                    ? t("composer.placeholder.reply")
                    : composerAnswersPrompt()
                      ? t("composer.placeholder.answer")
                      : messageLabel()
              }
              ariaLabel={channel ? t("channel.composer.label") : messageLabel()}
              focusRequest={composerFocusRequest()}
              skillPickerRequest={skillPickerRequest()}
              quoteRequest={quoteRequest()}
              onOpenQuote={openQuote}
              browserTabs={taggableBrowserTabs()}
              threads={taggableThreads()}
              onSearchThreads={editorSurface().onSearchThreads}
              onOpenTag={openTaggedReference}
              onValueChange={(text) => {
                updateCurrentDraft({ text });
                updateTeamTyping(text);
              }}
              onSubmit={submitComposer}
              onSteer={editorSurface().onSteer}
              onSubmitAlternate={submitOnModEnter()}
              sendShortcut={deviceSendShortcut(props.platform)}
              dictation={
                !channel ? { text: voiceLiveText(), final: voiceFinalizing(), failure: voiceFailure() } : undefined
              }
              // Without a receiver for files, a long paste stays text, as it must where no file can go.
              onPasteFiles={
                channel?.attachmentsHidden?.()
                  ? undefined
                  : (files, selection, text) => pasteFiles(files, selection, undefined, text)
              }
              onCopyAttachments={editorSurface().onCopyAttachments}
              onPasteAttachments={channel?.attachmentsHidden?.() ? undefined : editorSurface().onPasteAttachments}
              onOpenAttachment={(attachment) =>
                canPreviewAttachment(attachment)
                  ? void previewAttachment(attachment)
                  : attachmentAction(attachment, "open")
              }
            />
          </div>
          <div class="composer-toolbar">
            <Input
              ref={setAttachmentPickerElement}
              type="file"
              accept={attachmentAccept()}
              multiple
              hidden
              tabindex={-1}
              data-pokebots-attachment-picker={props.runtime ? undefined : "true"}
              onChange={(event) => {
                if (props.runtime?.importFiles)
                  void props.runtime.importFiles(Array.from(event.currentTarget.files ?? []));
              }}
            />
            <ComposerAddMenu
              open={showComposerActions()}
              onOpenChange={setShowComposerActions}
              disabled={
                attachmentBusy() || submitting() || voicePhase() === "transcribing" || !agentReady() || savePending()
              }
              attachDisabled={attachmentBusy()}
              onCreateArtifact={
                artifactAvailable() && !editingDeliveryId()
                  ? () => updateCurrentDraft({ createArtifact: true })
                  : undefined
              }
              onAttach={channel?.attachmentsHidden?.() ? undefined : openAttachmentPicker}
              // The Photos grid needs this Mac's OS picker, so only the desktop app on macOS 13+ has it.
              onChoosePhotos={channel?.attachmentsHidden?.() ? undefined : surface.menu().onChoosePhotos}
              onPointAndChat={surface.menu().onPointAndChat}
              onPickSkill={pickSkill()}
              onTeach={surface.menu().onTeach}
              onSideQuestion={askSideQuestion()}
              onVoice={surface.menu().onVoice}
              onDevice={shiply() ? () => setShiplyPickerOpen(true) : undefined}
              newChat={newChatMenuItem()}
            />
            <div class="composer-primary-actions">
              {surface.below()}
              <Show when={props.agent && !channel && !modelPicker().foreignProvider}>
                <ProviderModelPicker {...modelPicker()} bindEffortShortcut={effortShortcut.bind} />
              </Show>
              <Show when={contextUsageView(context())}>
                {(usage) => (
                  <ContextUsageMeter newChat={newChat()} compact={props.onCompactAgentContext} usage={usage()} />
                )}
              </Show>
              <Show when={surface.uploads()?.onCancel} keyed>
                {(cancelImportFiles) => (
                  <Button variant="ghost" type="button" onClick={() => cancelImportFiles()}>
                    {t("composer.upload.cancel")}
                  </Button>
                )}
              </Show>
              <Show when={voiceAvailable()} fallback={<SendControl />}>
                <ComposerVoiceControls
                  phase={voicePhase()}
                  levels={voiceLevels()}
                  elapsedSeconds={voiceElapsedSeconds()}
                  modelProgress={voiceModelProgress()}
                  blocked={!props.agent || !agentReady()}
                  onStart={() => void startVoiceRecording()}
                  onCancel={cancelVoiceRecording}
                  onFinish={stopVoiceRecording}
                  onSend={submitComposer}
                  send={<SendControl />}
                />
              </Show>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

const QueuePanel = lazy(() =>
  import("@pokebots/ui/features/conversation/QueuePanel").then((module) => ({ default: module.QueuePanel })),
);
