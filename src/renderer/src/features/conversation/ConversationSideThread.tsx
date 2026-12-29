import { canPreviewAttachment, chatQueueWait } from "@pokebots/contracts/ipc";
import { ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/artifact-request-v1";
import type { AppTextKey } from "@pokebots/i18n";
import { classifyFailure } from "@pokebots/telemetry";
import type { AgentMessage } from "@pokebots/ui/data";
import { contextUsageView } from "@pokebots/ui/features/conversation/ContextUsage";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import type { AgentThreadBranchSource } from "@pokebots/ui/features/conversation/threads/BranchDivider";
import { TaskAnswerCard } from "@pokebots/ui/features/tasks/TaskAnswerCard";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createProjection, Show } from "solid-js";
import { actionToast } from "../../action-toast";
import { useShowAgentSteps } from "../../agent-steps-preference";
import { toAgentMessages } from "../../app-message-projection";
import { threadAwaitingReplies } from "../../awaiting-replies";
import { useCompactMessageActions } from "../../compact-message-actions-preference";
import { usePlatform } from "../../platform";
import { deviceQuoteShortcut } from "../../send-shortcut-preference";
import { useThreadVisualReplyCard } from "./ChatVisualReply";
import { useThreadComputerLiveViewCard } from "./ComputerLiveViewChatCard";
import { ConversationRunOn } from "./ConversationRunOn";
import { createThreadConnectCard } from "./connect-card";
import { latestVisibleAgentMessageId } from "./conversation-read-state";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import type { SideThread } from "./conversation-types";
import { useCustomThreadExtras } from "./custom-thread-extras";
import { useThreadMarketplaceSuggestionCard } from "./MarketplaceSuggestionChatCard";
import { useThreadMcpSignInCard } from "./McpSignInChatCard";
import { useMessageBackdropAction } from "./message-backdrop";
import { useThreadSettingLinkCard } from "./SettingLinkChatCard";
import { createThreadPendingView } from "./stores/thread-pending-sends";
import { createThreadProgressRows } from "./thread-progress";
import { createTurnSteps } from "./turn-steps";
import { useTurnTrace } from "./turn-trace";

/**
 * A side thread in the side panel, beside the agent's own chat. Its message box takes text only:
 * files, and the question and takeover cards of the thread, stay in the chat. A thread that waits
 * for an answer shows a card that moves it to the chat.
 */
