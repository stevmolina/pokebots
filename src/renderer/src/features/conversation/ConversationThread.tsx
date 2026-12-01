import { agentSteersTurns } from "@pokebots/contracts/agent-providers";
import { canPreviewAttachment } from "@pokebots/contracts/ipc";
import { ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/artifact-request-v1";
import type { AppTextKey } from "@pokebots/i18n";
import { classifyFailure } from "@pokebots/telemetry";
import { Input } from "@pokebots/ui";
import type { AgentMessage } from "@pokebots/ui/data";
import { UsageLimitAskCard } from "@pokebots/ui/features/conversation/BackupModels";
import { ChatSearch } from "@pokebots/ui/features/conversation/ChatSearch";
import type { ComposerSendVoice } from "@pokebots/ui/features/conversation/ComposerSendControl";
import { contextUsageView } from "@pokebots/ui/features/conversation/ContextUsage";
import type {
  ComposerEditorAdapter,
  ComposerMenuAdapter,
  ComposerUploadsAdapter,
} from "@pokebots/ui/features/conversation/composer-adapter";
import { AgentThreadView, type AgentThreadVoice } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import type { AgentThreadBranchSource } from "@pokebots/ui/features/conversation/threads/BranchDivider";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createProjection, createSignal, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { useShowAgentSteps } from "../../agent-steps-preference";
import { toAgentMessages } from "../../app-message-projection";
import { threadAwaitingReplies } from "../../awaiting-replies";
import { useChatBubbleStyle } from "../../chat-bubble-style-preference";
import { useCompactMessageActions } from "../../compact-message-actions-preference";
import { usePlatform } from "../../platform";
import { deviceQuoteShortcut, deviceSendShortcut } from "../../send-shortcut-preference";
import { useThreadVisualReplyCard } from "./ChatVisualReply";
import { useThreadComputerLiveViewCard } from "./ComputerLiveViewChatCard";
import { ConversationBrowserTakeover } from "./ConversationBrowserTakeover";
import {
  ConversationSpeakingBar,
  ImageInputCard,
  OpenWaitsCard,
  openWaitItems,
  ProviderWaitCard,
} from "./ConversationComposerStack";
import { ConversationQuestionPrompt } from "./ConversationQuestionPrompt";
import { chatSearchOpensMessage } from "./chat-search";
import { composerClipboardAdapter, composerUploadFiles } from "./composer-adapters";
import { latestVisibleAgentMessageId } from "./conversation-read-state";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationThreads } from "./conversation-types";
import { useCustomThreadExtras } from "./custom-thread-extras";
import { useThreadMarketplaceSuggestionCard } from "./MarketplaceSuggestionChatCard";
import { useThreadMcpSignInCard } from "./McpSignInChatCard";
import { useMessageBackdropAction } from "./message-backdrop";
import { useThreadSettingLinkCard } from "./SettingLinkChatCard";
import { createProviderWait } from "./stores/provider-wait";
import { withQuestionContext } from "./stores/scroll-store";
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
    threadComposer,
    threadQueue,
    threadFocusRequest,
    requestThreadFocus,
    messagePins,
    threadVoiceLiveText,
    threadVoiceOwned,
    startThreadVoiceRecording,
    stopVoiceRecording,
    stopVoiceRecordingAndSend,
    cancelVoiceRecording,
    voicePhase,
    voiceLevels,
    voiceElapsedSeconds,
    voiceModelProgress,
    voiceConversationAvailable,
    voiceConversationOpen,
    toggleVoiceConversation,
    threadUploads,
    removeUpload,
    startNewThread,
    canTeachBrowserTask,
    openBrowserTeach,
    sideQuestionAvailable,
    openSideQuestion,
    threadSearch,
    threadSearchOpen,
    threadSearchQuery,
    threadSearchMatches,
    activeThreadSearchIndex,
    setThreadSearchQuery,
    setThreadScrollElement,
    copyMessage,
    copiedMessageId,
    openQuote,
    branchThread,
    changeMarkerActions,
    agentProviderName,
  } = useConversationViewScope();
  const backdropAction = useMessageBackdropAction(conversationRuntime(props));
  const threadBackgroundWorkSince = (taskId: string | undefined) =>
    taskId === undefined ? undefined : props.backgroundWorkSince?.(taskId);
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
  /** The rows, with the agent's text above the question that waits, as in the agent's chat (#12544). */
  const shownMessages = createMemo(() => withQuestionContext(messages, messages, props.prompt?.turnId));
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
  const bubbleStyle = useChatBubbleStyle();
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
      levels: voiceLevels(),
      elapsedSeconds: voiceElapsedSeconds(),
      modelProgress: voiceModelProgress(),
      onStart: startThreadVoiceRecording,
      onCancel: cancelVoiceRecording,
      onFinish: stopVoiceRecording,
      onSend: stopVoiceRecordingAndSend,
    };
  };
  /**
   * As in the agent's own chat: with nothing to send, Send starts the voice conversation with this thread,
   * and ends it while it runs. A new thread has no thread to talk to before its first send.
   */
  const sendVoice = (): ComposerSendVoice | undefined => {
    if (!voiceConversationAvailable() || voicePhase() !== "idle") return undefined;
    return voiceConversationOpen() ? "end" : "start";
  };
  /** The "+" menu starts the voice conversation with this thread. While one runs, the pill and Send end it. */
  const openVoiceConversation = () =>
    voiceConversationAvailable() && !voiceConversationOpen() ? toggleVoiceConversation : undefined;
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
  /** The same editor behaviors as the agent's own chat. */
  const clipboard = composerClipboardAdapter({
    get preview() {
      return props.runtime?.previewAttachment;
    },
    releaseCut: (attachments, remaining, copied) =>
      threadComposer.releaseCut(threadComposer.openDraftKey(), attachments, remaining, copied),
    paste: (copy, selection) => threadComposer.pasteCopy(copy, selection),
  });
  const editorAdapter = (threads: ConversationThreads): ComposerEditorAdapter => ({
    onSteer: steerOnTab(threads),
    onSearchThreads: props.onSearchThreads,
    ...(threads.acceptsFiles ? clipboard : {}),
  });
  /** The same "+" menu as the agent's own chat. A new thread has no thread to teach yet. */
  const menuAdapter = (threads: ConversationThreads): ComposerMenuAdapter => ({
    // The Photos grid needs this Mac's OS picker, so only the desktop app on macOS 13+ has it.
    onChoosePhotos:
      threads.acceptsFiles && props.photoPicker && !props.runtime
        ? () => void threadComposer.choosePhotos()
        : undefined,
    onTeach: threads.open && canTeachBrowserTask() ? () => void openBrowserTeach() : undefined,
    onVoice: openVoiceConversation(),
    onNewThread: threads.open ? startNewThread : undefined,
  });
  /** The chips of the files that still upload, with Cancel where the runtime can stop an import. */
  const uploads = (): ComposerUploadsAdapter | undefined => {
    const files = composerUploadFiles(threadUploads());
    const cancel = props.runtime?.cancelImportFiles;
    const importing = threadComposer.importing(threadComposer.openDraftKey());
    if (files.length === 0 && !importing) return undefined;
    return {
      files,
      onRemove: removeUpload,
      ...(cancel && importing ? { onCancel: () => void cancel() } : {}),
    };
  };
  /** The open waits that serve a request of this thread. The agent's own chat lists all of them. */
  const threadWaits = createMemo(() => {
    const ids = new Set(messages.map((message) => message.id));
    return openWaitItems(
      (props.waits ?? []).filter((wait) => ids.has(wait.requestMessageId)),
      props.queue,
    );
  });
  /** As in the agent's own chat: the notice when the thread's running turn hears nothing from its provider. */
  const providerWait = createProviderWait({
    waiting: () =>
      Boolean(props.agent && props.threads?.open?.activeTurnId) &&
      !props.threads?.approval &&
      !props.prompt &&
      !props.browserTakeover,
    update: () => {
      const turnId = props.threads?.open?.activeTurnId;
      if (!turnId) return null;
      const last = messages.at(-1);
      return [turnId, props.threads?.open?.progress, last?.id, last?.body.length, last?.items?.length].join("\u0000");
    },
  });
  /**
   * The messages that were unread when this thread opened. The line and the jump bar stay while the
   * thread is open, also after the thread is marked read, as in the agent's own chat.
   */
  const [unreadMark, setUnreadMark] = createSignal<{ taskId: string; fromMessageId: string | null; count: number }>();
  createEffect(
    () => ({ taskId: props.threads?.open?.id, loaded: messages.length > 0 }),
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
  /** The cards of the agent's own chat that also belong in a thread, in the card above its message box. */
  const stackNotices = () => (
    <>
      <OpenWaitsCard
        items={threadWaits()}
        onCancel={props.onCancelWait}
        onShowRequest={
          props.onOpenSearchMessage
            ? (waitId) => {
                const wait = props.waits?.find((entry) => entry.id === waitId);
                if (wait) void props.onOpenSearchMessage?.(wait.requestMessageId);
              }
            : undefined
        }
      />
      <ProviderWaitCard
        provider={agentProviderName()}
        silentMinutes={providerWait.silentMinutes()}
        offline={providerWait.offline()}
      />
      <ImageInputCard
        agent={props.agent}
        attachments={draft()?.attachments ?? []}
        customProviders={props.customProviders}
        onUpdateCustomProvider={props.onUpdateCustomProvider}
      />
    </>
  );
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
              data-openbot-attachment-picker={props.runtime ? undefined : "true"}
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
            limit={current().threads.limit}
            busyThreads={current()
              .threads.tasks.filter((task) => task.state === "running")
              .map((task) => ({ id: task.id, title: task.title }))}
            onStopThread={current().threads.onStopTask}
            agent={current().agent}
            agents={props.agents}
            onChangeAgent={current().threads.onChangeDraftAgent}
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
            sendVoice={sendVoice()}
            onToggleVoiceConversation={toggleVoiceConversation}
            editorAdapter={editorAdapter(current().threads)}
            menuAdapter={menuAdapter(current().threads)}
            uploads={uploads()}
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
            aboveComposer={
              <>
                <ConversationSpeakingBar
                  agent={props.agent}
                  serverId={props.server?.id ?? "local"}
                  hidden={voiceConversationOpen()}
                />
                {extras.aboveComposer()}
              </>
            }
            stackNotices={stackNotices()}
            unread={unread()}
            onAlwaysAllowApproval={props.onAlwaysAllowThreadApproval}
            belowTitle={extras.belowTitle()}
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
            bubbleStyle={bubbleStyle()}
            onBranch={branch(current().threads)}
            onDeleteMessage={deleteMessage(current().threads)}
            messagePins={threadPins(current().threads.open?.id)}
            canDeleteMessage={props.canDeleteMessage}
            backdropAction={backdropAction}
            branchSource={branchSource(current().threads, current().agent.name)}
            focusMessage={focusMessage(current().threads)}
            onReply={reply(current().threads)}
            replyTo={replyTo()}
            onCancelReply={() => threadComposer.setReply(threadComposer.openDraftKey(), null)}
            queue={threadQueue.view(current().threads.open, threadComposer.openDraftKey())}
            awaiting={awaiting()}
            selectionActions={selectionActions(current().threads)}
          />
        </>
      )}
    </Show>
  );
}
