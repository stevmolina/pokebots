import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { AGENT_WELCOME_ITEM_TYPE, type AgentTask, type RespondToPromptInput } from "@pokebots/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Keyboard, Pressable, useColorScheme, View } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAgentSteers } from "@/features/agents/model/use-agent-steers";
import { useMobileSession, useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useBrowserFeature } from "@/features/browser/components/use-browser-feature";
import { rememberImageDimensions } from "@/features/chat/components/attachment-preview";
import {
  asksForSecret,
  BrowserSecretComposer,
  BrowserTakeoverCard,
  QuestionSecretComposer,
} from "@/features/chat/components/browser-secret-card";
import { ChatAttachmentPanel } from "@/features/chat/components/chat-attachment-panel";
import { ChatComposer } from "@/features/chat/components/chat-composer";
import { ChatDelegatedWork } from "@/features/chat/components/chat-delegated-work";
import { ChatEndPullRing, useChatEndPull } from "@/features/chat/components/chat-end-pull";
import { ChatHeader } from "@/features/chat/components/chat-header";
import { ChatMessageList } from "@/features/chat/components/chat-message-list";
import type { OutboxRowStatus } from "@/features/chat/components/chat-outbox-status";
import {
  type ChatSignIn,
  ChatSignInContext,
  ChatSignInFailure,
} from "@/features/chat/components/chat-provider-sign-in";
import { DRAFT_THREAD_ID, useChatThreadMenu } from "@/features/chat/components/chat-thread-menu";
import { useRowsAfterOpenTransition } from "@/features/chat/components/chat-view";
import { liveVoice } from "@/features/chat/components/composer-voice";
import { useAgentModelButton } from "@/features/chat/components/use-agent-model-button";
import { useMarkThreadRead, useThreadOpeningUnread } from "@/features/chat/components/use-agent-thread-reads";
import { useBranchThread } from "@/features/chat/components/use-branch-thread";
import { useBusySend } from "@/features/chat/components/use-busy-send";
import { useChatAttachments } from "@/features/chat/components/use-chat-attachments";
import { useChatMotion } from "@/features/chat/components/use-chat-motion";
import { useCloudConversation } from "@/features/chat/components/use-cloud-conversation";
import {
  useComposerDictation,
  useComposerDictationWithSettings,
} from "@/features/chat/components/use-composer-dictation";
import { useComposerContextMeter } from "@/features/chat/components/use-context-usage";
import { useLeaveChat } from "@/features/chat/components/use-leave-chat";
import { useManagedVoice } from "@/features/chat/components/use-managed-voice";
import { useMessageDelete } from "@/features/chat/components/use-message-delete";
import { useMessagePins } from "@/features/chat/components/use-message-pins";
import { useQuestionPrompt } from "@/features/chat/components/use-question-prompt";
import { useOutbox } from "@/features/chat/context/outbox-context";
import { branchDividerRowId } from "@/features/chat/model/branch-points";
import { mentionDraft } from "@/features/chat/model/chat-mentions";
import {
  type ChatBubbleMessage,
  chatRowIndex,
  keptIdSet,
  latestReadBoundaryMessage,
  type PendingChatMessage,
  presentChatMessages,
  projectChatMessages,
  withQuestionContext,
  withSignInFailures,
} from "@/features/chat/model/chat-messages";
import type { AgentChatTarget } from "@/features/chat/model/chat-target";
import { useTaskComposerDraft } from "@/features/chat/model/composer-drafts";
import { takeComposerFocus, takeComposerRequest, useComposerRequest } from "@/features/chat/model/composer-requests";
import { draftMachineId, draftRunOn, draftStartRunOn } from "@/features/chat/model/draft-run-on";
import { draftThreadRuntime, setDraftThreadRuntime } from "@/features/chat/model/draft-thread-runtime";
import { createLocalSessionId, isLocalSessionId, isUnstartedSession } from "@/features/chat/model/local-session";
import { setMainSession } from "@/features/chat/model/main-session";
import {
  isTaskOutboxMessage,
  isTaskOutboxQueued,
  type OutboxMessage,
  type OutboxTarget,
  outboxChatMessage,
  outboxRowId,
  outboxTargetKey,
  queuedTaskRunOn,
  taskOutboxHostId,
} from "@/features/chat/model/outbox";
import type { OutboxStore } from "@/features/chat/model/outbox-store";
import { failedSignInScope, signInResendId, signInResendMode } from "@/features/chat/model/provider-sign-in";
import {
  answerlessTurnSummaries,
  finishedTurnSummaries,
  type TurnStepsSummary,
} from "@/features/chat/model/turn-thinking";
import { retainConfirmedAttachments } from "@/features/chat/model/upload-chat-attachments";
import { useAgentMentionReferences } from "@/features/chat/model/use-agent-mention-references";
import { useAgentMentionSkills } from "@/features/chat/model/use-agent-mention-skills";
import { useProgressUpdates } from "@/features/chat/model/use-progress-updates";
import { voiceAccent, voicePalette } from "@/features/chat/model/voice-palette";
import { agentTaskHoldText } from "@/features/servers/model/agent-task-text";
import { useAgentViewOnly } from "@/features/servers/model/use-server-roles";
import { useThreadActions } from "@/features/servers/model/use-thread-actions";
import { useChatRowShown, useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import { useChatPullPreference } from "@/features/settings/model/chat-swipe";
import { ConnectionStatus } from "@/features/workspace/components/connection-status";
import { QueueWaitLine } from "@/features/workspace/components/queue-wait-line";
import { SettleUndoBar } from "@/features/workspace/components/settle-undo-bar";
import { SteerWaitLine } from "@/features/workspace/components/steer-wait-line";
import { useTurnStepLines } from "@/features/workspace/components/use-agent-activity";
import { useChatVisit } from "@/features/workspace/components/use-chat-visit";
import {
  useApprovalRequests,
  useBrowserRequests,
  useThreadWaits,
} from "@/features/workspace/components/use-live-workspace";
import { useMobileWorkspace, useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentActivity } from "@/features/workspace/model/agent-activity";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { canUseChatActions, showsOnline } from "@/features/workspace/model/server-status";
import { sessionMarks, useSessionRevision } from "@/features/workspace/model/session-freshness";
import { hostAwaitsQuestion } from "@/features/workspace/model/thread-waits";
import type { BusySendAction } from "@/features/workspace/model/workspace-types";
import type { MenuAction } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { useReducedTransparency } from "@/shared/lib/use-reduced-transparency";

/** Below the header, as the undo of a backdrop in the chat. */
const UNDO_TOP = 64;

const NO_MESSAGES: never[] = [];
/** Stands for a failed thread with no message of the reader: it matches no row, so nothing resends. */
const NO_MESSAGE: ChatBubbleMessage = { id: "", kind: "message", author: "user", body: "", streaming: false };
/** The item of the thread's menu that opens the pinned messages. */
const PINS_ACTION = "pinned-messages";
/** The item of the thread's menu that opens the pull requests of the chats. */
const PULLS_ACTION = "pull-requests";

// One row object per outbox message state, so a list row draws again only when its message changes.
const taskOutboxRows = new WeakMap<OutboxMessage, ChatBubbleMessage>();

function taskOutboxRow(outbox: OutboxStore, message: OutboxMessage): ChatBubbleMessage {
  let row = taskOutboxRows.get(message);
  if (!row) {
    // The row draws these images before the host knows them, at their real shape.
    for (const file of message.files) if (file.dimensions) rememberImageDimensions(file.id, file.dimensions);
    row = outboxChatMessage(message, (file) => outbox.previewUri(message, file));
    taskOutboxRows.set(message, row);
  }
  return row;
}
/**
 * One thread of an agent, laid out as the agent's chat: the same header, message list and composer.
 * The agent's name in the header opens the thread menu, the header has the thread's actions in place
 * of the browser. The composer has files only on a host with `agent-thread-files-v1`: `agent-tasks-v1`
 * carries text only. The outbox keeps messages and files until delivery. The task id
 * `DRAFT_THREAD_ID` is a new thread: its first message starts the thread, as on desktop.
 */
export function AgentTaskScreen() {
  const { t } = useText();
  // `focusAt` changes when a pinned message of this thread opens again, so the thread goes to it again.
  const { serverId, agentId, taskId, messageId, focusAt } = useLocalSearchParams<{
    serverId: string;
    agentId: string;
    taskId: string;
    messageId?: string;
    focusAt?: string;
  }>();
  const { agents } = useMobileWorkspace();
  const agent = agents.find((item) => item.id === agentId && item.serverId === serverId);
  useChatVisit(agent, isUnstartedSession(taskId) ? null : taskId);
  if (agent)
    return (
      <AgentTaskChat
        key={`${serverId}:${agentId}:${taskId}:${focusAt ?? ""}`}
        target={{ ...agent, kind: "agent" }}
        taskId={taskId}
        focusMessageId={messageId || null}
      />
    );
  return <TaskNote note={t("mobile.server.threads.notFound")} />;
}

/** A full screen note with a way back, for a task or an agent that this phone cannot show. */
function TaskNote({ note, retry }: { note: string; retry?: () => void }) {
  const { t } = useText();
  const leaveTask = useLeaveChat();
  const foreground = useThemeColor("foreground");
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-1 items-center justify-center gap-5 bg-background"
      style={{ paddingLeft: insets.left + 32, paddingRight: insets.right + 32 }}
    >
      <Typography.Paragraph align="center" className="text-text-secondary">
        {note}
      </Typography.Paragraph>
      <Pressable
        accessibilityRole="button"
        className="min-h-12 flex-row items-center gap-2 rounded-full bg-control px-5"
        onPress={() => {
          void haptics.impact("soft");
          if (retry) retry();
          else leaveTask();
        }}
      >
        {retry ? null : <ArrowLeft color={String(foreground)} size={20} strokeWidth={2} style={MIRROR_IN_RTL} />}
        <Typography.Paragraph weight="semibold">{retry ? t("common.retry") : t("common.back")}</Typography.Paragraph>
      </Pressable>
    </View>
  );
}