export function ConversationSideThread(props: { threadId: string; resizer: JSX.Element }) {
  const {
    props: view,
    openExternalMessageUrl,
    previewAttachment,
    attachmentAction,
    attachmentDownloads,
    openThreadFile,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    taggableBrowserTabs,
    taggableThreads,
    openTaggedReference,
    pendingSends,
    threadComposer,
    threadQueue,
    movePanelThreadToChat,
    panelVoice,
    copyMessage,
    copiedMessageId,
    openQuote,
    branchThread,
    messagePins,
    changeMarkerActions,
    openWaitingAgent,
  } = useConversationViewScope();
  const backdropAction = useMessageBackdropAction(conversationRuntime(view));
  const threadBackgroundWorkSince = (taskId: string | undefined) =>
    taskId === undefined ? undefined : view.backgroundWorkSince?.(taskId);
  const { t, errorMessage } = useText();
  const failureToast = (fallback: AppTextKey) => ({
    onError: (error: unknown) => {
      actionToast.error(errorMessage(error, t(fallback)), {
        report: { operation: "turn", source: "action", cause_code: classifyFailure(error) },
      });
    },
  });
  const thread = (): SideThread | undefined => view.threads?.side.thread(props.threadId);
  const item = () => view.threads?.side.tabs.find((tab) => tab.id === props.threadId);
  const awaiting = createMemo(() => threadAwaitingReplies(thread()?.task, view.agents, view.agentWaits));
  /** Reconciled by id, so a stream chunk redraws only the message that changed. */
  const messages = createProjection<AgentMessage[]>(
    () => {
      // A question that waits shows in the chat tab of the thread, so its message is left out there too.
      const messages = thread()?.conversation?.messages.filter(
        (message) => message.questionPrompt?.resolution !== null,
      );
      return messages ? toAgentMessages(messages, view.agent?.id) : [];
    },
    [],
    { key: "id" },
  );
  const draftKey = () => threadComposer.sideDraftKey(props.threadId);
  const connectCard = createThreadConnectCard(view, pendingSends, () => {
    const side = thread();
    if (!side) return undefined;
    const deliver = side.onDeliver;
    return {
      task: side.task,
      messages,
      discontinuous: Boolean(side.newerMessages),
      placement: side.placement,
      draftKey: draftKey(),
      deliver:
        deliver &&
        ((text, replyTo, clientMessageId) => deliver(text, [], replyTo, false, false, false, clientMessageId)),
      retry: (clientMessageId) => {
        const key = draftKey();
        if (key) threadComposer.retryPendingSend(key, clientMessageId, thread());
      },
    };
  });
  const turnSteps = createTurnSteps({
    messages: () => messages,
    lines: () => undefined,
    activeTurnId: () => thread()?.task.activeTurnId,
  });
  const turnTrace = useTurnTrace({
    turnSteps,
    agentName: () => view.agent?.name,
    agents: () => view.agents,
  });
  const showAgentSteps = useShowAgentSteps();
  const compactMessageActions = useCompactMessageActions();
  const { appFocused } = usePlatform();
  // The person reads the thread in the side panel while the window has focus.
  createEffect(
    () => ({
      messageId: appFocused() ? latestVisibleAgentMessageId(messages) : null,
      read: thread()?.onRead,
    }),
    ({ messageId, read }) => {
      if (messageId && read) read(messageId);
    },
  );
  const rowImages = () => {
    const key = draftKey();
    return key ? threadComposer.rowImages(key) : [];
  };
  const draft = () => {
    const key = draftKey();
    return key ? threadComposer.draft(key) : undefined;
  };
  const progressRows = createThreadProgressRows({
    messages: () => messages,
    responseStyle: () => view.responseStyle,
    provider: () => thread()?.task.runtime?.provider ?? view.agent?.provider,
    activeTurnId: () => thread()?.task.activeTurnId,
  });
  const pendingView = createThreadPendingView({
    pendingSends,
    draftKey,
    hostMessages: progressRows,
    queuedDeliveries: () => thread()?.task.queue ?? [],
    serverName: () => view.server?.name,
    canEdit: () => {
      const key = draftKey();
      const taskId = thread()?.task.id;
      if (!key || (taskId && threadQueue.editOf(taskId))) return false;
      const current = threadComposer.draft(key);
      return !current.text.trim() && current.attachments.length === 0;
    },
    onRetry: (key, clientMessageId) => threadComposer.retryPendingSend(key, clientMessageId, thread()),
    onEdit: (key, clientMessageId) => threadComposer.editPendingSend(key, clientMessageId),
    onDismiss: (key, clientMessageId) => threadComposer.dismissPendingSend(key, clientMessageId),
  });
  /** Sends the draft of this thread. Without its key, a send would take the draft of the chat's thread. */
  function sendSide(side: SideThread, text: string, queueOnly?: boolean): Promise<boolean> {
    const key = draftKey();
    if (!key) return Promise.resolve(false);
    // While a queued message is in the message box, Send saves it in its place.
    return threadQueue.editOf(side.task.id)
      ? threadComposer.importsEnded(key).then(() => threadQueue.save(key))
      : threadComposer.send(side, text, key, queueOnly);
  }
  /** The thread waits for an answer to a question or a takeover, which the chat tab of the thread shows. */
  const waitsForAnswer = () => {
    const status = item()?.status;
    return status?.kind === "waiting" && status.reason !== "approval";
  };
  const answerCard = () =>
    waitsForAnswer() ? (
      <TaskAnswerCard agentName={view.agent?.name ?? ""} onAnswer={() => movePanelThreadToChat(props.threadId)} />
    ) : undefined;
  /** Continue on a sign-in card goes to this thread, as the person's next message there. */
  const extras = useCustomThreadExtras({ messages, excludeTaskId: () => props.threadId });
  const mcpSignInCard = useThreadMcpSignInCard(
    messages,
    (body) => thread()?.onSend(body, [], null) ?? Promise.resolve(false),
  );
  const marketplaceCard = useThreadMarketplaceSuggestionCard();
  const settingLinkCard = useThreadSettingLinkCard();
  const liveViewCard = useThreadComputerLiveViewCard();
  /** A visual reply page shows as in the agent's chat, and writes in this thread's message box. */
  const visualReplyCard = useThreadVisualReplyCard(draftKey);
  /** Branches this thread through an answer. The branch opens as a chat tab. */
  const branch = () => {
    if (!view.threads?.onBranch) return undefined;
    return (messageId: string) => void branchThread(props.threadId, messageId);
  };
  /** Pin and Unpin on the messages of this thread. A host without `message-pins-v1` has no such item. */
  const threadPins = (taskId: string) => {
    if (!messagePins.available()) return undefined;
    return {
      isPinned: (messageId: string) => messagePins.isPinned(taskId, messageId),
      onToggle: (messageId: string, pinned: boolean) => messagePins.set(taskId, messageId, pinned),
    };
  };
  /** Deletes a message of this thread. A host without `message-delete-v1` has no Delete item. */
  const deleteMessage = () => {
    const remove = view.threads?.onDeleteMessage;
    const taskId = thread()?.task.id;
    if (!remove || !taskId) return undefined;
    return (messageId: string) => remove(taskId, messageId);
  };
  /** Replies to a message of this thread. */
  const reply = () => {
    if (!view.threads?.acceptsReplies) return undefined;
    return (message: AgentMessage) => threadComposer.setReply(draftKey(), message.id);
  };
  const replyTo = () => {
    const id = view.threads?.acceptsReplies ? draft()?.replyToMessageId : null;
    return id ? messages.find((message) => message.id === id) : undefined;
  };
  /** Text selected in this thread goes to this thread, as a reply where the server takes one. */
  const selectionActions = (side: SideThread) => ({
    onSend: (messageId: string, body: string) => side.onSend(body, [], view.threads?.acceptsReplies ? messageId : null),
    quoteShortcut: deviceQuoteShortcut(view.platform),
  });
  /** Where this thread came from, when it is a branch. The agent's own chat shows the agent's name. */
  const branchSource = (side: SideThread, agentName: string): AgentThreadBranchSource | undefined => {
    const source = view.threads?.branchSource(side.task);
    if (!source) return undefined;
    return {
      throughMessageId: source.throughMessageId,
      label: source.deleted ? null : (source.title ?? agentName),
      onOpen: source.onOpen,
    };
  };
  const shown = () => {
    const agent = view.agent;
    const current = thread();
    return agent && current ? { agent, thread: current } : undefined;
  };
  return (
    <aside
      id="side-thread-panel"
      class="browser-panel side-thread-panel"
      aria-label={t("conversation.threads.view.label", { title: item()?.title ?? "" })}
    >
      {props.resizer}
      <Show when={shown()}>
        {(current) => {
          // Made once per shown thread: the view reads `surface` many times, and a row made on each read
          // would start a new watch of the machines each time.
          const surface = {
            get voice() {
              return panelVoice(props.threadId);
            },
            below: <ConversationRunOn agentId={current().agent.id} placement={current().thread.placement} />,
          };
          return (
            <AgentThreadView
              task={current().thread.task}
              limit={view.threads?.limit ?? 1}
              busyThreads={view.threads?.tasks
                .filter((task) => task.state === "running")
                .map((task) => ({ id: task.id, title: task.title }))}
              onStopThread={view.threads?.onStopTask}
              agent={current().agent}
              agents={view.agents}
              messages={pendingView.messages()}
              skills={installedSkills()}
              skillsLoadFailed={installedSkillsLoadFailed()}
              mcpServers={mcpServers()}
              browserTabs={taggableBrowserTabs()}
              threads={taggableThreads()}
              onOpenTag={openTaggedReference}
              createArtifact={draft()?.createArtifact}
              onCreateArtifactChange={
                current().thread.task &&
                !threadQueue.editOf(current().thread.task.id) &&
                current().agent.provider === "claude" &&
                (view.server?.kind !== "remote" ||
                  view.server?.compatibility?.capabilities.includes(ARTIFACT_REQUEST_CAPABILITY))
                  ? (enabled) => threadComposer.setCreateArtifact(draftKey(), enabled)
                  : undefined
              }
              draft={draft()?.text ?? ""}
              draftAttachments={draft()?.attachments}
              rowAttachments={rowImages()}
              pendingImages={threadComposer.pendingImages(draftKey())}
              onRemoveAttachment={(attachment) => threadComposer.removeAttachment(draftKey(), attachment.id)}
              onPasteFiles={(files, selection, text) => threadComposer.pasteFiles(files, selection, draftKey(), text)}
              onDraftChange={(text) => threadComposer.setText(draftKey(), text)}
              onOpenDraftAttachment={(attachment) =>
                canPreviewAttachment(attachment)
                  ? void previewAttachment(attachment)
                  : attachmentAction(attachment, "open")
              }
              mediaSource={view.runtime?.attachmentMedia}
              downloads={attachmentDownloads}
              onSend={(text) => sendSide(current().thread, text)}
              onSendAlternate={
                current().thread.conversation?.activeTurnId
                  ? (text) => sendSide(current().thread, text, true)
                  : undefined
              }
              onStop={() => current().thread.onStop()}
              onOpenLink={(url) => void openExternalMessageUrl(url)}
              onOpenFile={openThreadFile}
              onSelectAgent={view.onSelectAgent}
              onOpenWaitingAgent={openWaitingAgent}
              changeMarkerActions={changeMarkerActions}
              onPreview={(attachment) => void previewAttachment(attachment)}
              onAttachmentAction={attachmentAction}
              backdropAction={backdropAction}
              approval={current().thread.approval}
              onRespondApproval={(decision) =>
                current().thread.onRespondApproval(decision, failureToast("prompt.approval.answerFailed"))
              }
              context={contextUsageView(current().thread.contextState)}
              onCompactContext={current().thread.onCompactContext}
              waitsForAnswer={waitsForAnswer()}
              attention={answerCard()}
              messageCard={(message, quote) =>
                visualReplyCard(message, quote) ??
                mcpSignInCard(message) ??
                marketplaceCard(message) ??
                settingLinkCard(message) ??
                liveViewCard(message)
              }
              surface={surface}
              connectCard={{ shown: connectCard.shown, handles: connectCard.handles, Card: connectCard.Card }}
              workers={extras.workers()}
              olderMessages={current().thread.olderMessages}
              newerMessages={current().thread.newerMessages}
              focusMessage={current().thread.focusMessage}
              stepsAbove={turnSteps.stepsAbove}
              factsAbove={turnSteps.factsAbove}
              traceAbove={turnTrace}
              activeSteps={turnSteps.activeSteps()}
              backgroundWorkSince={threadBackgroundWorkSince(current().thread.task?.id)}
              stepsOpenByDefault={showAgentSteps()}
              onOpenQuote={openQuote}
              onReact={extras.onReact}
              readAloud={extras.readAloud}
              onCopyMessage={(message) => void copyMessage(message)}
              copiedMessageId={copiedMessageId()}
              compactMessageActions={compactMessageActions()}
              onBranch={branch()}
              onDeleteMessage={deleteMessage()}
              messagePins={threadPins(current().thread.task.id)}
              canDeleteMessage={view.canDeleteMessage}
              branchSource={branchSource(current().thread, current().agent.name)}
              parentChat={view.lineage?.parentOf(current().thread.task)}
              onReply={reply()}
              replyTo={replyTo()}
              onCancelReply={() => threadComposer.setReply(draftKey(), null)}
              queue={threadQueue.view(current().thread.task, draftKey())}
              queueWait={chatQueueWait(view.queueWaits, current().agent.id, current().thread.task.id)}
              steerWaits={view.steerWaits}
              onSendSteerNow={view.onSendSteerNow}
              awaiting={awaiting()}
              selectionActions={selectionActions(current().thread)}
              pendingSends={pendingView.pendingSends}
            />
          );
        }}
      </Show>
    </aside>
  );
}
