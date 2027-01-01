import { agentSteersTurns } from "@pokebots/contracts/agent-providers";
import { canPreviewAttachment, chatQueueWait } from "@pokebots/contracts/ipc";
import { ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/artifact-request-v1";
import type { AppTextKey } from "@pokebots/i18n";
import { classifyFailure } from "@pokebots/telemetry";
import { Input } from "@pokebots/ui";
import { createEffortShortcut, ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import type { AgentMessage } from "@pokebots/ui/data";
import { UsageLimitAskCard } from "@pokebots/ui/features/conversation/BackupModels";
import { ChatSearch } from "@pokebots/ui/features/conversation/ChatSearch";
import { contextUsageView } from "@pokebots/ui/features/conversation/ContextUsage";
import type { ComposerSurface } from "@pokebots/ui/features/conversation/composer-adapter";
import { AgentThreadView, type AgentThreadVoice } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import type { AgentThreadBranchSource } from "@pokebots/ui/features/conversation/threads/BranchDivider";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createProjection, createSignal, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { useShowAgentSteps } from "../../agent-steps-preference";
import { toAgentMessages } from "../../app-message-projection";
import { threadAwaitingReplies } from "../../awaiting-replies";
import { useCompactMessageActions } from "../../compact-message-actions-preference";
import { usePlatform } from "../../platform";
import { deviceQuoteShortcut, deviceSendShortcut } from "../../send-shortcut-preference";
import { SAVED_REVISION } from "../agent-tasks/agent-tasks-state";
import { useAgentModelPicker } from "./agent-model-picker";
import { useThreadVisualReplyCard } from "./ChatVisualReply";
import { useThreadComputerLiveViewCard } from "./ComputerLiveViewChatCard";
import { ConversationBrowserTakeover } from "./ConversationBrowserTakeover";
import { ConversationQuestionPrompt } from "./ConversationQuestionPrompt";
import { chatSearchOpensMessage } from "./chat-search";
import { createThreadConnectCard } from "./connect-card";
import { latestVisibleAgentMessageId } from "./conversation-read-state";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import { useConversationSurface } from "./conversation-surface";
import type { ConversationThreads } from "./conversation-types";
import { useCustomThreadExtras } from "./custom-thread-extras";
import { useThreadMarketplaceSuggestionCard } from "./MarketplaceSuggestionChatCard";
import { useThreadMcpSignInCard } from "./McpSignInChatCard";
import { useMessageBackdropAction } from "./message-backdrop";
import { useThreadSettingLinkCard } from "./SettingLinkChatCard";
import { withQuestionContext } from "./stores/scroll-store";
import { createThreadPendingView } from "./stores/thread-pending-sends";
import { createThreadProgressRows } from "./thread-progress";
import { createTurnSteps } from "./turn-steps";
import { useTurnTrace } from "./turn-trace";

/** The open side thread of the agent, in the place of the agent's own chat and its message box. */
export function ConversationThread() {
  const {
    props,
    openExternalMessageUrl,
    previewAttachment,
    attachmentAction,
    attachmentDownloads,
    openThreadFile,
    browserTakeoverResolution,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    taggableBrowserTabs,
    taggableThreads,
    openTaggedReference,
    pendingSends,
    threadComposer,
    threadQueue,
    threadFocusRequest,
    requestThreadFocus,
    messagePins,
    threadVoiceLiveText,
    threadVoiceFinalizing,
    threadVoiceFailure,
    threadVoiceOwned,
    startThreadVoiceRecording,
    stopVoiceRecording,
    stopVoiceRecordingAndSend,
    cancelVoiceRecording,
    voicePhase,
    voiceLevels,
    voiceElapsedSeconds,
    voiceModelProgress,
    sideQuestionAvailable,
    openSideQuestion,
    threadSearch,
    threadSearchOpen,
    threadSearchQuery,
    threadSearchMatches,
    activeThreadSearchIndex,
    setThreadSearchQuery,
    setThreadScrollElement,
    setThreadUnreadChip,
    copyMessage,
    copiedMessageId,
    openQuote,
    branchThread,
    changeMarkerActions,
  } = useConversationViewScope();
  const backdropAction = useMessageBackdropAction(conversationRuntime(props));
  const threadBackgroundWorkSince = (taskId: string | undefined) =>
    taskId === undefined ? undefined : props.backgroundWorkSince?.(taskId);
  const modelPicker = useAgentModelPicker("composer");
  const effortShortcut = createEffortShortcut();
  const { t, errorMessage } = useText();
  const [picker, setPicker] = createSignal<HTMLInputElement>();
  /** A failed answer shows here, where the person answered, and not in the agent's own chat. */
  const failureToast = (fallback: AppTextKey) => ({
    onError: (error: unknown) => {
      actionToast.error(errorMessage(error, t(fallback)), {
        report: { operation: "turn", source: "action", cause_code: classifyFailure(error) },
      });
    },
  });
  /** The takeover card, or its result, shows when the conversation's takeover is of this thread. */
  const takeoverShown = () => props.browserTakeover !== undefined || browserTakeoverResolution() !== null;
  /** Rebuilt only when a card comes or goes, so a card keeps what the person entered. */
  const hasAttention = createMemo(
    () => takeoverShown() || props.prompt !== undefined || props.usageLimitAsk !== undefined,
  );
  /** Reconciled by id, so a stream chunk redraws only the message that changed. */
  const messages = createProjection<AgentMessage[]>(
    () => {
      const conversation = props.threads?.conversation;
      // The card draws a question that waits, so its message is left out, as in the agent's chat.
      const messages = conversation?.messages.filter((message) => message.questionPrompt?.resolution !== null);
      return messages ? toAgentMessages(messages, props.agent?.id) : [];
    },
    [],
    { key: "id" },
  );
  const progressRows = createThreadProgressRows({
    messages: () => messages,
    responseStyle: () => props.responseStyle,
    provider: () => props.threads?.open?.runtime?.provider ?? props.agent?.provider,
    activeTurnId: () => props.threads?.open?.activeTurnId,
  });
  const connectCard = createThreadConnectCard(props, pendingSends, () => {
    const threads = props.threads;
    const task = threads?.open;
    if (!threads || !task) return undefined;
    const deliver = threads.onDeliver;
    return {
      task,
      messages,
      discontinuous: Boolean(threads.newerMessages),
      placement: threads.placement,
      draftKey: threadComposer.openDraftKey(),
      deliver:
        deliver &&
        ((text, replyTo, clientMessageId) => deliver(text, [], replyTo, false, false, false, clientMessageId)),
      retry: (clientMessageId) => {
        const key = threadComposer.openDraftKey();
        if (key) threadComposer.retryPendingSend(key, clientMessageId, threads);
      },
    };
  });
  /** The rows, with the agent's text above the question that waits, as in the agent's chat (#12544). */
  const hostShownMessages = createMemo(() => withQuestionContext(progressRows(), messages, props.prompt?.turnId));
  const pendingView = createThreadPendingView({
    pendingSends,
    draftKey: () => threadComposer.openDraftKey(),
    hostMessages: hostShownMessages,
    queuedDeliveries: () => props.threads?.open?.queue ?? [],
    serverName: () => props.server?.name,
    canEdit: () => {
      const key = threadComposer.openDraftKey();
      if (!key || threadQueue.editOf(props.threads?.open?.id)) return false;
      const current = threadComposer.draft(key);
      return !current.text.trim() && current.attachments.length === 0;
    },
    onRetry: (key, clientMessageId) => threadComposer.retryPendingSend(key, clientMessageId, props.threads),
    onEdit: (key, clientMessageId) => threadComposer.editPendingSend(key, clientMessageId),
    onDismiss: (key, clientMessageId) => threadComposer.dismissPendingSend(key, clientMessageId),
  });
  const shownMessages = pendingView.messages;
  // The thread gets only the latest progress line of a running turn, so its steps are the thoughts,
  // and after the turn the tool steps of its stored trace.
  const turnSteps = createTurnSteps({
    messages: () => messages,
    lines: () => undefined,
    activeTurnId: () => props.threads?.open?.activeTurnId,
  });
  const turnTrace = useTurnTrace({
    turnSteps,
    agentName: () => props.agent?.name,
    agents: () => props.agents,
  });
  const showAgentSteps = useShowAgentSteps();
  const compactMessageActions = useCompactMessageActions();
  const { appFocused } = usePlatform();
  // The person reads the open thread while the window has focus. The mark is the member's, so the
  // phone no longer shows the thread as unread.
  createEffect(
    () => ({
      taskId: props.threads?.open?.id,
      messageId: appFocused() ? latestVisibleAgentMessageId(messages) : null,
      read: props.threads?.onRead,
    }),
    ({ taskId, messageId, read }) => {
      if (taskId && messageId && read) read(messageId);
    },
  );
  const awaiting = createMemo(() => threadAwaitingReplies(props.threads?.open, props.agents, props.agentWaits));
  const view = () => {
    const agent = props.agent;
    const threads = props.threads;
    return agent && threads ? { agent, threads } : undefined;
  };
  /** Each thread keeps its unsent text while the agent works, and when another thread or chat opens. */
  const draft = () => {
    const key = threadComposer.openDraftKey();
    return key ? threadComposer.draft(key) : undefined;
  };
  const rowImages = () => {
    const key = threadComposer.openDraftKey();
    return key ? threadComposer.rowImages(key) : [];
  };
  // The preload imports the picked files, or the web runtime does. Either way the view routes them to the open thread.
  const openPicker = () => {
    const input = picker();
    if (!input) return;
    input.value = "";
    input.click();
  };
  /** As in the agent's own chat: the draft goes to the side question, unless it names files. */
  const askSideQuestion = () => {
    if (!sideQuestionAvailable()) return undefined;
    return () => {
      const current = draft();
      const text = current?.attachments.length === 0 ? current.text : "";
      if (text) threadComposer.setText(threadComposer.openDraftKey(), "");
      openSideQuestion(text);
    };
  };
  // The editor is new each time a thread opens. A focus request from before is not for it: it would take
  // the focus from where the user clicked.
  const shownAt = untrack(threadFocusRequest);
  const focusRequest = () => {
    const request = threadFocusRequest();
    return request > shownAt ? request : undefined;
  };
  /** Dictation as in the agent's own chat. The web client has no speech model. */
  const voice = (): AgentThreadVoice | undefined => {
    if (props.runtime) return undefined;
    const owned = threadVoiceOwned();
    return {
      phase: owned ? voicePhase() : "idle",
      blocked: !owned && voicePhase() !== "idle",
      liveText: threadVoiceLiveText(),
      finalizing: threadVoiceFinalizing(),
      failure: threadVoiceFailure(),
      levels: voiceLevels(),
      elapsedSeconds: voiceElapsedSeconds(),
      modelProgress: voiceModelProgress(),
      onStart: startThreadVoiceRecording,
      onCancel: cancelVoiceRecording,
      onFinish: stopVoiceRecording,
      onSend: stopVoiceRecordingAndSend,
    };
  };
  /** The composer parts that every chat has, for this thread. */
  const surface = useConversationSurface("thread");
  /**
   * The Run on row, made once: the thread view reads `surface` many times on each change, and a row made
   * on each read would start a new watch of the machines each time. Its props follow the open thread.
   */
  const runOnRow = surface.below();
  /**
   * Tab sends the draft into the thread's running turn, as in the agent's own chat: a host that steers
   * each message does it itself, and else the message is steered from the queue. An agent whose provider
   * cannot steer, a queued edit, an empty draft or a voice recording keep Tab as it is.
   */
  const steerOnTab = (threads: ConversationThreads) => {
    const task = threads.open;
    const agent = props.agent;
    if (!task?.activeTurnId || !agent || !agentSteersTurns(agent, props.modelOptions)) return undefined;
    if (threadQueue.editOf(task.id) || !draft()?.text.trim() || voicePhase() !== "idle") return undefined;
    const hostSteers = (agent.busyMessageMode ?? props.defaultBusyMessageMode) === "steer";
    if (!hostSteers && !threads.queueActions) return undefined;
    return () => void threadComposer.send(threads, draft()?.text ?? "", undefined, false, !hostSteers);
  };
  const composerSurface = (threads: ConversationThreads): ComposerSurface => ({
    editor: surface.editor(steerOnTab(threads)),
    menu: surface.menu(),
    uploads: surface.uploads(),
    voice: { send: surface.sendVoice(false), onToggle: surface.onToggleVoice },
    above: surface.speakingBar(),
    below: runOnRow,
    notices: (
      <>
        {surface.waitsCard()}
        {surface.providerWaitCard()}
        {surface.imageInputCard()}
      </>
    ),
  });
  /**
   * The messages that were unread when this thread opened. The line and the jump bar stay while the
   * thread is open, also after the thread is marked read, as in the agent's own chat.
   */
  const [unreadMark, setUnreadMark] = createSignal<{ taskId: string; fromMessageId: string | null; count: number }>();
  createEffect(
    () => ({
      taskId: props.threads?.open?.id,
      // The saved copy of a thread can miss the newest messages, so the line waits for the live thread.
      loaded: messages.length > 0 && props.threads?.conversation?.revision !== SAVED_REVISION,
    }),
    ({ taskId, loaded }) => {
      if (!taskId) {
        setUnreadMark(undefined);
        return;
      }
      if (!loaded || untrack(unreadMark)?.taskId === taskId) return;
      const count = untrack(() => props.threads?.unreadCount?.(taskId) ?? 0);
      const agentRows = untrack(() => messages.filter((message) => message.author === "agent"));
      const from = count > 0 ? agentRows[Math.max(0, agentRows.length - count)]?.id : undefined;
      setUnreadMark({ taskId, fromMessageId: from ?? null, count });
    },
  );
  const unread = () => {
    const mark = unreadMark();
    if (!mark?.fromMessageId || mark.taskId !== props.threads?.open?.id) return undefined;
    return {
      fromMessageId: mark.fromMessageId,
      count: mark.count,
      onMarkRead: () => {
        const latest = latestVisibleAgentMessageId(messages);
        if (latest) props.threads?.onRead(latest);
        setUnreadMark({ ...mark, fromMessageId: null });
      },
    };
  };
  /** Branches the open thread through an answer. A new thread has no answer to branch from. */
  const branch = (threads: ConversationThreads) => {
    const taskId = threads.open?.id;
    if (!threads.onBranch || !taskId) return undefined;
    return (messageId: string) => void branchThread(taskId, messageId);
  };
  /** Pin and Unpin on the messages of the open thread. A host that cannot pin has no such item. */
  const threadPins = (taskId: string | undefined) => {
    if (!messagePins.available() || !taskId) return undefined;
    return {
      isPinned: (messageId: string) => messagePins.isPinned(taskId, messageId),
      onToggle: (messageId: string, pinned: boolean) => messagePins.set(taskId, messageId, pinned),
    };
  };
  /** Deletes a message of the open thread. A new thread has no message to delete. */
  const deleteMessage = (threads: ConversationThreads) => {
    const remove = threads.onDeleteMessage;
    const taskId = threads.open?.id;
    if (!remove || !taskId) return undefined;
    return (messageId: string) => remove(taskId, messageId);
  };
  /** Replies to a message of the open thread. A new thread has no message to reply to. */
  const reply = (threads: ConversationThreads) => {
    if (!threads.acceptsReplies || !threads.open) return undefined;
    return (message: AgentMessage) => threadComposer.setReply(threadComposer.openDraftKey(), message.id);
  };
  const replyTo = () => {
    const id = props.threads?.acceptsReplies ? draft()?.replyToMessageId : null;
    return id ? messages.find((message) => message.id === id) : undefined;
  };
  /** Text selected in the open thread goes to this thread, as a reply where the server takes one. */
  const selectionActions = (threads: ConversationThreads) => ({
    onSend: (messageId: string, body: string) => threads.onSend(body, [], threads.acceptsReplies ? messageId : null),
    quoteShortcut: deviceQuoteShortcut(props.platform),
  });
  /** Where the open thread came from, when it is a branch. The agent's own chat shows the agent's name. */
  const branchSource = (threads: ConversationThreads, agentName: string): AgentThreadBranchSource | undefined => {
    const source = threads.open ? threads.branchSource(threads.open) : undefined;
    if (!source) return undefined;
    return {
      throughMessageId: source.throughMessageId,
      label: source.deleted ? null : (source.title ?? agentName),
      onOpen: source.onOpen,
    };
  };
  /** The chat that started the open thread, when the thread is a worker. */
  const parentChat = ({ open }: ConversationThreads) => (open ? props.lineage?.parentOf(open) : undefined);
  /** The message that the open thread scrolls to once, after a click on "Branched from". */
  const focusMessage = (threads: ConversationThreads) => {
    const focus = threads.focusMessage;
    return focus && focus.taskId === threads.open?.id ? focus : undefined;
  };
  /** Continue on a sign-in card goes to the open thread, as the person's next message there. */
  const extras = useCustomThreadExtras({ messages, excludeTaskId: () => props.threads?.open?.id });
  const mcpSignInCard = useThreadMcpSignInCard(
    messages,
    (body) => props.threads?.onSend(body, [], null) ?? Promise.resolve(false),
  );
  const marketplaceCard = useThreadMarketplaceSuggestionCard();
  const settingLinkCard = useThreadSettingLinkCard();
  const liveViewCard = useThreadComputerLiveViewCard();
  /** A visual reply page shows as in the agent's chat, and writes in this thread's message box. */
  const visualReplyCard = useThreadVisualReplyCard(threadComposer.openDraftKey, requestThreadFocus);
  /** The cards that the thread waits for: its browser takeover, and its question as a form. */
  const attention = () => {
    if (!hasAttention()) return undefined;
    return (
      <>
        <ConversationQuestionPrompt
          onAnswer={(answers, options) =>
            props.onAnswerPrompt(answers, options ?? failureToast("uiBlock.error.answerFailed"))
          }
        />
        <ConversationBrowserTakeover />
        <Show when={props.usageLimitAsk}>
          {(ask) => (
            <UsageLimitAskCard
              provider={ask().provider}
              model={ask().model}
              agentName={ask().agentName}
              resetsAt={ask().resetsAt}
              options={ask().options}
              onSend={ask().onSend}
              onWait={ask().onWait}
            />
          )}
        </Show>
      </>
    );
  };
  return (
    <Show when={view()}>
      {(current) => (
        <>
          <Show when={current().threads.acceptsFiles}>
            <Input
              ref={setPicker}
              type="file"
              multiple
              hidden
              tabindex={-1}
              data-pokebots-attachment-picker={props.runtime ? undefined : "true"}
              onChange={(event) => {
                if (props.runtime?.importFiles)
                  void props.runtime.importFiles(Array.from(event.currentTarget.files ?? []));
              }}
            />
          </Show>
          <Show when={threadSearchOpen()}>
            <ChatSearch
              query={threadSearchQuery()}
              current={activeThreadSearchIndex()}
              total={threadSearchMatches().length}
              inputRef={threadSearch.setChatSearchInputElement}
              onQueryChange={setThreadSearchQuery}
              onPrevious={() => threadSearch.moveChatSearch(-1)}
              onNext={() => threadSearch.moveChatSearch(1)}
              onClose={threadSearch.closeChatSearch}
            />
          </Show>
          <AgentThreadView
            scrollRef={setThreadScrollElement}
            showFullMessage={(message) =>
              threadSearchOpen() && chatSearchOpensMessage(message.body, threadSearchQuery())
            }
            task={current().threads.open ?? null}
            starting={current().threads.starting}
            queueWait={
              current().threads.open
                ? chatQueueWait(props.queueWaits, current().agent.id, current().threads.open?.id)
                : undefined
            }
            steerWaits={props.steerWaits}
            onSendSteerNow={props.onSendSteerNow}
            viewId={current().threads.viewId}
            limit={current().threads.limit}
            busyThreads={current()
              .threads.tasks.filter((task) => task.state === "running")
              .map((task) => ({ id: task.id, title: task.title }))}
            onStopThread={current().threads.onStopTask}
            agent={current().agent}
            agents={props.agents}
            onChangeAgent={current().threads.onChangeDraftAgent}
            onStepEffort={effortShortcut.move}
            composerControls={
              // The chip sets the model of this thread. A new thread that another agent takes has no chip.
              <Show when={props.agent && current().agent.id === props.agent.id && !modelPicker().foreignProvider}>
                <ProviderModelPicker {...modelPicker()} bindEffortShortcut={effortShortcut.bind} />
              </Show>
            }
            messages={shownMessages()}
            skills={installedSkills()}
            skillsLoadFailed={installedSkillsLoadFailed()}
            mcpServers={mcpServers()}
            browserTabs={taggableBrowserTabs()}
            threads={taggableThreads()}
            onOpenTag={openTaggedReference}
            createArtifact={draft()?.createArtifact}
            onCreateArtifactChange={
              current().threads.open &&
              !threadQueue.editOf(current().threads.open?.id) &&
              current().agent.provider === "claude" &&
              (props.server?.kind !== "remote" ||
                props.server?.compatibility?.capabilities.includes(ARTIFACT_REQUEST_CAPABILITY))
                ? (enabled) => threadComposer.setCreateArtifact(threadComposer.openDraftKey(), enabled)
                : undefined
            }
            draft={draft()?.text ?? ""}
            draftAttachments={draft()?.attachments}
            rowAttachments={rowImages()}
            pendingImages={threadComposer.pendingImages(threadComposer.openDraftKey())}
            onRemoveAttachment={(attachment) =>
              threadComposer.removeAttachment(threadComposer.openDraftKey(), attachment.id)
            }
            onDraftChange={(text) => threadComposer.setText(threadComposer.openDraftKey(), text)}
            onPasteFiles={(files, selection, text) => threadComposer.pasteFiles(files, selection, undefined, text)}
            onOpenDraftAttachment={(attachment) =>
              canPreviewAttachment(attachment)
                ? void previewAttachment(attachment)
                : attachmentAction(attachment, "open")
            }
            onAttachFiles={current().threads.acceptsFiles ? openPicker : undefined}
            onSideQuestion={askSideQuestion()}
            voice={voice()}
            surface={composerSurface(current().threads)}
            connectCard={{ shown: connectCard.shown, handles: connectCard.handles, Card: connectCard.Card }}
            focusRequest={focusRequest()}
            onSend={(text) => {
              // While a queued message is in the message box, Send saves it in its place.
              const key = threadComposer.openDraftKey();
              return key && threadQueue.editOf(current().threads.open?.id)
                ? threadComposer.importsEnded(key).then(() => threadQueue.save(key))
                : threadComposer.send(current().threads, text);
            }}
            onSendAlternate={
              current().threads.open && current().threads.conversation?.activeTurnId
                ? (text) => {
                    const key = threadComposer.openDraftKey();
                    return key && threadQueue.editOf(current().threads.open?.id)
                      ? threadComposer.importsEnded(key).then(() => threadQueue.save(key))
                      : threadComposer.send(current().threads, text, undefined, true);
                  }
                : undefined
            }
            onStop={() => current().threads.onStop()}
            onOpenLink={(url) => void openExternalMessageUrl(url)}
            onOpenFile={openThreadFile}
            onSelectAgent={props.onSelectAgent}
            changeMarkerActions={changeMarkerActions}
            onPreview={(attachment) => void previewAttachment(attachment)}
            onAttachmentAction={attachmentAction}
            mediaSource={props.runtime?.attachmentMedia}
            downloads={attachmentDownloads}
            macWindowControls={props.platform === "darwin"}
            approval={current().threads.approval}
            onRespondApproval={(decision) =>
              current().threads.onRespondApproval(decision, failureToast("prompt.approval.answerFailed"))
            }
            context={contextUsageView(current().threads.contextState)}
            onCompactContext={current().threads.onCompactContext}
            waitsForAnswer={props.prompt !== undefined || props.browserTakeover !== undefined}
            attention={attention()}
            messageCard={(message, quote) =>
              visualReplyCard(message, quote) ??
              mcpSignInCard(message) ??
              marketplaceCard(message) ??
              settingLinkCard(message) ??
              liveViewCard(message)
            }
            unread={unread()}
            onUnreadBannerChange={setThreadUnreadChip}
            hideTitle={Boolean(
              current().threads.header.sessions.find((session) => session.id === current().threads.header.activeId)
                ?.title,
            )}
            onAlwaysAllowApproval={props.onAlwaysAllowThreadApproval}
            olderMessages={current().threads.olderMessages}
            newerMessages={current().threads.newerMessages}
            stepsAbove={turnSteps.stepsAbove}
            factsAbove={turnSteps.factsAbove}
            traceAbove={turnTrace}
            activeSteps={turnSteps.activeSteps()}
            backgroundWorkSince={threadBackgroundWorkSince(current().threads.open?.id)}
            stepsOpenByDefault={showAgentSteps()}
            sendShortcut={deviceSendShortcut(props.platform)}
            onOpenQuote={openQuote}
            onReact={extras.onReact}
            readAloud={extras.readAloud}
            onCopyMessage={(message) => void copyMessage(message)}
            copiedMessageId={copiedMessageId()}
            compactMessageActions={compactMessageActions()}
            onBranch={branch(current().threads)}
            onDeleteMessage={deleteMessage(current().threads)}
            messagePins={threadPins(current().threads.open?.id)}
            canDeleteMessage={props.canDeleteMessage}
            backdropAction={backdropAction}
            branchSource={branchSource(current().threads, current().agent.name)}
            parentChat={parentChat(current().threads)}
            focusMessage={focusMessage(current().threads)}
            onReply={reply(current().threads)}
            replyTo={replyTo()}
            onCancelReply={() => threadComposer.setReply(threadComposer.openDraftKey(), null)}
            queue={threadQueue.view(current().threads.open, threadComposer.openDraftKey())}
            workers={extras.workers()}
            awaiting={awaiting()}
            selectionActions={selectionActions(current().threads)}
            pendingSends={pendingView.pendingSends}
          />
        </>
      )}
    </Show>
  );
}