/**
 * `focusMessageId` opens the thread at a message, after a tap on "Branched from" in a branch of it.
 */
function AgentTaskChat({
  target,
  taskId: routeId,
  focusMessageId,
}: {
  target: AgentChatTarget;
  taskId: string;
  focusMessageId: string | null;
}) {
  const { t, errorMessage, sourceText } = useText();
  const leaveTask = useLeaveChat();
  const { serverId, id: agentId } = target;
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  // Keep the call mounted when the first spoken request creates the task.
  const [voiceTask, setVoiceTask] = useState<string>();
  const [reserved, setReserved] = useState<string>();
  const taskId = voiceTask ?? routeId;
  const isDraft = isUnstartedSession(taskId);
  const localId = isLocalSessionId(taskId) ? taskId : undefined;
  // The old `new` route has no id until the first send. A second tap before the route updates
  // reuses that id, so the two messages stay one session.
  const mintedSession = useRef<string | null>(null);
  const threadMenu = useChatThreadMenu(target, taskId);
  // The session on the screen is the agent's main session: the agent shows it when it opens next. A new
  // session becomes main with its first message, when the screen gets its task id.
  useEffect(() => {
    if (!isDraft) setMainSession(serverId, agentId, taskId);
  }, [serverId, agentId, taskId, isDraft]);
  const mentionReferences = useAgentMentionReferences(serverId, agentId, taskId);
  const onThreadDeleted = useCallback(
    (task: AgentTask) => {
      setMainSession(serverId, task.agentId, null);
      router.replace({ pathname: "/chat/[agentId]", params: { agentId: task.agentId } });
    },
    [serverId],
  );
  // A deleted thread has no screen: the agent's chat takes its place.
  const threadActions = useThreadActions(target.serverId, onThreadDeleted);
  // The thread's menu also opens the pinned messages of the agent's chats, on a host with `message-pins-v1`.
  const pins = useMessagePins(serverId, agentId);
  const pinsEnabled = pins.enabled;
  const pullsEnabled = useMobileWorkspaceSelector((workspace) => workspace.canViewPullRequests(serverId));
  const pinnedMessageIds = useMemo(
    () => new Set(pins.pins.filter((pin) => pin.taskId === taskId).map((pin) => pin.messageId)),
    [pins.pins, taskId],
  );
  const {
    servers,
    agents,
    canUseTasks,
    canReserveLiveThread,
    reserveLiveThread,
    canAutoPlaceSession,
    canChooseSessionMachine,
    knownServerChecks,
    canAttachThreadFiles,
    attachmentSupport,
    loadAgentTasks,
    loadAgentTaskConversation,
    restoreTaskConversation,
    respondToTaskPrompt,
    respondToApproval,
    readsWholeApprovals,
    readWholeApproval,
    respondToBrowserTakeover,
    respondToBrowserSecret,
    browserViewSupport,
  } = useMobileWorkspace();
  const server = servers.find((item) => item.id === serverId);
  const online = showsOnline(server);
  const enabled = server?.state === "online" && canUseTasks(serverId);
  useSessionRevision();
  const listGone = sessionMarks.isListGone(serverId, agentId);
  const pageMark = isDraft ? undefined : listGone ? "gone" : sessionMarks.page(serverId, taskId);
  const serverAgents = useMemo(() => agents.filter((item) => item.serverId === serverId), [agents, serverId]);
  const list = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    enabled: enabled && !listGone,
    retry: false,
    staleTime: 0,
    queryFn: () => loadAgentTasks(agentId, serverId),
  });
  const conversation = useQuery({
    queryKey: queryKeys.agentTaskConversation(queryScope, serverId, taskId),
    enabled: enabled && !isDraft && pageMark !== "gone",
    retry: false,
    staleTime: 0,
    queryFn: () => loadAgentTaskConversation({ agentId, taskId }, serverId),
  });
  useEffect(() => {
    if (!isDraft && pageMark !== "gone") void restoreTaskConversation({ agentId, taskId }, serverId);
  }, [agentId, isDraft, pageMark, restoreTaskConversation, serverId, taskId]);
  const cachedPage = conversation.data;
  const visible = listGone || pageMark === "gone" ? undefined : cachedPage;
  const task = list.data?.tasks.find((item) => item.id === taskId);
  const retryHistory = useCallback(() => {
    if (isDraft) return;
    if (listGone) {
      sessionMarks.recheckList(serverId, agentId);
      void list.refetch();
    }
    if (sessionMarks.page(serverId, taskId) === "gone") {
      sessionMarks.retryTask(serverId, taskId);
      if (!listGone && !task) void list.refetch();
    }
    void conversation.refetch();
  }, [agentId, conversation, isDraft, list, listGone, serverId, task, taskId]);
  const modelButton = useAgentModelButton({ id: agentId, serverId }, taskId, task);
  // The reader's membership marks their own messages, which they can delete, and names the other members.
  const memberId = server?.membershipId ?? null;
  const accountUserId = useMobileSession().session?.user.id ?? null;
  const progressUpdates = useProgressUpdates(serverId, serverAgents, agentId);
  const activeTurnId = task?.activeTurnId ?? null;
  // As in the agent's chat: a tap on Send follows the agent's mode while the thread works, a hold does the other.
  const { steers } = useAgentSteers(serverAgents.find((item) => item.id === agentId) ?? { serverId });
  const busySend = useBusySend({ serverId, agentId, busy: activeTurnId !== null, steers });
  const messages = useMemo(
    () =>
      visible
        ? withQuestionContext(
            withSignInFailures(
              projectChatMessages(visible.messages, memberId, accountUserId, progressUpdates, activeTurnId),
              visible.messages,
            ),
            activeTurnId,
          )
        : NO_MESSAGES,
    [visible, memberId, accountUserId, progressUpdates, activeTurnId],
  );
  const branching = useBranchThread({
    serverId,
    agentId,
    sourceTaskId: taskId,
    messages: task ? visible?.messages : undefined,
    activeTurnId,
  });
  const branch = branching.branch;
  // In a branch, the "Branched from" line follows the copied messages. The list has the current title
  // of a listed source; an archived one can be missing, so the link's title is the fallback, and a link
  // with no title is a deleted source. The agent's own chat shows the agent's name, as on desktop.
  const link = task?.branch ?? null;
  const dividerAfterId = link && visible ? branchDividerRowId(visible.messages, messages, link.throughMessageId) : null;
  const sourceTitle =
    link === null
      ? null
      : link.sourceTaskId === null
        ? target.name
        : (list.data?.tasks.find((entry) => entry.id === link.sourceTaskId)?.title ?? link.sourceTitle);
  const branchDivider = useMemo(
    () => (dividerAfterId ? { afterId: dividerAfterId, label: sourceTitle } : null),
    [dividerAfterId, sourceTitle],
  );
  // Opens the source at the message that the branch came from. A source thread replaces the branch on
  // the screen, so Back still returns to the agent's chat.
  const openBranchSource =
    link && sourceTitle !== null
      ? () => {
          if (link.sourceTaskId === null)
            router.replace({ pathname: "/chat/[agentId]", params: { agentId, messageId: link.sourceMessageId } });
          else router.setParams<"/task/[taskId]">({ taskId: link.sourceTaskId, messageId: link.sourceMessageId });
        }
      : undefined;
  // The message that the thread opens at, until the list shows it.
  const [focus, setFocus] = useState(focusMessageId);
  // The NEW line of this visit, as in the agent's chat. The open thread reads itself, so the line
  // keeps the first unread message that the thread had when it opened.
  const openingUnread = useThreadOpeningUnread(serverId, agentId, isDraft ? null : taskId);
  const [unreadLine, setUnreadLine] = useState<{ messageId: string | null } | null>(null);
  // While the server connects or resumes, the host marks are not read yet, and the thread can show
  // the messages that the phone kept.
  const connecting = Boolean(server?.initialConnectionPending) || (online && server?.state !== "online");
  if (unreadLine === null && openingUnread.firstUnread !== undefined && !connecting && (isDraft || visible))
    setUnreadLine({ messageId: openingUnread.firstUnread });
  const unreadLineMessageId = unreadLine?.messageId ?? null;
  // The line shows above the first of these messages that has a row. The set stays the same object
  // while its ids stay, as the list asks: a streamed reply changes the messages on each chunk.
  const lastUnreadLineIds = useRef<ReadonlySet<string> | null>(null);
  const unreadLineMessageIds = useMemo(() => {
    const entries = visible?.messages ?? [];
    const start = unreadLineMessageId ? entries.findIndex((message) => message.id === unreadLineMessageId) : -1;
    lastUnreadLineIds.current =
      start < 0
        ? null
        : keptIdSet(
            lastUnreadLineIds.current,
            entries.slice(start).map((message) => message.id),
          );
    return lastUnreadLineIds.current;
  }, [unreadLineMessageId, visible?.messages]);
  // The thread opens at the NEW line once, after a message that it opens at. A thread that showed
  // before the line does not move to it later, under the reader. While the marks of this visit load,
  // the list waits only when the kept marks show the thread as unread, and not while the server
  // connects or resumes: the thread then shows the messages that the phone kept.
  const [unreadOpening, setUnreadOpening] = useState<"pending" | "done">("pending");
  const opensAtUnread =
    focus === null &&
    unreadOpening === "pending" &&
    online &&
    (unreadLine === null ? !isDraft && !connecting && openingUnread.keptUnread : unreadLineMessageIds !== null);
  const clearFocus = useCallback(() => {
    setFocus(null);
    setUnreadOpening("done");
  }, []);
  // As in the agent's chat: the steps row of a finished turn and the activity row open the thinking sheet.
  const turnLines = useTurnStepLines(serverId);
  const lastTurnSummaries = useRef<ReadonlyMap<string, TurnStepsSummary> | undefined>(undefined);
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const allTurnSummaries = useMemo(() => {
    lastTurnSummaries.current = visible
      ? finishedTurnSummaries(visible.messages, activeTurnId, turnLines, lastTurnSummaries.current)
      : undefined;
    return lastTurnSummaries.current;
  }, [visible, activeTurnId, turnLines]);
  // With the thinking display off, only a turn with no answer keeps its steps row. A separate memo
  // keeps the map while a streamed word leaves the summaries the same.
  const answerlessSummaries = useMemo(() => answerlessTurnSummaries(allTurnSummaries), [allTurnSummaries]);
  const turnSummaries = showThinking ? allTurnSummaries : answerlessSummaries;
  const rowShown = useChatRowShown(turnSummaries);
  const openTurn = useCallback(
    (turnId: string) => router.push({ pathname: "/turn-thinking", params: { agentId, serverId, taskId, turnId } }),
    [agentId, serverId, taskId],
  );
  const threadWaits = useThreadWaits(serverId);
  // As in the agent's chat: the open question of the running turn has the form, and so has one that the
  // host still waits for after its turn (#11440); earlier ones show their result.
  const activePrompt = messages.findLast(
    (row) =>
      row.kind === "question" &&
      !row.prompt.resolution &&
      ((activeTurnId !== null && row.turnId === activeTurnId) ||
        hostAwaitsQuestion(threadWaits, agentId, row.turnId, row.prompt.requestId)),
  );
  const respond = useCallback(
    (_agentId: string, input: RespondToPromptInput) => respondToTaskPrompt(input, serverId),
    [respondToTaskPrompt, serverId],
  );
  const questionForm = useQuestionPrompt(
    agentId,
    activePrompt?.kind === "question" ? activePrompt : undefined,
    canUseChatActions(server, Boolean(task)),
    respond,
  );
  // The composer answers only after the person chooses it in the form. A private answer has its own field.
  const answersQuestion = Boolean(questionForm.question && !questionForm.question.isSecret && questionForm.replyInChat);
  const threadId = visible?.threadId ?? null;
  // A draft has no provider thread yet, so it shows no ring.
  const contextMeter = useComposerContextMeter({
    serverId,
    agentId,
    task: { taskId, threadId: isDraft ? null : threadId },
  });
  const browserRequests = useBrowserRequests(serverId);
  // Only the browser requests of the task's own thread; the agent's chat shows those of its thread.
  const taskBrowserRequests = useMemo(
    () =>
      threadId === null
        ? []
        : browserRequests.filter((request) => request.agentId === agentId && request.threadId === threadId),
    [browserRequests, agentId, threadId],
  );
  const waitReason = questionForm.question ? "question" : taskBrowserRequests.length > 0 ? "takeover" : null;
  // A task turn is not in the agent's live activity, so the row comes from the task.
  const activity = useMemo<MobileAgentActivity | undefined>(
    () =>
      task?.state === "running"
        ? waitReason
          ? { agentId, turnId: activeTurnId, phase: "waiting", detail: null, reason: waitReason }
          : { agentId, turnId: activeTurnId, phase: "working", detail: null }
        : undefined,
    [task?.state, waitReason, agentId, activeTurnId],
  );
  const serverApprovals = useApprovalRequests(serverId);
  // Only the approvals of the task's own thread, as the agent's chat shows only its own.
  const approvals = useMemo(
    () =>
      threadId === null
        ? []
        : serverApprovals.filter((approval) => approval.agentId === agentId && approval.threadId === threadId),
    [serverApprovals, agentId, threadId],
  );

  const isFocused = useIsFocused();
  const foregroundVisit = useAppForeground();
  const browserAllowed = useBrowserFeature();
  const browserViewAvailable = browserViewSupport(serverId).view;
  const insets = useSafeAreaInsets();
  const keyboardOffset = Math.max(insets.bottom, 10) - 10;
  const reducedTransparency = useReducedTransparency();
  const liquidGlassAvailable = isLiquidGlassAvailable() && !reducedTransparency;
  const [foreground, muted, fieldBackground, raised, action, actionForeground, background] = useThemeColor([
    "foreground",
    "muted",
    "default",
    "surface-tertiary",
    "accent",
    "accent-foreground",
    "background",
  ]);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);
  // The person sees the thread while its screen is in front, so its dot in the thread menu goes, on
  // this phone and on the member's other devices.
  useMarkThreadRead(
    serverId,
    agentId,
    task ? taskId : null,
    // The mark waits for the NEW line, which reads the mark that the thread had when it opened.
    isFocused && appActive && visible && unreadLine !== null
      ? (latestReadBoundaryMessage(visible.messages)?.id ?? null)
      : null,
    task?.updatedAt ?? null,
  );
  const [draft, setDraft, moveDraft] = useTaskComposerDraft(serverId, agentId, taskId);
  // A question about a pull request that this thread linked comes back to its message field.
  const composerChat = useMemo(
    () => ({ kind: "agent" as const, serverId, id: agentId, taskId }),
    [serverId, agentId, taskId],
  );
  const composerRequest = useComposerRequest((state) => state.request);
  const composerFocus = useComposerRequest((state) => state.focus);
  const [composerFocusVersion, setComposerFocusVersion] = useState(0);
  useEffect(() => {
    if (!isFocused || !composerRequest) return;
    const request = takeComposerRequest(composerChat);
    if (request) setDraft((current) => (current ? `${current}\n${request.text}` : request.text));
  }, [isFocused, composerRequest, composerChat, setDraft]);
  useEffect(() => {
    if (isFocused && composerFocus && takeComposerFocus(composerChat))
      setComposerFocusVersion((version) => version + 1);
  }, [isFocused, composerFocus, composerChat]);
  const [sendError, setSendError] = useState<string | null>(null);
  /** The message that ran again after a sign-in from its card. */
  const [resent, setResent] = useState<{ id: string; reason: string } | null>(null);
  const { store: outbox, snapshot: outboxSnapshot } = useOutbox("task");
  const knownChecks = knownServerChecks(serverId);
  const filesAllowed = canAttachThreadFiles(serverId) || knownChecks?.canAttachThreadFiles(serverId) === true;
  const attachments = useChatAttachments([], undefined, () => attachmentSupport(serverId));
  // The card's open progress, shared with the composer, as in the agent's chat.
  const menuProgress = useSharedValue(0);
  const ready = isDraft || Boolean(visible);
  const savedCopy =
    isDraft || pageMark === "gone" || (online && pageMark === "current") || !visible
      ? null
      : !online
        ? "waiting"
        : conversation.isFetching
          ? null
          : conversation.isError
            ? "failed"
            : "saved";
  const rowsShown = useRowsAfterOpenTransition();
  const closed = task?.state === "closed";
  const canSend =
    !listGone &&
    pageMark !== "gone" &&
    (canUseTasks(serverId) || knownChecks?.canUseTasks(serverId) === true) &&
    (isDraft || Boolean(task));
  const destination: Extract<OutboxTarget, { kind: "task" }> = {
    kind: "task",
    serverId,
    agentId,
    taskId: isDraft ? null : taskId,
    ...(localId ? { localId } : {}),
    reopen: closed,
    expectedTurnId: activeTurnId,
  };
  const outboxKey = outboxTargetKey(destination);
  const pending = useMemo(
    () =>
      outboxSnapshot.messages.filter(
        (message) =>
          !outboxSnapshot.editing.has(message.clientMessageId) &&
          isTaskOutboxMessage(message, {
            kind: "task",
            serverId,
            agentId,
            taskId: isDraft ? null : taskId,
            ...(localId ? { localId } : {}),
            reopen: closed,
            expectedTurnId: activeTurnId,
          }),
      ),
    [
      outboxSnapshot.messages,
      outboxSnapshot.editing,
      serverId,
      agentId,
      isDraft,
      taskId,
      localId,
      closed,
      activeTurnId,
    ],
  );
  const composerError =
    sendError ?? (outboxSnapshot.storageFailed && pending.length ? t("mobile.chat.outbox.saveFailed") : null);
  const sending = pending.find((message) => message.state === "sending");
  const upload = sending ? outboxSnapshot.uploads.get(sending.clientMessageId) : undefined;
  const started = isDraft ? pending.find((message) => message.state === "sent") : undefined;
  useEffect(() => {
    if (!isFocused || !started?.messageId) return;
    // Words typed while the host id was on its way stay in the composer of the started session.
    // The sent message stays in the outbox until the new thread draws the host's own row.
    moveDraft(started.messageId);
    router.setParams<"/task/[taskId]">({ taskId: started.messageId });
  }, [isFocused, started, moveDraft]);

  // Maps host message ids to the local outbox row id so keys and images survive settlement.
  const [messageAliases, setMessageAliases] = useState<ReadonlyMap<string, string>>(new Map());
  const shownPinnedMessageIds = useMemo(
    () => new Set([...pinnedMessageIds].map((id) => messageAliases.get(id) ?? id)),
    [pinnedMessageIds, messageAliases],
  );
  const hostMessageIds = useMemo(
    () => new Map([...messageAliases].map(([hostId, rowId]) => [rowId, hostId])),
    [messageAliases],
  );
  const hostMessageId = useCallback((id: string) => hostMessageIds.get(id) ?? id, [hostMessageIds]);
  const welcomeMessageIds = useMemo(
    () =>
      new Set(
        (visible?.messages ?? [])
          .filter((message) => message.itemType === AGENT_WELCOME_ITEM_TYPE)
          .map((message) => message.id),
      ),
    [visible?.messages],
  );
  const hostUserMessageIds = useMemo(
    () =>
      messages.flatMap((row) =>
        row.kind === "message" && row.author === "user" && !welcomeMessageIds.has(row.id) ? [row.id] : [],
      ),
    [messages, welcomeMessageIds],
  );
  const queuedMessageIds = useMemo(
    () => task?.queuedMessages.map((item) => item.deliveryId) ?? [],
    [task?.queuedMessages],
  );
  const claimedHostIds = useMemo(
    () =>
      new Set(
        pending.flatMap((message) =>
          message.target.kind === "task" && message.target.taskId !== null && message.messageId !== null
            ? [message.messageId]
            : [],
        ),
      ),
    [pending],
  );
  // The host rows drawn when the request that stores a message started. Rows that arrive before its
  // receipt wait for it: one of them can be the same message. An upload stores nothing yet.
  const sendBaselines = useRef(new Map<string, ReadonlySet<string>>());
  if (
    sending &&
    outboxSnapshot.storing.has(sending.clientMessageId) &&
    !sendBaselines.current.has(sending.clientMessageId)
  )
    sendBaselines.current.set(sending.clientMessageId, new Set(messages.map((message) => message.id)));
  const pendingMessages = useMemo(
    () =>
      pending.flatMap((message): PendingChatMessage[] => {
        if (isTaskOutboxQueued(message, isDraft ? null : taskId, queuedMessageIds, claimedHostIds)) return [];
        const serverMessageId = taskOutboxHostId(message, isDraft ? null : taskId, hostUserMessageIds, claimedHostIds);
        return [
          {
            message: taskOutboxRow(outbox, message),
            baseline: outboxSnapshot.storing.has(message.clientMessageId)
              ? (sendBaselines.current.get(message.clientMessageId) ?? null)
              : null,
            serverId: serverMessageId,
          },
        ];
      }),
    [pending, isDraft, taskId, queuedMessageIds, claimedHostIds, hostUserMessageIds, outbox, outboxSnapshot.storing],
  );
  const pendingPresented = useMemo(
    () => presentChatMessages(messages, pendingMessages, messageAliases),
    [messages, pendingMessages, messageAliases],
  );
  useEffect(() => {
    for (const id of sendBaselines.current.keys())
      if (!outboxSnapshot.storing.has(id)) sendBaselines.current.delete(id);
    if (isDraft) return;
    const received = pending.flatMap((message) => {
      const hostId = taskOutboxHostId(message, taskId, hostUserMessageIds, claimedHostIds);
      return hostId !== null && message.state === "sent" ? [{ message, hostId }] : [];
    });
    if (received.some(({ hostId }) => !messageAliases.has(hostId)))
      setMessageAliases((current) => {
        const next = new Map(current);
        for (const { message, hostId } of received) next.set(hostId, outboxRowId(message));
        return next;
      });
    if (!received.length) return;
    const settled = received.filter(({ message, hostId }) =>
      retainConfirmedAttachments(messages, hostId, [...outbox.filesInMemory(message.clientMessageId)], (id, file) => {
        queryClient.setQueryData(queryKeys.chatAttachment(serverId, id), file);
      }),
    );
    if (settled.length) outbox.settle(settled.map(({ message }) => message.clientMessageId));
  }, [
    pending,
    outboxSnapshot.storing,
    isDraft,
    taskId,
    hostUserMessageIds,
    claimedHostIds,
    messageAliases,
    messages,
    outbox,
    queryClient,
    serverId,
  ]);
  const lastUserId = pendingPresented.findLast((row) => row.kind === "message" && row.author === "user")?.id ?? null;
  const motion = useChatMotion(
    insets.top + 84,
    keyboardOffset,
    ready && rowsShown,
    rowsShown && pendingPresented.some(rowShown),
    lastUserId,
    questionForm.question ? (questionForm.messageId ?? null) : null,
    // As a chat that opens at a message from search: the list does not take the latest message first.
    focus !== null || opensAtUnread,
  );
  // A message that the thread shows no row for opens the thread at its latest message.
  const focusMissing = focus !== null && Boolean(visible) && chatRowIndex(messages, focus) < 0;
  useEffect(() => {
    if (!focusMissing) return;
    setFocus(null);
    setUnreadOpening("done");
  }, [focusMissing]);
  // The list showed without the NEW line, such as at the latest message while the line's message
  // was not loaded. A line that comes later does not move the list under the reader.
  const shownWithoutFocus = motion.historyVisible && focus === null && !opensAtUnread;
  useEffect(() => {
    if (shownWithoutFocus) setUnreadOpening("done");
  }, [shownWithoutFocus]);

  const [edits] = useState(() => new Set<string>());
  const editingTarget = useRef<string | null>(null);
  useEffect(() => {
    editingTarget.current = outboxKey;
    return () => {
      editingTarget.current = null;
      outbox.stopEditing(edits);
      edits.clear();
    };
  }, [outboxKey, outbox, edits]);
  const editMessage = useCallback(
    async (id: string) => {
      try {
        const restored = await outbox.edit(id);
        if (!restored) return;
        if (editingTarget.current !== outboxKey) {
          outbox.stopEditing([id]);
          return;
        }
        edits.add(id);
        setDraft((current) => (current ? [restored.text, current].filter(Boolean).join("\n") : restored.text));
        attachments.restore(restored.files);
      } catch (error) {
        setSendError(errorMessage(error, t("mobile.chat.outbox.editFailed")));
      }
    },
    [outbox, edits, attachments, errorMessage, t, outboxKey, setDraft],
  );
  const outboxStatuses = useMemo(() => {
    const statuses = new Map<string, OutboxRowStatus>();
    const lastWaiting = pending.findLast((message) => message.state === "waiting");
    for (const message of pending) {
      const id = message.clientMessageId;
      statuses.set(outboxRowId(message), {
        message,
        online: online,
        showStatus: message === lastWaiting || message.state === "failed",
        retry: () => outbox.retry(id, isDraft ? draftRunOn(serverId, agentId, localId) : undefined),
        edit: () => void editMessage(id),
        cancel: () => void outbox.cancel(id),
      });
    }
    return statuses;
  }, [pending, online, outbox, editMessage, isDraft, serverId, agentId, localId]);
  const messageDelete = useMessageDelete(serverId, { kind: "agent", agentId, taskId });
  const removeMessage = messageDelete.deleteMessage;
  // The host deletes only from an open task. Its thread does not follow the agent's chat events.
  const deleteTaskMessage = useCallback(
    async (message: ChatBubbleMessage) => {
      if (!removeMessage) return;
      const resolvedId = hostMessageId(message.id);
      await removeMessage(resolvedId);
    },
    [removeMessage, hostMessageId],
  );
  const deleteMessage = removeMessage && !isDraft && !closed ? deleteTaskMessage : undefined;
  // As in the agent's chat: the mic beside the main control dictates into the draft, and only Send
  // makes it a message. Losing the server or a screen on top stops listening and keeps the words.
  const managedVoice = useManagedVoice(`task/${serverId}/${agentId}/${taskId}`, target.name, serverId);
  const dictation = useComposerDictation({
    managedVoice,
    enabled: isFocused && enabled && canSend,
    focused: isFocused,
    draft,
    onDraft: setDraft,
  });
  const dictating = dictation.active;
  const composerDictation = useComposerDictationWithSettings(dictation);
  const viewOnly = useAgentViewOnly(serverId, agentId);
  const { geminiLive, gptLive, startGemini } = useCloudConversation({
    target,
    managedVoice,
    isFocused,
    foregroundVisit,
    taskId,
    writable: canSend && !viewOnly && !closed && (!isDraft || (pending.length === 0 && canReserveLiveThread(serverId))),
    resolveTask: async () => {
      if (!isDraft) return taskId;
      if (reserved) return reserved;
      const runtime = draftThreadRuntime(serverId, agentId, localId);
      const runOn = draftStartRunOn(draftRunOn(serverId, agentId, localId), runtime, {
        supported: canChooseSessionMachine(serverId),
        auto: canAutoPlaceSession(serverId),
      });
      const id = await reserveLiveThread(
        // The home is sent as null, so a host with Auto keeps the choice of the person.
        { agentId, ...(runtime ? { runtime } : {}), runOn },
        serverId,
      );
      setReserved(id);
      return id;
    },
  });
  const gemini = geminiLive.open || (!gptLive.open && geminiLive.available);
  const live = gemini ? geminiLive : gptLive;
  const composerVoice =
    live.open || (live.available && managedVoice.choice !== "local" && !answersQuestion)
      ? {
          ...liveVoice(live, target.name, t),
          start: () => {
            if (!gemini) live.start();
            else void startGemini();
          },
        }
      : undefined;
  useEffect(() => {
    if (!isFocused || !isDraft || !reserved || !list.data?.tasks.some((item) => item.id === reserved)) return;
    moveDraft(reserved);
    setVoiceTask(reserved);
  }, [isFocused, isDraft, reserved, list.data, moveDraft]);
  useEffect(() => {
    if (voiceTask && !live.open && isFocused) router.setParams<"/task/[taskId]">({ taskId: voiceTask });
  }, [voiceTask, live.open, isFocused]);
  // The skills and apps that the composer offers after `@`, and in Use skill or app on a host that
  // takes files in threads, as in the agent's chat.
  const mentionSkills = useAgentMentionSkills(agentId, serverId, canSend);
  const [skillPickerVersion, setSkillPickerVersion] = useState(0);
  // As in the agent's chat: a pull past the latest message opens the agent's info sheet on top of
  // this thread, unless Settings turns the pull off.
  const pullOn = useChatPullPreference((state) => state.enabled);
  const openInfo = useCallback(
    () => router.push({ pathname: "/agent-info/[agentId]", params: { agentId, serverId } }),
    [agentId, serverId],
  );
  const endPull = useChatEndPull({
    motion,
    enabled: pullOn && !attachments.menuOpen && !dictating,
    onOpen: openInfo,
  });
  // As in the agent's chat: a password or a code is typed where the composer is.
  const showBrowserRequests = canUseChatActions(server, canSend) && foregroundVisit && isFocused;
  // Dictation and the attachment card keep the composer until they close: replacing it would end them.
  const keepsComposer = live.open || dictating || attachments.menuOpen;
  const secretRequest = showBrowserRequests && !keepsComposer ? taskBrowserRequests.find(asksForSecret) : undefined;
  // A private answer to a form question is typed there too, never in a second field beside the composer.
  const secretQuestion = !secretRequest && !keepsComposer && questionForm.question?.isSecret ? questionForm : undefined;
  const dark = useColorScheme() === "dark";
  const palette = useMemo(
    () => voicePalette([avatarHeadColor(target.avatarSeed, target.avatarHue, target.avatarColor)], dark),
    [target.avatarSeed, target.avatarHue, target.avatarColor, dark],
  );
  const accent = useMemo(() => voiceAccent(palette), [palette]);

  function send(value: string, busy?: BusySendAction) {
    const text = value.trim();
    const files = filesAllowed ? attachments.items : [];
    if ((!text && files.length === 0) || !canSend) return;
    if (files.length > INPUT_LIMITS.attachments) {
      void haptics.notification("error");
      setSendError(t("mobile.chat.attachment.limit", { limit: INPUT_LIMITS.attachments }));
      return;
    }
    if (answersQuestion && files.length === 0) {
      if (!questionForm.disabled) {
        questionForm.answer([mentionDraft(text).text]);
        setDraft("");
        Keyboard.dismiss();
      }
      return;
    }
    const sessionId = isDraft
      ? (localId ?? mintedSession.current ?? createLocalSessionId(Crypto.randomUUID))
      : undefined;
    if (sessionId && taskId === DRAFT_THREAD_ID) mintedSession.current = sessionId;
    const runtime = isDraft ? draftThreadRuntime(serverId, agentId, localId) : undefined;
    const runOn = isDraft
      ? draftMachineId(
          draftRunOn(serverId, agentId, localId) ??
            queuedTaskRunOn(outboxSnapshot.messages, serverId, agentId, sessionId),
          canAutoPlaceSession(serverId) || knownChecks?.canAutoPlaceSession(serverId) === true,
        )
      : undefined;
    outbox.add(
      {
        ...destination,
        ...(sessionId ? { taskId: null, localId: sessionId } : {}),
        ...(runtime ? { runtime } : {}),
        ...(runOn !== undefined ? { runOn } : {}),
      },
      { text, files, busy, replyToMessageId: null },
      [...edits],
    );
    if (runtime) setDraftThreadRuntime(serverId, agentId, null, localId);
    managedVoice.learn(text);
    edits.clear();
    setDraft("");
    setSendError(null);
    attachments.clear();
    Keyboard.dismiss();
    void haptics.impact();
    motion.scrollToLatest();
    // The old `new` route becomes this session's own id, so the next new session does not share it.
    if (sessionId && taskId === DRAFT_THREAD_ID) router.setParams<"/task/[taskId]">({ taskId: sessionId });
  }

  if (!task && !isDraft && !visible) {
    if (list.isError)
      return <TaskNote note={t("mobile.server.threads.loadFailed")} retry={() => void list.refetch()} />;
    if (!enabled || list.data)
      return <TaskNote note={t(enabled ? "mobile.server.threads.notFound" : "mobile.server.threads.offline")} />;
  }

  // A thread's failure is on the thread, not on its message. The last message of the reader takes it,
  // so the Connect card shows under it, where the agent's chat shows it.
  const failure = task?.state === "idle" && task.outcome === "failed" ? (task.error?.trim() ?? "") : "";
  const lastMessage = messages.findLast((row) => row.kind === "message" && row.author === "user");
  const agentProvider = serverAgents.find((item) => item.id === agentId)?.provider;
  const provider = task?.runtime?.provider ?? agentProvider;
  const signInUnderMessage =
    lastMessage?.kind === "message" &&
    lastMessage.status === "failed" &&
    provider !== undefined &&
    failure !== "" &&
    // A runner's card needs the host's value here: its sentence alone does not say that it is a sign-in.
    (lastMessage.signInFailure?.provider === provider ||
      failedSignInScope(undefined, failure, provider, sourceText) === "home");
  const shownMessages =
    signInUnderMessage || resent
      ? messages.map((row) => {
          if (row.kind !== "message") return row;
          // The thread's failure goes when the resend runs. Its card stays, and says Connected.
          if (row.id === resent?.id) return { ...row, failureReason: resent.reason };
          return signInUnderMessage && row === lastMessage ? { ...row, failureReason: failure } : row;
        })
      : messages;
  const presentedMessages =
    shownMessages === messages ? pendingPresented : presentChatMessages(shownMessages, pendingMessages, messageAliases);
  // An agent whose provider this phone does not know keeps the plain error.
  const signIn: ChatSignIn | null = !(provider && agentProvider)
    ? null
    : {
        serverId,
        agentId,
        taskId,
        provider,
        agentProvider,
        threadAccountId: task?.runtime?.providerAccountId,
        newestUserMessageId: pending.length ? null : (lastMessage?.id ?? NO_MESSAGE.id),
        hostId: hostMessageId,
        resendMode: (message) =>
          signInResendMode({
            isLastRow: messages.at(-1)?.id === message.id,
            busy: Boolean(activeTurnId || pending.length || task?.queuedMessages.length),
            own: Boolean(message.mine || !message.sender),
            hasFiles: Boolean(message.attachments?.length),
            canSend: canUseChatActions(server, canSend) && !closed,
            id: signInResendId(message.id),
          }),
        resend: (message) => {
          const clientMessageId = signInResendId(message.id);
          if (!clientMessageId) return;
          outbox.add(destination, {
            text: message.body,
            replyToMessageId: message.replyToMessageId ?? null,
            files: [],
            clientMessageId,
          });
          setResent({ id: message.id, reason: message.failureReason ?? failure });
          motion.scrollToLatest();
        },
      };

  const hold = task ? agentTaskHoldText(task, list.data?.limit ?? 1, t) : null;
  const pinsAction: MenuAction = { id: PINS_ACTION, title: t("mobile.chat.pins.title"), image: "pin" };
  const pullsAction: MenuAction = { id: PULLS_ACTION, title: t("pulls.name"), image: "arrow.triangle.pull" };
  const actionsMenu = task
    ? {
        label: t("mobile.server.threads.actions"),
        actions: [
          ...threadActions.menu(task),
          ...(pinsEnabled && !isDraft ? [pinsAction] : []),
          ...(pullsEnabled && !isDraft ? [pullsAction] : []),
        ],
        onPressAction: (id: string) => {
          if (id === PULLS_ACTION) {
            void haptics.impact("soft");
            router.push({ pathname: "/pull-requests", params: { agentId, serverId, taskId } });
            return;
          }
          if (id !== PINS_ACTION) {
            threadActions.run(task, id);
            return;
          }
          void haptics.impact("soft");
          router.push({ pathname: "/pinned-messages", params: { agentId, serverId, taskId } });
        },
      }
    : null;

  // Under the activity, as the desktop task panel: why the task waits, its queued messages and its failure.
  const taskNotes = isDraft ? (
    <Typography.Paragraph type="body-xs" align="center" className="px-6 pb-3 text-text-secondary">
      {t("mobile.chat.threads.draftNote", { name: target.name })}
    </Typography.Paragraph>
  ) : task ? (
    <View className="gap-3 pb-3">
      <QueueWaitLine serverId={serverId} agentId={agentId} task={task} hideReason={Boolean(hold)} />
      <SteerWaitLine serverId={serverId} agentId={agentId} taskId={task.id} />
      {hold ? (
        <Typography.Paragraph type="body-xs" className="px-1 text-text-secondary">
          {hold}
        </Typography.Paragraph>
      ) : null}
      {task.queuedMessages.length > 0 ? (
        <View className="gap-2">
          <Typography.Paragraph type="body-xs" weight="semibold" className="px-1 text-text-secondary">
            {t("mobile.server.threads.queued")}
          </Typography.Paragraph>
          {task.queuedMessages.map((queued) => (
            <View
              key={queued.deliveryId}
              className="max-w-[92%] self-end rounded-[30px] bg-control/40 px-4 py-3"
              style={{ borderCurve: "circular" }}
            >
              <Typography.Paragraph className="text-text-secondary">{queued.text}</Typography.Paragraph>
            </View>
          ))}
        </View>
      ) : null}
      {task.state === "idle" && task.outcome === "failed" && !signInUnderMessage ? (
        <ChatSignInFailure
          reason={failure}
          // A thread that failed with no message of the reader, such as a routine's, only connects.
          message={lastMessage?.kind === "message" ? lastMessage : NO_MESSAGE}
          fallback={
            <View accessibilityRole="alert" className="gap-1 px-1">
              <Typography.Paragraph weight="medium" className="text-danger-text">
                {t("mobile.server.threads.failedTitle")}
              </Typography.Paragraph>
              <Typography.Paragraph type="body-xs" className="text-danger-text">
                {/* A thread keeps the provider's text, which can be technical: it shows as a failed chat turn does (#10888). */}
                {failure
                  ? errorMessage(failure, t("mobile.chat.failure.fallback"))
                  : t("mobile.server.threads.failedBody")}
              </Typography.Paragraph>
            </View>
          }
        />
      ) : null}
    </View>
  ) : null;

  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      <KeyboardGestureArea
        style={{ flex: 1 }}
        textInputNativeID="chat-composer-input"
        interpolator="ios"
        enableSwipeToDismiss
      >
        <ChatHeader
          target={target}
          kicker={target.name}
          title={isDraft ? t("mobile.chat.threads.new") : (task?.title ?? "")}
          threadMenu={threadMenu}
          actionsMenu={actionsMenu}
          fallbackBackground={fieldBackground}
          foreground={foreground}
          liquidGlassAvailable={liquidGlassAvailable}
          topInset={insets.top}
          onBack={leaveTask}
        />
        <SettleUndoBar top={insets.top + UNDO_TOP} />
        <ChatSignInContext value={signIn}>
          <ChatMessageList
            pullRequestTaskId={taskId}
            bubbleSurface={String(background)}
            pullGesture={endPull.gesture}
            pullShift={endPull.shift}
            agents={serverAgents}
            rowsShown={rowsShown}
            target={target}
            motion={motion}
            sending={Boolean(sending)}
            upload={
              sending && upload
                ? {
                    ...upload,
                    messageId: outboxRowId(sending),
                    cancel: () => outbox.cancelUpload(sending.clientMessageId),
                  }
                : undefined
            }
            awaitingTurn={false}
            keyboardOffset={keyboardOffset}
            canSend={canUseChatActions(server, canSend)}
            online={online}
            activity={activity}
            historyState={
              pageMark === "gone"
                ? "error"
                : ready
                  ? "ready"
                  : server?.initialConnectionPending
                    ? "connecting"
                    : !enabled || !online
                      ? "waiting"
                      : conversation.isError
                        ? "error"
                        : "loading"
            }
            historyError={pageMark === "gone" ? t("mobile.chat.history.unavailable") : undefined}
            appActive={appActive}
            activeTurnId={activeTurnId}
            questionForm={questionForm}
            activityAccessory={taskNotes}
            approvals={approvals}
            browserRequests={taskBrowserRequests}
            serverName={server?.name ?? ""}
            onRespondApproval={(approval, decision) =>
              respondToApproval(serverId, { requestId: approval.requestId, decision })
            }
            readsWholeApprovals={readsWholeApprovals(serverId)}
            onLoadWholeApproval={(approval) => readWholeApproval(serverId, approval)}
            foreground={foreground}
            composerShowsSubagents={!isDraft && task?.state !== "closed"}
            onOpenSubagents={(messageId) =>
              router.push({ pathname: "/subagent", params: { agentId, serverId, taskId, messageId } })
            }
            messages={presentedMessages}
            outboxStatuses={outboxStatuses}
            turnSummaries={turnSummaries}
            onOpenTurn={isDraft ? undefined : openTurn}
            messageAliases={messageAliases}
            referenceMessages={NO_MESSAGES}
            hasOlder={false}
            olderLoading={false}
            olderError={false}
            onLoadOlder={() => {}}
            onBranch={branch ? (message) => void branch(hostMessageId(message.id)) : undefined}
            onDeleteMessage={deleteMessage}
            deletesAnyMessage={messageDelete.deletesAny}
            onTogglePin={
              pinsEnabled && !isDraft
                ? (message, pinned) => pins.setPinned(taskId, hostMessageId(message.id), pinned)
                : undefined
            }
            pinnedMessageIds={shownPinnedMessageIds}
            branchPoints={branching.branchPoints}
            branchDivider={branchDivider}
            onOpenBranchSource={openBranchSource}
            unreadLineMessageIds={unreadLineMessageIds}
            // The NEW line waits for its message, as in the agent's chat.
            focusMessageId={focus ?? (opensAtUnread && unreadLineMessageIds ? unreadLineMessageId : null)}
            focusUnread={focus === null && opensAtUnread}
            onFocusPlaced={clearFocus}
            muted={muted}
            showStarter={false}
            topInset={insets.top}
            onRetryHistory={retryHistory}
          />
        </ChatSignInContext>
        <Animated.View
          style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, motion.composerStyle]}
          pointerEvents="box-none"
          onLayout={motion.onComposerLayout}
        >
          {pullOn ? <ChatEndPullRing pull={endPull} target={target} /> : null}
          <View style={{ paddingLeft: insets.left, paddingRight: insets.right }}>
            {savedCopy ? (
              <Typography.Paragraph
                type="body-xs"
                numberOfLines={2}
                accessibilityLiveRegion="polite"
                className="py-1.5 text-text-secondary"
              >
                {t(
                  savedCopy === "waiting"
                    ? "mobile.chat.history.savedWaiting"
                    : savedCopy === "failed"
                      ? "mobile.chat.history.savedFailed"
                      : "mobile.chat.history.saved",
                )}
              </Typography.Paragraph>
            ) : null}
            <ConnectionStatus server={server} usable={canSend} />
          </View>
          {showBrowserRequests
            ? taskBrowserRequests
                .filter((request) => !asksForSecret(request))
                .map((request) => (
                  <BrowserTakeoverCard
                    key={`${serverId}:${request.requestId}`}
                    request={request}
                    respondToTakeover={(decision) =>
                      respondToBrowserTakeover(serverId, { requestId: request.requestId, decision })
                    }
                    openBrowser={
                      enabled && browserAllowed && browserViewAvailable
                        ? () =>
                            router.push({
                              pathname: "/browser/[agentId]",
                              params: { agentId: request.agentId, serverId, tabId: request.tabId },
                            })
                        : undefined
                    }
                  />
                ))
            : null}
          {composerError ? (
            <Typography.Paragraph
              accessibilityRole="alert"
              className="bg-background py-2 text-danger-text"
              style={{ paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }}
            >
              {composerError}
            </Typography.Paragraph>
          ) : null}
          {!isDraft && task?.state !== "closed" ? (
            <ChatDelegatedWork agentId={agentId} serverId={serverId} taskId={taskId} />
          ) : null}
          {secretRequest ? (
            <BrowserSecretComposer
              key={`${serverId}:${secretRequest.requestId}`}
              request={secretRequest}
              respond={(input) => respondToBrowserSecret(serverId, input)}
              bottomInset={insets.bottom}
              liquidGlassAvailable={liquidGlassAvailable}
              fallbackBackground={fieldBackground}
              foreground={foreground}
              muted={muted}
              action={action}
              actionForeground={actionForeground}
            />
          ) : secretQuestion ? (
            <QuestionSecretComposer
              key={`${serverId}:${secretQuestion.messageId}:${secretQuestion.question?.id}`}
              controller={secretQuestion}
              bottomInset={insets.bottom}
              liquidGlassAvailable={liquidGlassAvailable}
              fallbackBackground={fieldBackground}
              foreground={foreground}
              muted={muted}
              action={action}
              actionForeground={actionForeground}
            />
          ) : (
            <ChatComposer
              sendRetryVersion={0}
              replyTarget={null}
              replyFocusVersion={composerFocusVersion}
              onCancelReply={() => {}}
              mentionAgents={serverAgents.filter((item) => item.id !== agentId)}
              mentionReferences={mentionReferences}
              mentionSkills={mentionSkills}
              skillPickerVersion={skillPickerVersion}
              action={action}
              actionForeground={actionForeground}
              agentName={target.name}
              placeholder={
                answersQuestion
                  ? t("mobile.chat.question.answerPlaceholder")
                  : isDraft
                    ? t("mobile.chat.threads.draftPlaceholder", { name: target.name })
                    : (busySend.placeholder ??
                      t(
                        task?.state === "running" || task?.state === "queued"
                          ? "mobile.server.threads.messagePlaceholder"
                          : "mobile.server.threads.continuePlaceholder",
                      ))
              }
              bottomInset={insets.bottom}
              disabled={!canSend}
              attachments={filesAllowed ? attachments : undefined}
              menuOpen={attachments.menuOpen}
              menuProgress={menuProgress}
              draft={draft}
              fallbackBackground={fieldBackground}
              foreground={foreground}
              liquidGlassAvailable={liquidGlassAvailable}
              muted={muted}
              raised={raised}
              modelButton={modelButton}
              onChangeDraft={setDraft}
              onSend={send}
              busySend={answersQuestion ? undefined : busySend.choice}
              onStop={task?.state === "running" && !answersQuestion ? () => threadActions.run(task, "stop") : undefined}
              stopping={task ? threadActions.acting(task) : false}
              keyboardProgress={motion.keyboardProgress}
              dictation={composerDictation}
              voice={composerVoice}
              voiceAccent={accent}
              contextMeter={contextMeter}
            />
          )}
        </Animated.View>
      </KeyboardGestureArea>
      {/* As in the agent's chat: the card stays while a system prompt holds the foreground. */}
      {filesAllowed && attachments.menuAnchor && isFocused ? (
        <ChatAttachmentPanel
          anchor={attachments.menuAnchor}
          appActive={appActive}
          attachments={attachments}
          context={contextMeter}
          fallbackBackground={fieldBackground}
          foreground={foreground}
          keyboardHeight={motion.keyboardHeight}
          keyboardOffset={keyboardOffset}
          liquidGlassAvailable={liquidGlassAvailable}
          onClose={attachments.closeMenu}
          onUseSkill={mentionSkills.length ? () => setSkillPickerVersion((version) => version + 1) : undefined}
          progress={menuProgress}
        />
      ) : null}
    </View>
  );
}
