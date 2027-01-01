import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { AnchoredEndSpaceConfig } from "@legendapp/list/react-native";
import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import { expandAttachmentReferences } from "@pokebots/contracts/attachment-references";
import { bridgedAuthorOrigin } from "@pokebots/contracts/channel-bridge";
import { expandChatTagReferences } from "@pokebots/contracts/chat-tag-references";
import type { AttachmentSummary, BrowserTakeoverRequest } from "@pokebots/contracts/ipc";
import { markdownInlinePlainText, markdownPlainText } from "@pokebots/contracts/markdown-preview-text";
import type { RoomThreadLine } from "@pokebots/contracts/room-threads";
import { roomAuthorPicture, type SharedRoomPerson } from "@pokebots/contracts/shared-rooms";
import { pullRequestKeysIn, withoutCardLinks } from "@pokebots/team-client/pull-request-model";
import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import { useIsFocused } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import CircleX from "lucide-react-native/icons/circle-x";
import CornerUpRight from "lucide-react-native/icons/corner-up-right";
import GitFork from "lucide-react-native/icons/git-fork";
import {
  type ComponentProps,
  createContext,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  type GestureResponderEvent,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  FadeInDown,
  interpolate,
  Keyframe,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable, useUniwind } from "uniwind";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { BridgedServerMark } from "@/features/channels/components/bridged-server-mark";
import { ChatActivityRow, type ChatActivitySpec } from "@/features/chat/components/chat-activity-row";
import { ChatAppSuggestion } from "@/features/chat/components/chat-app-suggestion";
import { type ApprovalDecision, approvalTitle, ChatApprovalCard } from "@/features/chat/components/chat-approval-card";
import { ChatComputerLiveViewCard } from "@/features/chat/components/chat-computer-live-view-card";
import { ChatExchangeGroup, ChatExchangeMarker } from "@/features/chat/components/chat-exchange-marker";
import { ChatMarkdown, chatMarkdownHasTable } from "@/features/chat/components/chat-markdown";
import { ChatMcpSignInCard } from "@/features/chat/components/chat-mcp-sign-in-card";
import { ChatMemoryChanges } from "@/features/chat/components/chat-memory-changes";
import { ChatPlan } from "@/features/chat/components/chat-plan";
import { ChatSignInFailure } from "@/features/chat/components/chat-provider-sign-in";
import { ChatQuestionPrompt } from "@/features/chat/components/chat-question-prompt";
import {
  RoutineGroupsContext,
  type RoutineGroupsState,
  RoutineMarkerRow,
  RoutineRunGroupRow,
  routineGroupKind,
} from "@/features/chat/components/chat-routine-marker";
import { ChatSubagents } from "@/features/chat/components/chat-subagents";
import { ChatTurnStepsRow } from "@/features/chat/components/chat-turn-steps-row";
import { localAuthorFace, type MentionSubject, remoteAuthorFace } from "@/features/chat/components/mention-roster";
import { useActivityPresence } from "@/features/chat/components/use-activity-presence";
import { CHAT_ROW_GAP, type ChatMotion } from "@/features/chat/components/use-chat-motion";
import { useFoldScrollAnchor } from "@/features/chat/components/use-fold-scroll-anchor";
import { useMessageArrivals } from "@/features/chat/components/use-message-arrivals";
import type { QuestionPromptController } from "@/features/chat/components/use-question-prompt";
import {
  type ChatBubbleMessage,
  type ChatMarkerGroup,
  type ChatMessage,
  chatRowHolding,
  chatRowIndex,
  firstChatRowOf,
  groupExchangeMarkers,
  groupRoutineRunMarkers,
  indexChatMessages,
  type RoutineMarker,
} from "@/features/chat/model/chat-messages";
import type { TurnStepsSummary } from "@/features/chat/model/turn-thinking";
import { CalmBubbleContext } from "@/features/design-preview/model/calm-look";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { PullRequestCards } from "@/features/pull-requests/components/pull-request-cards";
import { useKnownPullRequests, usePullRequestStore } from "@/features/pull-requests/model/pull-request-stores";
import type { PullRequestChat } from "@/features/pull-requests/model/use-ask-in-chat";
import { RoomThreadRow } from "@/features/rooms-shared/components/room-thread-row";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import { useChatRowShown, useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import {
  MEMBER_BUBBLE_SHARE,
  mixColor,
  PLAIN_BUBBLE_SHARE,
  tintedMessageColor,
  useMessageColor,
} from "@/features/settings/model/message-color";
import { DeviceApprovalCard } from "@/features/shiply/components/device-approval-card";
import { DeviceSessionCard } from "@/features/shiply/components/device-session-card";
import { stopReadAloud } from "@/features/voice/model/message-reading";
import type { MobileAgent } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood, type MobileAgentActivity } from "@/features/workspace/model/agent-activity";
import type { PendingApproval } from "@/features/workspace/model/pending-approvals";
import { useColumnWidth } from "@/shared/components/adaptive-split";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useMotionPreference, useReducedMotion } from "@/shared/lib/motion";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { END_X, lineDirectionStyle, MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { type BubbleTone, bubbleTone } from "../model/bubble-tone";
import { chatDayLabels } from "../model/chat-day-markers";
import { mentionDraft } from "../model/chat-mentions";
import type { ChatTarget } from "../model/chat-target";
import {
  type MessageFileTarget,
  messageChipFileNames,
  messageFileDirectory,
  messageFileTarget,
  messageLinkFileTarget,
  messageTargetFileName,
} from "../model/message-file-target";
import { messageTime } from "../model/message-time";
import { isStreamingReply } from "../model/reply-reveal";
import { uploadProgressAt } from "../model/upload-progress";
import { type AttachmentTint, ChatAttachmentView } from "./chat-attachment";
import { useChatBackdropBase } from "./chat-backdrop-layer";
import { ChatSolidSurfaceProvider } from "./chat-bubble-fill";
import { ChatFileActionsContext, type OpenMessageFile, useMessageFileOpener } from "./chat-file-actions";
import { ChatImageGallery } from "./chat-image-gallery";
import { ChatImageGeneration, imageGenerationStatus } from "./chat-image-generation";
import { ChatImageViewerProvider, isStackImage, isViewableImage } from "./chat-image-viewer";
import { ChatListEndContext } from "./chat-list-end";
import { ChatMessageActionsButton, ChatMessageReactions, useMessageActions } from "./chat-message-actions";
import { ChatMessageGesture } from "./chat-message-gesture";
import { ChatOutboxStatus, OutboxMessageMenu, type OutboxRowStatus } from "./chat-outbox-status";
import { ChatSelectableText } from "./chat-selectable-text";
import {
  type ChatSwipeGesture,
  ChatSwipeGestureContext,
  type ChatTimeReveal,
  ChatTimeRevealContext,
  ChatTimesMountedContext,
  MESSAGE_TIME_WIDTH,
} from "./chat-swipe-gesture";
import { ChatTagActionsContext, useTaggedTabOpener } from "./chat-tag-actions";
import { ChatVideoGeneration } from "./chat-video-generation";
import { HistoryShownContext } from "./use-history-shown";
import { KeptOpenContext } from "./use-kept-open";
import { useReplyHaptics } from "./use-reply-haptics";

/** The most movement and time of a touch that ends the selection: more is a scroll or a hold. */
const TAP_SLOP = 10;
/** A message this long after the one before it gets a time stamp above it. */
const CALM_GROUP_GAP_MS = 60 * 60 * 1000;
const TAP_DURATION_MS = 400;
/** The selection handles stand this far out of the row of the selected message. */
const HANDLE_MARGIN = 24;

type ThinkingRow = Extract<ChatMessage, { kind: "thinking" }>;
/** A row that draws a message or a marker. */
type MessageRowMessage = Exclude<ChatMessage, ThinkingRow> | ChatMarkerGroup;
/**
 * A row of the list. Thinking steps show in the activity row or in the steps row above the answer.
 * Only the thinking row of a finished turn with no answer draws its steps row itself.
 */
type VisibleMessage = MessageRowMessage | ThinkingRow;
const NO_ROWS: VisibleMessage[] = [];
/**
 * While the chat opens on Android, the list renders only the latest rows, which the reader sees
 * first. The older rows come when the chat is in place, above the rows on screen.
 */
const OPENING_ROWS = 6;
/** The opening rows reach back to the latest user message when it is this near the end. */
const OPENING_ROWS_TO_USER = 12;
const ROW_STYLE = { paddingBottom: CHAT_ROW_GAP };
/** Under a note of a shared room with another note under it: the two read as one block. */
const FOLLOWED_NOTE_STYLE = { paddingBottom: 2 };
/** The side padding of the list. */
const LIST_PADDING = 16;
/** While the reply is short, the latest user message shows at most this part of the screen height. */
const ANCHOR_SHOWN_SHARE = 0.25;
/** A user's text bubble is at most this part of the list width, as `max-w-[92%]` on its row. */
const USER_BUBBLE_WIDTH = 0.92;

/** The list keeps the sizes it measured by message, so rows that stay keep their place when the data changes. */
function rowKey(message: VisibleMessage): string {
  return message.id;
}
/**
 * The size of a user bubble, an agent reply and a marker line differ a lot, so each kind has its own
 * average. The list places a row that it has not measured at the average of its kind, and moves the
 * rows when the real size differs: a fast scroll then stops with a jump. Routine groups differ in
 * size by state and count, so `routineGroupKind` gives them kinds of their own.
 */
function rowType(message: VisibleMessage, routineGroups: RoutineGroupsState): string {
  if (message.kind === "message") return message.author;
  if (message.kind === "routine-run-group") return routineGroupKind(routineGroups, message);
  return message.kind;
}
// A typical row of a mixed chat: a short reply with its action row. It decides how many rows the
// list prepares before it has measured any.
const ESTIMATED_ROW_SIZE = 150;
// The list renders one screen of rows above and below the visible rows, so a row has mounted and
// has its size before it comes into view. Chat rows are tall: the default of 250 pixels often
// prepares less than one row, and a quick scroll showed empty space and rows that grew in place.
const DRAW_SCREENS = 1;
// A scroll faster than about a screen per half second marks the list "light". A row that mounts then
// keeps the space of its previews and media, and draws them when the list slows down. The
// default threshold is three times faster, so an ordinary quick scroll rendered every row in full.
const ADAPTIVE_RENDER = { enterVelocity: 1.5, exitVelocity: 0.5 };
// Older messages that a page adds at the top, and rows that change size above the visible rows, do
// not move the messages that the reader sees.
const KEEP_VISIBLE_POSITION = { data: true, size: true };
const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true } };

const USER_MESSAGE_ENTRANCE = FadeInDown.duration(240)
  .easing(Easing.bezier(0.23, 1, 0.32, 1))
  .withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })
  .reduceMotion(ReduceMotion.System);
const REPLY_SIZE = { duration: 180, easing: Easing.bezier(0.23, 1, 0.32, 1), reduceMotion: ReduceMotion.System };
/**
 * The corner of a message bubble. React Native draws a radius as at most half of the shorter side,
 * so a one-line bubble is a pill and a taller one keeps this corner, with no measurement.
 */
const BUBBLE_CORNER = { borderCurve: "circular", borderRadius: 22 } as const;

function ChatBubble({
  children,
  agent,
  animateSize,
  className,
  style,
  fill,
}: PropsWithChildren<{
  agent: boolean;
  /** The solid fill of an agent bubble, or unset for the see-through fill. */
  fill: string | undefined;
  /** Off when Settings turns reply animation off: the background takes each new size at once. */
  animateSize: boolean;
  className: string;
  style: ComponentProps<typeof Animated.View>["style"];
}>) {
  // An animated size needs a layout event in JS for each new size. Android sends them late enough
  // that the background trails the text, so there, as with the animation off, the background fills
  // the bubble in the same layout pass as the text.
  const sized = agent && animateSize && !isAndroid;
  // The calm look's soft gray for an agent's bubble, in place of the solid fill.
  const calmFill = useContext(CalmBubbleContext);
  const bubbleFill = calmFill ?? fill;
  const size = useSharedValue({ width: 0, height: 0, measured: false });
  const background = useAnimatedStyle(() => {
    if (!sized) return {};
    const { width, height, measured } = size.get();
    // The first measurement is adopted without motion; only later growth during streaming animates.
    return {
      width: measured ? withTiming(width, REPLY_SIZE) : width,
      height: measured ? withTiming(height, REPLY_SIZE) : height,
    };
  });
  return (
    <Animated.View
      className={className}
      style={[style, BUBBLE_CORNER]}
      onLayout={
        sized
          ? ({ nativeEvent }) => {
              const previous = size.get();
              size.set({
                width: nativeEvent.layout.width,
                height: nativeEvent.layout.height,
                measured: previous.measured || previous.width > 0,
              });
            }
          : undefined
      }
    >
      {/* Only the childless background resizes. The list measures the actual
          content once, without a layout animation moving its native anchor. */}
      {agent ? (
        <Animated.View
          // A new view when the setting changes, so a filled background keeps no animated size.
          key={sized ? "sized" : "filled"}
          pointerEvents="none"
          className={bubbleFill ? "absolute left-0 top-0" : "absolute left-0 top-0 bg-control/60"}
          style={[
            BUBBLE_CORNER,
            sized ? null : StyleSheet.absoluteFill,
            bubbleFill ? { backgroundColor: bubbleFill } : null,
            background,
          ]}
        />
      ) : null}
      {children}
    </Animated.View>
  );
}

/** The saved page needs a notice only when the server is unreachable or a refresh failed. */
export function ChatHistoryNotice({
  state,
  retry,
}: {
  state: "waiting" | "failed" | "gone" | null;
  retry: () => void;
}) {
  const { t } = useText();
  if (state !== "waiting" && state !== "failed") return null;
  return (
    <View className="flex-row items-center justify-center gap-2 px-4 py-1">
      <Typography.Paragraph type="body-xs" accessibilityLiveRegion="polite" className="shrink text-text-secondary">
        {t(state === "waiting" ? "mobile.chat.history.savedWaiting" : "mobile.chat.history.savedFailed")}
      </Typography.Paragraph>
      {state === "failed" ? (
        <Button size="sm" variant="tertiary" onPress={retry}>
          <Button.Label>{t("common.tryAgain")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}

interface ChatMessageListProps {
  target: ChatTarget;
  /**
   * Shows a live card for each pull request that the agent links. It names the side thread, or null for
   * the agent's own chat, so a question about the pull request comes back to it. Unset: no cards.
   */
  pullRequestTaskId?: string | null;
  /** The color under the messages: the chat background, or the base color of the backdrop. */
  bubbleSurface: string;
  /**
   * The swipe away from Back of an agent's chat. It attaches to the list, and a bubble that replies
   * with a swipe in the same direction blocks it. Keep it for the life of the list: a change mounts
   * the list again.
   */
  swipeGesture?: ChatSwipeGesture;
  /** Android: how far the pull past the latest message moves the list up, as iOS bounces it. */
  pullShift?: SharedValue<number>;
  /** Android: the pan of the pull past the latest message. A hook gesture, on its own detector. */
  pullGesture?: PanGesture;
  /** False while the chat opens on Android: the list has only its latest rows until the chat is in place. */
  rowsShown: boolean;
  /** Something covers the list, such as the voice mode, so screen readers skip it. */
  accessibilityHidden?: boolean;
  activity?: MobileAgentActivity;
  /** The activity of each member agent that works in a channel. An agent chat has only `activity`. */
  activities?: MobileAgentActivity[];
  agents: MobileAgent[];
  /** Who a message can name. Absent uses `agents`, so an agent chat stays as it is. */
  markdownAgents?: readonly MentionSubject[];
  motion: ChatMotion;
  sending: boolean;
  /** The host accepted the sent message, and its turn does not show yet. */
  awaitingTurn: boolean;
  keyboardOffset: number;
  canSend: boolean;
  online: boolean;
  appActive: boolean;
  activeTurnId: string | null;
  /** The steps row of each finished turn, by the id of its first answer or, with no answer, of its thinking row. */
  turnSummaries?: ReadonlyMap<string, TurnStepsSummary>;
  /** Opens the thinking of a turn. Absent where no sheet can show it, such as a channel. */
  onOpenTurn?: (turnId: string) => void;
  /** Opens the subagents of a turn. Absent where no sheet can show them, such as a channel. */
  composerShowsSubagents?: boolean;
  onOpenSubagents?: (messageId: string) => void;
  /** Opens the memory changes of a turn. Absent where no sheet can show them, such as a channel. */
  onOpenMemoryChanges?: (messageId: string) => void;
  questionForm?: QuestionPromptController;
  /** Opens the form of an open question, in a channel where several agents can ask. */
  onSelectQuestion?: (messageId: string) => void;
  /** Rows under the activity, such as the tasks that the agent works on. */
  activityAccessory?: ReactNode | ((routine: RoutineMarker | null) => ReactNode);
  /** The approvals that this chat's agents wait on, shown below the activity as on the desktop. */
  approvals?: readonly PendingApproval[];
  /** The browser requests that this chat's agents wait on. The phone shows them above the composer. */
  browserRequests?: readonly BrowserTakeoverRequest[];
  serverName?: string;
  onRespondApproval?: (approval: PendingApproval, decision: ApprovalDecision) => Promise<void>;
  /** True when the server can send the whole copy of an approval that the phone has only in part. */
  readsWholeApprovals?: boolean;
  onLoadWholeApproval?: (approval: PendingApproval) => Promise<void>;
  foreground: ViewStyle["backgroundColor"];
  historyState: "ready" | "connecting" | "waiting" | "loading" | "error";
  /** Replaces the load-failed line, such as when the server no longer has this chat. */
  historyError?: string;
  /** True while the chat shows the messages that the phone kept and reads its latest page. */
  catchingUp?: boolean;
  messages: ChatMessage[];
  messageAliases: ReadonlyMap<string, string>;
  referenceMessages: ChatMessage[];
  hasOlder: boolean;
  olderLoading: boolean;
  olderError: boolean;
  onLoadOlder: () => void;
  muted: ViewStyle["backgroundColor"];
  showStarter: boolean;
  topInset: number;
  onRetryHistory: () => void;
  onReply?: (message: ChatBubbleMessage) => void;
  /** Opens a thread of a shared room, by the id of its first message. Absent where the chat has no threads. */
  onOpenThread?: (rootId: string, write: boolean) => void;
  /** The messages that can have a thread. Keep the set stable while its ids stay the same. */
  threadRootIds?: ReadonlySet<string>;
  /** The threads that show a line, by the message that each line stands under. */
  threadLines?: ReadonlyMap<string, readonly RoomThreadLine[]>;
  /** Copies the conversation through a message of `branchPoints` into a new thread. */
  onBranch?: (message: ChatBubbleMessage) => void;
  /** Deletes a message for everyone. Absent where the host cannot delete messages. */
  onDeleteMessage?: (message: ChatBubbleMessage) => Promise<void>;
  /** The reader can delete the messages of others too, not only the ones that they sent. */
  deletesAnyMessage?: boolean;
  /** Marks an agent's message and the messages after it unread. Absent where the host cannot. */
  onMarkUnread?: (message: ChatBubbleMessage) => void;
  /** The messages that Mark unread is on. All agent messages when unset. */
  markUnreadMessageIds?: ReadonlySet<string>;
  /** Pins or unpins a message of this chat. Absent where the host cannot pin messages. */
  onTogglePin?: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
  /** The pinned messages of this chat. */
  pinnedMessageIds?: ReadonlySet<string>;
  /**
   * The host messages from the one where the NEW line shows to the newest, in chat order. The line
   * shows above the first row of them. Keep the set stable while its ids stay the same.
   */
  unreadLineMessageIds?: ReadonlySet<string> | null;
  /** The open channels that the text of a message can go to. Keep the list stable while it stays the same. */
  sendChannels?: readonly { id: string; name: string }[];
  onSendToChannel?: (message: ChatBubbleMessage, channelId: string) => void;
  /** Sends a message that a card in the chat writes, such as Continue after a sign-in. False when it could not be sent. */
  onSendCardText?: (text: string) => boolean;
  /** The messages that offer a branch. Keep the set stable while its ids stay the same. */
  branchPoints?: ReadonlySet<string>;
  /**
   * In a branch thread, the row that the "Branched from" line follows, and the source's title. A null
   * title is a deleted source. Keep the object stable while its values stay the same.
   */
  branchDivider?: { afterId: string; label: string | null } | null;
  /** Opens the source of the branch. Absent where the source cannot open. */
  onOpenBranchSource?: () => void;
  /** Sets the reader's reaction on a message. `null` removes it. */
  onReact?: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
  /** The message whose text the reader selects in its bubble. */
  selectingMessageId?: string | null;
  onSelectText?: (message: ChatBubbleMessage) => void;
  /** The selected part of the message text, or an empty string. */
  onSelectionChange?: (selected: string) => void;
  /** A tap outside the selected text ends the selection. */
  onDismissSelection?: () => void;
  /** The message whose files are uploading, how many finished, and how to stop the rest. */
  upload?: {
    messageId: string;
    completed: number;
    /** The sent fraction of file number `completed`, from 0 to 1. */
    current: number;
    cancelling: boolean;
    cancel: () => void;
  } | null;
  /** The messages of this chat that wait on the phone or failed, by row id. */
  outboxStatuses?: ReadonlyMap<string, OutboxRowStatus>;
  /** A message from search. The chat opens at its row. */
  focusMessageId?: string | null;
  /** `focusMessageId` is the first unread message: the chat opens at the NEW line, with no highlight. */
  focusUnread?: boolean;
  onFocusPlaced?: () => void;
}

type ChatUpload = NonNullable<ChatMessageListProps["upload"]>;

/**
 * The inputs every row shares. The list keeps this object stable while a reply streams, so a
 * streamed chunk re-renders only the row whose message changed.
 */
interface MessageRowShared {
  agents: MobileAgent[];
  /** The presentation list drawn inside message text. */
  markdownAgents: readonly MentionSubject[];
  agentsById: ReadonlyMap<string, MobileAgent>;
  /** The people of a shared room, for the picture of another person's agent. */
  roomPeople: readonly SharedRoomPerson[] | undefined;
  serverId: string;
  canSend: boolean;
  muted: ViewStyle["backgroundColor"];
  themeMuted: string;
  foreground: ViewStyle["backgroundColor"];
  userForeground: string;
  /** Unset when the user's messages have no color. */
  userBubbleStyle: ComponentProps<typeof Animated.View>["style"] | undefined;
  /** The message color for the controls of an attachment, unset with the same setting. */
  attachmentTint: AttachmentTint | undefined;
  /** The colors of code in the user's bubble, unset with the same setting. */
  bubbleTone: BubbleTone | undefined;
  /**
   * Solid bubbles: the fill of a bubble with no color, the control fill mixed onto the surface. Unset
   * with see-through bubbles, which keep the translucent fill.
   */
  plainBubbleFill: string | undefined;
  backdropShown: boolean;
  /** Solid bubbles: the surface that a member color mixes onto. Unset with see-through bubbles. */
  solidBubbleSurface: string | undefined;
  firstMessageStyle: ComponentProps<typeof Animated.View>["style"];
  /** Arriving replies animate: the screen is focused, online, active, and shows the response. */
  animationActive: boolean;
  /** The words of arriving replies fade in and play their haptics: motion and screen reader settings allow it. */
  playbackActive: boolean;
  /** A screen reader cannot touch and hold, so each message gets a button for its actions. */
  screenReaderEnabled: boolean;
  /** Replies animate as they arrive: Settings and reduced motion allow it. */
  textReveal: boolean;
  replySession: { progress: Map<string, number> };
  replyHaptics: ReturnType<typeof useReplyHaptics>;
  canReply: boolean;
  canReact: boolean;
  /** The host deletes messages. A message that the reader did not send also needs `deletesAny`. */
  canDelete: boolean;
  deletesAny: boolean;
  /** The host marks an agent's message unread for the reader. */
  canMarkUnread: boolean;
  /** The host pins messages. */
  canPin: boolean;
  /** The pinned messages of this chat. Empty where the chat cannot pin. */
  pinnedIds: ReadonlySet<string>;
  /** The messages that can have a thread, in a shared room. */
  threadRootIds: ReadonlySet<string>;
  /** The open channels that the text of a message can go to. Empty where it cannot go to one. */
  sendChannels: readonly { id: string; name: string }[];
  canSelectText: boolean;
  canSelectQuestion: boolean;
  /** The messages that offer a branch. Empty where the chat cannot branch. */
  branchPoints: ReadonlySet<string>;
  /** The width inside the list padding. The iOS menu of a queued message does not limit its width. */
  listWidth: number;
  /** The agent of an agent chat. A workspace file that a message of no agent names is in its workspace. */
  fileAgentId: string | undefined;
  /** The live cards of linked pull requests. Null where the host or the chat has none. */
  pulls: { store: PullRequestStore; chat: PullRequestChat; agent: MobileAgent | undefined } | null;
  /** Opens the subagents of a turn in their sheet. Unset where no sheet can show them. */
  composerShowsSubagents: boolean;
  openSubagents: ((messageId: string) => void) | undefined;
  /** Opens the memory changes of a turn in their sheet. Unset where no sheet can show them. */
  openMemoryChanges: ((messageId: string) => void) | undefined;
  openFile: (
    file: MessageFileTarget,
    written: MessageFileTarget | null,
    attachment: AttachmentSummary | undefined,
  ) => Promise<void>;
  actions: {
    reply: (message: ChatBubbleMessage) => void;
    /** `write` shows the keyboard, after Reply in thread. */
    openThread: (rootId: string, write: boolean) => void;
    branch: (message: ChatBubbleMessage) => void;
    selectQuestion: (messageId: string) => void;
    react: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
    delete: (message: ChatBubbleMessage) => Promise<void>;
    markUnread: (message: ChatBubbleMessage) => void;
    togglePin: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
    /** Whether Mark unread is on this message. */
    marksUnread: (message: ChatBubbleMessage) => boolean;
    sendToChannel: (message: ChatBubbleMessage, channelId: string) => void;
    /** Sends the text of a card. False when it could not be sent. */
    sendCardText: (text: string) => boolean;
    selectText: (message: ChatBubbleMessage) => void;
    selectionChange: (selected: string) => void;
    /** The row of the selected message. A tap outside it ends the selection. */
    selectionArea: (view: ViewInstance | null) => void;
  };
}

/** What the host of a shared room wrote, such as who joined: a quiet line, as a day label is. */
function RoomNoteRow({ body }: { body: string }) {
  return (
    <Typography.Paragraph type="body-xs" align="center" className="px-4 text-muted" style={lineDirectionStyle(body)}>
      {body}
    </Typography.Paragraph>
  );
}

/** Where a new chat started, as the desktop divider shows it. The agent does not see the messages above. */
function ContextResetMarkerRow({ muted }: { muted: ViewStyle["backgroundColor"] }) {
  const { t } = useText();
  return (
    <View accessible className="flex-row items-center gap-3 py-2">
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <Typography.Paragraph type="body-sm" style={{ color: muted }}>
        {t("mobile.chat.contextReset")}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </View>
  );
}

/*
 * The NEW line arrives as on desktop: the badge comes in first, then each line grows out from it.
 * Layout animations run on the UI thread. Reduced motion shows the line at once.
 */
const LINE_EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const UNREAD_BADGE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: LINE_EASE_OUT },
})
  .duration(200)
  .reduceMotion(ReduceMotion.System);
const UNREAD_LINE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scaleX: 0 }] },
  100: { opacity: 1, transform: [{ scaleX: 1 }], easing: LINE_EASE_OUT },
})
  .duration(340)
  .delay(60)
  .reduceMotion(ReduceMotion.System);
// Each line grows from its end at the badge. The row runs right to left in RTL, so the ends swap.
const LINE_BEFORE_ORIGIN = END_X === 1 ? "100% 50%" : "0% 50%";
const LINE_AFTER_ORIGIN = END_X === 1 ? "0% 50%" : "100% 50%";

/**
 * The NEW line above the first unread message of the chat, as on desktop. With chat colors on, it has
 * the agent's color, as the reader's bubbles do; else the accent of the unread marks. It animates once
 * for each new place: the list draws a row again when it scrolls back into view, and that draw shows
 * the line at once. `animated` holds the rows where it already arrived.
 */
function UnreadLineRow({
  rowId,
  color,
  animated,
}: {
  rowId: string;
  color: string | undefined;
  animated: Set<string>;
}) {
  const { t } = useText();
  const [arrives] = useState(() => !animated.has(rowId));
  useEffect(() => {
    animated.add(rowId);
  }, [animated, rowId]);
  const line = color ? { backgroundColor: color } : undefined;
  return (
    <View
      accessible
      accessibilityLabel={t("mobile.chat.unread.lineLabel")}
      className="flex-row items-center gap-2 pt-1 pb-3"
    >
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_BEFORE_ORIGIN }, line]}
      />
      <Animated.View entering={arrives ? UNREAD_BADGE_IN : undefined}>
        <Typography.Paragraph
          type="body-xs"
          className="font-semibold text-accent"
          style={color ? { color } : undefined}
        >
          {t("mobile.chat.unread.line")}
        </Typography.Paragraph>
      </Animated.View>
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_AFTER_ORIGIN }, line]}
      />
    </View>
  );
}

/**
 * The line after the messages that a branch copied, as on desktop. A tap opens the source, unless
 * the source was deleted.
 */
function BranchDividerRow({
  label,
  onOpen,
  muted,
}: {
  label: string | null;
  onOpen: (() => void) | undefined;
  muted: ViewStyle["backgroundColor"];
}) {
  const { t } = useText();
  const text =
    label === null
      ? t("mobile.chat.threads.branchedFromDeleted")
      : t("mobile.chat.threads.branchedFrom", { title: label });
  const content = (
    <>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <GitFork size={14} color={String(muted)} />
      <Typography.Paragraph type="body-sm" numberOfLines={1} className="shrink" style={{ color: muted }}>
        {text}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </>
  );
  if (label === null || !onOpen)
    return (
      <View accessible accessibilityLabel={text} className="flex-row items-center gap-2 pt-4 pb-2">
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={text}
      onPress={() => {
        void haptics.selection();
        onOpen();
      }}
      className="flex-row items-center gap-2 pt-4 pb-2"
      style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
    >
      {content}
    </Pressable>
  );
}

function playbackEligible(message: VisibleMessage) {
  return (
    message.kind === "message" &&
    message.author === "agent" &&
    (message.streaming || message.status === "completed") &&
    !message.superseded &&
    // A progress update enters with all of its text, as on desktop.
    !message.progress &&
    (!message.speaker || message.speaker.kind === "agent")
  );
}

function playbackEnabled(message: VisibleMessage, shared: MessageRowShared, arriving: boolean) {
  return playbackEligible(message) && shared.playbackActive && arriving;
}

const MessageRow = memo(function MessageRow({
  message,
  isFirstUser,
  source,
  questionForm,
  upload,
  outbox,
  selecting = false,
  arriving,
  shared,
}: {
  message: MessageRowMessage;
  /** The first message of the chat, sent from this phone: it rises from the composer. */
  isFirstUser: boolean;
  arriving: boolean;
  /** The message this one replies to. */
  source?: ChatMessage;
  /** Set only on the row of the question it controls. */
  questionForm?: QuestionPromptController;
  /** Set only on the row whose files are uploading. */
  upload?: ChatUpload;
  /** Set only on a message that waits on the phone or failed. */
  outbox?: OutboxRowStatus;
  /** The reader selects the text of this message in its bubble. */
  selecting?: boolean;
  shared: MessageRowShared;
}) {
  const { t } = useText();
  const [selectionHeight, setSelectionHeight] = useState(0);
  // A message that the host does not have yet, or that still streams, has no host ID to act on:
  // it has no actions. A partial message has none until its full text arrives.
  const bubble = message.kind === "message" && !outbox && !message.streaming && !message.partial ? message : null;
  // A touch and hold on the bubble opens the sheet with its actions, so the text selects only after
  // Select text in that sheet, in a read-only field that covers it with all of its text selected.
  const selectable = Boolean(bubble?.body.trim()) && shared.canSelectText;
  const messageActions = useMessageActions(
    bubble?.progress
      ? // A progress update is a step of its turn, as on desktop: no reply, reaction or delete.
        {
          messageId: bubble.id,
          copyText: messageCopyText(bubble),
          createdAt: bubble.createdAt,
          onSelectText: selectable ? () => shared.actions.selectText(bubble) : undefined,
          readAloudId: bubble.id,
        }
      : bubble
        ? {
            messageId: bubble.id,
            copyText: messageCopyText(bubble),
            createdAt: bubble.createdAt,
            reactions: bubble.reactions,
            onReact: shared.canReact ? (emoji) => shared.actions.react(bubble, emoji) : undefined,
            onReply: shared.canReply ? () => shared.actions.reply(bubble) : undefined,
            onReplyInThread: shared.threadRootIds.has(bubble.id)
              ? () => shared.actions.openThread(bubble.id, true)
              : undefined,
            onBranch: shared.branchPoints.has(bubble.id) ? () => shared.actions.branch(bubble) : undefined,
            onSelectText: selectable ? () => shared.actions.selectText(bubble) : undefined,
            onDelete:
              shared.canDelete && (shared.deletesAny || bubble.mine) ? () => shared.actions.delete(bubble) : undefined,
            // As on desktop, only an agent's message marks the chat unread from it.
            onMarkUnread:
              shared.canMarkUnread && bubble.author === "agent" && shared.actions.marksUnread(bubble)
                ? () => shared.actions.markUnread(bubble)
                : undefined,
            pinned: shared.pinnedIds.has(bubble.id),
            onTogglePin: shared.canPin
              ? () => shared.actions.togglePin(bubble, !shared.pinnedIds.has(bubble.id))
              : undefined,
            sendToChannel:
              shared.sendChannels.length > 0 && bubble.body.trim()
                ? {
                    channels: shared.sendChannels,
                    onSend: (channelId) => shared.actions.sendToChannel(bubble, channelId),
                  }
                : undefined,
            readAloudId: bubble.author === "agent" ? bubble.id : undefined,
            files: bubble.attachments?.length
              ? { serverId: shared.serverId, attachments: bubble.attachments }
              : undefined,
          }
        : null,
  );
  const {
    agents,
    markdownAgents,
    agentsById,
    serverId,
    canSend,
    muted,
    themeMuted,
    foreground,
    userForeground,
    userBubbleStyle,
    plainBubbleFill,
    solidBubbleSurface,
    firstMessageStyle,
    replySession,
    replyHaptics,
    actions,
  } = shared;
  const eligible = playbackEligible(message);
  const enabled = playbackEnabled(message, shared, arriving);
  const complete = message.kind === "message" && message.status === "completed";
  const playback = useMemo(
    () =>
      eligible
        ? {
            id: message.id,
            complete,
            progress: replySession.progress,
            enabled,
            onWord: replyHaptics.onWord,
            onFlush: replyHaptics.onFlush,
            onComplete: replyHaptics.onComplete,
          }
        : undefined,
    [eligible, message.id, complete, replySession.progress, enabled, replyHaptics],
  );
  // The author of a channel message: its agent, or a person.
  const speaker = message.kind === "message" && message.speaker ? agentsById.get(message.speaker.id) : undefined;
  // A person or agent on another server, through a linked room: the name, then the server.
  // In a shared room the host names the author and, for an agent, the person who owns it.
  const sharedAuthor = message.kind === "message" ? message.speaker?.shared : undefined;
  const speakerOrigin =
    message.kind === "message" && message.speaker && !sharedAuthor ? bridgedAuthorOrigin(message.speaker) : null;
  const speakerName =
    message.kind === "message" && message.speaker
      ? (sharedAuthor?.name ?? speakerOrigin?.sender ?? message.speaker.name)
      : "";
  // Another person in a shared room: a person's bubble on the left, with their initials and name.
  const personBubble = sharedAuthor?.kind === "person" && !sharedAuthor.you;
  const speakerOwner =
    sharedAuthor?.kind === "agent" ? (sharedAuthor.you ? t("mobile.channel.room.you") : sharedAuthor.owner) : undefined;
  // An agent that is not on this server: in a shared room its owner says how its picture is drawn.
  const roomFace =
    !speaker && sharedAuthor?.kind === "agent" && shared.roomPeople
      ? remoteAuthorFace(shared.roomPeople, sharedAuthor.owner ?? "", sharedAuthor.name, sharedAuthor.look)
      : null;
  const localRoomFace = speaker && shared.roomPeople ? localAuthorFace(shared.roomPeople, speaker.id) : null;
  // A workspace file is in the workspace of the agent that wrote the message, as on desktop. A person's
  // message in a channel names shared files only.
  const fileAgentId = message.kind !== "message" ? undefined : message.speaker ? speaker?.id : shared.fileAgentId;
  const fileBody = message.kind === "message" ? message.body : "";
  const finishedBody = message.kind !== "message" || !isStreamingReply(message);
  // A pull request that the host knows has a live card under the message, in place of the link at the end
  // of a line. Copy and Select text keep the link.
  const pulls = message.kind === "message" && message.author === "agent" && finishedBody ? shared.pulls : null;
  const pullKeys = useMemo(() => (pulls ? pullRequestKeysIn(fileBody) : NO_PULLS), [pulls, fileBody]);
  const knownPulls = useKnownPullRequests(pulls?.store ?? null, pullKeys);
  const shownBody = useMemo(
    () => (knownPulls.size > 0 ? withoutCardLinks(fileBody, (key) => knownPulls.has(key)) : fileBody),
    [knownPulls, fileBody],
  );
  // A table stands out of the bubble, between the bubbles of the text around it, as the screen is too
  // narrow for a table in a bubble. While the reader selects text, the message is one bubble again,
  // so the selectable text can cover it.
  const tableOutside = useMemo(() => chatMarkdownHasTable(fileBody, finishedBody), [fileBody, finishedBody]);
  const openFile = shared.openFile;
  const fileAttachments = message.kind === "message" && message.author === "agent" ? message.attachments : undefined;
  const openMessageFile = useMemo<OpenMessageFile>(() => {
    const directory = messageFileDirectory(fileBody);
    // A chip with the name of an attachment of the message opens the attachment, whose card does not show.
    const attachmentOf = (file: MessageFileTarget) => {
      const name = messageTargetFileName(file);
      return fileAttachments?.find((attachment) => attachment.name === name);
    };
    return {
      code: (text) => {
        const target = messageFileTarget(text, directory, fileAgentId);
        return target ? () => void openFile(target.file, target.written, attachmentOf(target.file)) : null;
      },
      link: (href) => {
        const target = messageLinkFileTarget(href, fileAgentId);
        return target ? () => void openFile(target, null, attachmentOf(target)) : null;
      },
    };
  }, [fileBody, fileAgentId, fileAttachments, openFile]);
  // Another person in an agent chat: a person's bubble in their own colour, seeded by the member id
  // as on desktop, so it does not read as the reader's own.
  const memberColor =
    message.kind === "message" && message.sender ? avatarHeadColor(message.sender.id, null) : undefined;
  const tone =
    message.kind === "message" && message.author === "user" && userBubbleStyle && !memberColor
      ? shared.bubbleTone
      : undefined;
  const textColor = tone ? userForeground : foreground;
  // A file of an agent's message that the text opens with a chip does not show again as a card, as on
  // desktop: the chip opens the attachment. The text is finished, so a chip that streams in does not
  // hide its card early.
  const chipFiles = useMemo(
    () =>
      message.kind === "message" && message.author === "agent" && finishedBody && message.attachments?.length
        ? messageChipFileNames(fileBody, fileAgentId)
        : null,
    [message, finishedBody, fileBody, fileAgentId],
  );
  // A generation owns its first attachment, the image or the video; any further files follow in order.
  const files =
    message.kind === "message"
      ? (
          (message.imageGeneration || message.videoGeneration ? message.attachments?.slice(1) : message.attachments) ??
          []
        ).filter((attachment) => !chipFiles?.has(attachment.name))
      : [];
  // Two or more images in one message show together, as on desktop. A message that is still
  // sending shows the same stack at once, with the progress on each card, so it does not change
  // its shape when the host's row replaces it.
  const gallery = message.kind === "message" ? files.filter(isStackImage) : [];
  const fileUpload = (attachment: AttachmentSummary) =>
    upload ? uploadProgressAt(files.indexOf(attachment), upload.completed, upload.current) : undefined;
  const markdownProps = {
    agents: markdownAgents,
    body: shownBody,
    finished: finishedBody,
    selectable: message.kind === "message" && message.author === "user" && !bubble,
    color: textColor,
    tone,
    playback,
    animationEnabled: shared.animationActive && arriving,
    align: message.kind === "message" && message.author === "user" ? ("end" as const) : ("start" as const),
  };
  // The wrappers keep their identity while their inputs stay, so `ChatMarkdown` and its table blocks
  // keep their memo when the row renders again for another reason, such as its actions.
  // Keep the fill over custom backdrops, where the image can obscure plain text.
  const plainReply = message.kind === "message" && message.author === "agent" && !personBubble && !shared.backdropShown;
  const bubbleFor = useCallback(
    (children: ReactNode, key?: string) =>
      plainReply ? (
        <View key={key} className="self-stretch py-1">
          {children}
        </View>
      ) : message.kind === "message" ? (
        <ChatBubble
          key={key}
          agent={message.author === "agent" && !personBubble}
          fill={plainBubbleFill}
          animateSize={shared.textReveal}
          className={
            message.author === "user"
              ? `max-w-full self-end px-4 py-3 ${userBubbleStyle || memberColor || plainBubbleFill ? "" : "bg-control/60"}`
              : personBubble
                ? `max-w-full self-start px-4 py-3 ${plainBubbleFill ? "" : "bg-control/60"}`
                : "max-w-full self-start px-4 py-3"
          }
          style={[
            { borderCurve: "circular", overflow: "hidden" },
            // A row with files is as wide as the list, and its column takes the width of its widest
            // child. A percentage would be of that column: the text wraps after the row has its
            // height, and the bubble covers the next row. The width in points does not depend on it.
            (message.author === "user" || personBubble) && message.attachments?.length
              ? { maxWidth: shared.listWidth * USER_BUBBLE_WIDTH }
              : undefined,
            personBubble && plainBubbleFill ? { backgroundColor: plainBubbleFill } : undefined,
            message.author === "user"
              ? memberColor
                ? {
                    backgroundColor:
                      (solidBubbleSurface && mixColor(solidBubbleSurface, memberColor, MEMBER_BUBBLE_SHARE)) ||
                      `${memberColor}38`,
                  }
                : (userBubbleStyle ?? (plainBubbleFill ? { backgroundColor: plainBubbleFill } : undefined))
              : undefined,
          ]}
        >
          {children}
        </ChatBubble>
      ) : null,
    [
      message,
      personBubble,
      plainReply,
      shared.textReveal,
      shared.listWidth,
      userBubbleStyle,
      memberColor,
      plainBubbleFill,
      solidBubbleSurface,
    ],
  );
  // A table out of the user's bubble is as wide as the widest bubble and on its side.
  const sentTable = useCallback(
    (table: ReactNode, key: string) => (
      <View key={key} className="self-end" style={{ width: shared.listWidth * USER_BUBBLE_WIDTH }}>
        {table}
      </View>
    ),
    [shared.listWidth],
  );
  // With a message color, the card of the table stands on that color, with the corners of the table.
  const tableOnColor = useCallback(
    (card: ReactNode) => (
      <Animated.View style={[{ borderRadius: 16, borderCurve: "continuous", overflow: "hidden" }, userBubbleStyle]}>
        {card}
      </Animated.View>
    ),
    [userBubbleStyle],
  );
  const rendered =
    message.kind === "routine" ? (
      <RoutineMarkerRow key={message.id} message={message} />
    ) : message.kind === "routine-run-group" ? (
      <RoutineRunGroupRow key={message.id} group={message} />
    ) : message.kind === "room-note" ? (
      <RoomNoteRow key={message.id} body={message.body} />
    ) : message.kind === "context-reset" ? (
      <ContextResetMarkerRow key={message.id} muted={muted} />
    ) : message.kind === "app-suggestion" ? (
      <ChatAppSuggestion key={message.id} serverId={serverId} messageId={message.id} appId={message.appId} />
    ) : message.kind === "exchange-group" ? (
      <ChatExchangeGroup key={message.id} group={message} agents={agents} agentsById={agentsById} muted={muted} />
    ) : message.kind === "exchange" || message.kind === "channel-routing" ? (
      <ChatExchangeMarker key={message.id} message={message} agents={agents} agentsById={agentsById} muted={muted} />
    ) : message.kind === "plan" ? (
      <ChatPlan key={message.id} message={message} />
    ) : message.kind === "mcp-sign-in" ? (
      <ChatMcpSignInCard
        key={message.id}
        serverId={serverId}
        mcpServerId={message.mcpServerId}
        canSend={canSend}
        muted={muted}
        onContinue={actions.sendCardText}
      />
    ) : message.kind === "computer-live-view" ? (
      <ChatComputerLiveViewCard key={message.id} serverId={serverId} machineId={message.machineId} />
    ) : message.kind === "device-session" ? (
      <DeviceSessionCard key={message.id} serverId={serverId} task={message.task} lease={message.lease} />
    ) : message.kind === "device-request" ? (
      <DeviceApprovalCard key={message.id} serverId={serverId} requestId={message.requestId} />
    ) : message.kind === "subagents" ? (
      <ChatSubagents
        key={message.id}
        message={message}
        onOpen={shared.openSubagents}
        composerShowsSubagents={shared.composerShowsSubagents}
      />
    ) : message.kind === "memory-changes" ? (
      <ChatMemoryChanges key={message.id} message={message} onOpen={shared.openMemoryChanges} />
    ) : message.kind === "question" ? (
      <ChatQuestionPrompt
        key={message.id}
        serverId={serverId}
        prompt={message.prompt}
        uiBlock={message.uiBlock}
        controller={questionForm}
        canSend={canSend}
        onActivate={shared.canSelectQuestion ? () => actions.selectQuestion(message.id) : undefined}
      />
    ) : (
      <Animated.View
        key={message.id}
        entering={
          arriving && !isFirstUser ? (message.author === "user" ? USER_MESSAGE_ENTRANCE : undefined) : undefined
        }
        className={
          message.author === "user"
            ? "max-w-full items-end self-end gap-2"
            : plainReply
              ? "items-start self-stretch gap-2"
              : "max-w-full items-start self-start gap-2"
        }
        style={[{ borderCurve: "circular" }, isFirstUser ? firstMessageStyle : undefined]}
      >
        {memberColor && message.sender ? (
          <Typography.Paragraph type="body-xs" className="shrink px-1" numberOfLines={1} style={{ color: memberColor }}>
            {message.sender.name.trim() || t("mobile.chat.speaker.memberFallback")}
          </Typography.Paragraph>
        ) : null}
        {message.speaker && message.author !== "user" ? (
          <View className="flex-row items-center gap-1 px-1">
            {message.speaker.kind === "agent" ? (
              <BloubAvatarThumbnail
                agentId={speaker?.id}
                serverId={speaker?.serverId}
                {...(roomFace
                  ? { imageUrl: roomAuthorPicture(shared.roomPeople ?? [], sharedAuthor?.owner ?? "", speakerName) }
                  : {})}
                seed={
                  localRoomFace ? localRoomFace.seed : (speaker?.avatarSeed ?? roomFace?.seed ?? message.speaker.id)
                }
                hue={localRoomFace ? localRoomFace.hue : (speaker?.avatarHue ?? roomFace?.hue ?? null)}
                color={localRoomFace ? localRoomFace.color : (speaker?.avatarColor ?? roomFace?.color ?? null)}
                size={20}
              />
            ) : null}
            {personBubble ? (
              <ProfileAvatar
                neutral
                name={speakerName}
                imageUrl={roomAuthorPicture(shared.roomPeople ?? [], speakerName)}
                size={20}
              />
            ) : null}
            <Typography.Paragraph type="body-xs" className="shrink text-muted" numberOfLines={1}>
              {message.superseded ? t("mobile.chat.speaker.superseded", { name: speakerName }) : speakerName}
              {/* In the same line of text, so long names end in one ellipsis. */}
              {speakerOwner ? <Text className="text-muted/70"> {speakerOwner}</Text> : null}
            </Typography.Paragraph>
            {speakerOrigin ? (
              <View
                className="shrink flex-row items-center gap-1"
                accessible
                accessibilityLabel={t("mobile.channel.bridge.from", { server: speakerOrigin.server })}
              >
                <BridgedServerMark serverKey={speakerOrigin.serverKey} name={speakerOrigin.server} size={14} />
                <Typography.Paragraph type="body-xs" className="shrink text-muted opacity-70" numberOfLines={1}>
                  {speakerOrigin.server}
                </Typography.Paragraph>
              </View>
            ) : null}
          </View>
        ) : null}
        {message.imageGeneration ? (
          <ChatImageGeneration
            generation={message.imageGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {message.videoGeneration ? (
          <ChatVideoGeneration
            generation={message.videoGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {gallery.length > 1 ? (
          <ChatImageGallery
            attachments={gallery}
            uploads={upload ? gallery.map(fileUpload) : undefined}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
          />
        ) : null}
        {(gallery.length > 1 ? files.filter((attachment) => !isStackImage(attachment)) : files).map((attachment) => (
          <ChatAttachmentView
            key={attachment.id}
            attachment={attachment}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
            upload={fileUpload(attachment)}
            tint={shared.attachmentTint}
            visual={message.visual}
          />
        ))}
        {upload && upload.completed < (message.attachments?.length ?? 0) ? (
          <Button variant="ghost" size="sm" className="self-end" isDisabled={upload.cancelling} onPress={upload.cancel}>
            <Button.Label>
              {upload.cancelling
                ? t("mobile.chat.upload.cancelling")
                : t("mobile.chat.upload.cancel", {
                    completed: upload.completed,
                    total: message.attachments?.length ?? 0,
                  })}
            </Button.Label>
          </Button>
        ) : null}
        {(selecting ? fileBody : shownBody).trim() ? (
          tableOutside && !selecting ? (
            <ChatFileActionsContext value={openMessageFile}>
              <ChatMarkdown
                {...markdownProps}
                renderText={bubbleFor}
                renderTable={message.kind === "message" && message.author === "user" ? sentTable : undefined}
                tableFrame={tone ? tableOnColor : undefined}
              />
            </ChatFileActionsContext>
          ) : (
            bubbleFor(
              // The message text stays mounted while the reader selects, so it does not change size or
              // play its reveal again. The selectable text covers it at the same place.
              <View style={selecting ? { minHeight: selectionHeight } : undefined}>
                <View
                  style={selecting ? { opacity: 0 } : undefined}
                  accessibilityElementsHidden={selecting}
                  importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
                >
                  <ChatFileActionsContext value={openMessageFile}>
                    <ChatMarkdown {...markdownProps} />
                  </ChatFileActionsContext>
                </View>
                {selecting ? (
                  <ChatSelectableText
                    text={markdownPlainText(message.body)}
                    color={textColor}
                    onHeight={setSelectionHeight}
                    onSelectionChange={actions.selectionChange}
                  />
                ) : null}
              </View>,
            )
          )
        ) : null}
      </Animated.View>
    );
  if (message.kind !== "message") return rendered;
  // The reaction pill hangs below the bubble and moves with it on a swipe, so it is inside the
  // gesture, with room kept under the bubble.
  const withReactions =
    messageActions.open && messageActions.shown.length > 0 ? (
      <View className="mb-5">
        {rendered}
        <ChatMessageReactions
          align={message.author === "user" ? "end" : "start"}
          reactions={messageActions.shown}
          agentsById={agentsById}
          onReact={messageActions.react}
        />
      </View>
    ) : (
      rendered
    );
  const replyPreview =
    source?.kind === "message"
      ? mentionDraft(source.body).text || t("mobile.chat.reply.attachment")
      : t("mobile.chat.reply.unavailable");
  return (
    <View
      key={message.id}
      // The selected text: a tap here does not end the selection.
      ref={selecting ? actions.selectionArea : undefined}
      className={
        personBubble && !message.attachments?.length
          ? "max-w-[92%] self-start gap-1"
          : plainReply
            ? "self-stretch gap-1"
            : message.author === "agent"
              ? "max-w-full self-start gap-1"
              : message.attachments?.length
                ? "max-w-full self-end gap-1"
                : "max-w-[92%] self-end gap-1"
      }
    >
      {message.replyToMessageId ? (
        <View className={`flex-row items-center gap-1 ${message.author === "user" ? "self-end" : "self-start"}`}>
          <CornerUpRight size={14} color={themeMuted} style={MIRROR_IN_RTL} />
          <Typography.Paragraph
            type="body-xs"
            numberOfLines={1}
            className="shrink text-muted"
            style={lineDirectionStyle(replyPreview)}
            accessibilityLabel={t("mobile.chat.reply.to", { text: replyPreview })}
          >
            {replyPreview}
          </Typography.Paragraph>
        </View>
      ) : null}
      {message.author === "agent" ? (
        <ChatMessageGesture
          align={plainReply ? "stretch" : "start"}
          selecting={selecting}
          // A progress update is a step of its turn: it takes no reply, as on desktop.
          onReply={shared.canReply && !message.progress ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      ) : outbox ? (
        <OutboxMessageMenu
          status={outbox}
          maxWidth={message.attachments?.length ? shared.listWidth : shared.listWidth * USER_BUBBLE_WIDTH}
        >
          {rendered}
        </OutboxMessageMenu>
      ) : (
        <ChatMessageGesture
          align="end"
          selecting={selecting}
          onReply={shared.canReply ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      )}
      {pulls && pullKeys.length > 0 ? <PullRequestCards {...pulls} keys={pullKeys} /> : null}
      {message.author === "user" && message.status === "failed" ? (
        message.failureReason ? (
          <ChatSignInFailure
            reason={message.failureReason}
            message={message}
            fallback={<TurnFailure reason={message.failureReason} />}
          />
        ) : (
          <TurnFailure reason={undefined} />
        )
      ) : null}
      {outbox ? <ChatOutboxStatus status={outbox} /> : null}
      {messageActions.open && shared.screenReaderEnabled ? (
        <ChatMessageActionsButton align={message.author === "user" ? "end" : "start"} onOpen={messageActions.open} />
      ) : null}
    </View>
  );
});

/**
 * What the rows read besides their message. The list renders a row again only when its message
 * changes, so the rows read the rest from this context and render again when it changes.
 */
interface RowContextValue {
  shared: MessageRowShared;
  /** Each row of the list as it is now, by its id. */
  rowsById: ReadonlyMap<string, VisibleMessage>;
  arrivals: ReadonlySet<string>;
  /** The rows after the latest user message, which hide while the first message rises. */
  responseIds: ReadonlySet<string>;
  responseVisible: boolean;
  responseStyle: ComponentProps<typeof Animated.View>["style"];
  firstUserId: string | null;
  messagesById: ReadonlyMap<string, ChatMessage>;
  promptController: QuestionPromptController | undefined;
  upload: ChatUpload | null | undefined;
  outboxStatuses: ReadonlyMap<string, OutboxRowStatus> | undefined;
  selectingMessageId: string | null;
  turnSummaries: ReadonlyMap<string, TurnStepsSummary> | undefined;
  threadLines: ReadonlyMap<string, readonly RoomThreadLine[]> | undefined;
  onOpenTurn: ((turnId: string) => void) | undefined;
  /** The day and time above each message that opens a day. */
  dayLabels: ReadonlyMap<string, string>;
  /** The quiet gray of the calm look's time stamps, or null in the current look. */
  calmStampColor: string | null;
  /** The "Branched from" line and the row that it follows. */
  branchDivider: { rowId: string; label: string | null; onOpen: (() => void) | undefined } | null;
  /** The row that the NEW line shows above. */
  unreadLineRowId: string | null;
  /** The agent color of the NEW line, with chat colors on. */
  unreadLineColor: string | undefined;
  /** The rows where the NEW line already arrived, so a row drawn again does not animate it again. */
  unreadLineAnimated: Set<string>;
  /** The row of the message that the chat opened at, such as a pinned message, while it is highlighted. */
  highlightedRowId: string | null;
  highlightColor: string;
  /** The rows whose highlight already showed, so a row drawn again does not show it again. */
  highlightShown: Set<string>;
}

/** The highlight of a message that the chat opened at, as on desktop: an accent tint that fades out. */
const FOCUS_HIGHLIGHT_OPACITY = 0.16;
const FOCUS_HIGHLIGHT_IN_MS = 180;
const FOCUS_HIGHLIGHT_HOLD_MS = 900;
const FOCUS_HIGHLIGHT_OUT_MS = 700;
/** Opacity only, so it shows with reduced motion too: it tells the reader which message opened. */
const FOCUS_HIGHLIGHT_IN = {
  duration: FOCUS_HIGHLIGHT_IN_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};
const FOCUS_HIGHLIGHT_OUT = {
  duration: FOCUS_HIGHLIGHT_OUT_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};

function FocusHighlight({ rowId, color, shown }: { rowId: string; color: string; shown: Set<string> }) {
  const opacity = useSharedValue(0);
  // The list draws a row again when it comes back into view. The highlight shows once.
  const [first] = useState(() => !shown.has(rowId));
  useEffect(() => {
    if (!first) return;
    shown.add(rowId);
    opacity.set(
      withSequence(
        withTiming(FOCUS_HIGHLIGHT_OPACITY, FOCUS_HIGHLIGHT_IN),
        withDelay(FOCUS_HIGHLIGHT_HOLD_MS, withTiming(0, FOCUS_HIGHLIGHT_OUT)),
      ),
    );
  }, [first, rowId, shown, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (!first) return null;
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute -inset-x-2 -top-1 rounded-2xl"
      // The tint reaches 4 pt past the row, so it stays inside the gap to the next row.
      style={[{ backgroundColor: color, bottom: CHAT_ROW_GAP - 4, borderCurve: "continuous" }, style]}
    />
  );
}

const RowContext = createContext<RowContextValue | null>(null);

const MESSAGE_TIME = { hour: "numeric", minute: "2-digit" } as const;

/**
 * The time of a message, at the middle height of the message, so each time is level with its own
 * bubble. It comes in from past the end of the chat with the swipe, fading in, and stops at the end
 * of the screen once it is in; the bubbles can move on past that. A screen reader reads the time in
 * the actions sheet.
 */
function MessageTime({ createdAt, reveal }: { createdAt: string; reveal: SharedValue<number> }) {
  const mounted = useContext(ChatTimesMountedContext);
  return mounted ? <MessageTimeLabel createdAt={createdAt} reveal={reveal} /> : null;
}

function MessageTimeLabel({ createdAt, reveal }: { createdAt: string; reveal: SharedValue<number> }) {
  const { format } = useText();
  const label = useMemo(() => {
    const at = messageTime(createdAt);
    return Number.isNaN(at) ? null : format.date(new Date(at), MESSAGE_TIME);
  }, [createdAt, format]);
  const style = useAnimatedStyle(() => {
    const distance = reveal.get();
    return {
      opacity: interpolate(distance, [MESSAGE_TIME_WIDTH * 0.25, MESSAGE_TIME_WIDTH], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateX: Math.max(0, MESSAGE_TIME_WIDTH - distance) * END_X }],
    };
  });
  if (!label) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute top-0 bottom-0 items-end justify-center"
      // The time ends 12 pt before the edge of the screen, inside the side padding of the list.
      style={[{ end: -(LIST_PADDING - 12), width: MESSAGE_TIME_WIDTH }, style]}
    >
      <Typography.Paragraph type="body-xs" numberOfLines={1} className="text-muted">
        {label}
      </Typography.Paragraph>
    </Animated.View>
  );
}

/**
 * A message bubble and its time. Only the bubble moves with the swipe that shows the times: the day
 * label, the steps row, markers and dividers of the chat stay in place.
 */
function MessageWithTime({
  createdAt,
  reveal,
  children,
}: PropsWithChildren<{ createdAt: string | undefined; reveal: SharedValue<number> }>) {
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -reveal.get() * END_X }] }));
  return (
    <View>
      <Animated.View style={moved}>{children}</Animated.View>
      {createdAt ? <MessageTime createdAt={createdAt} reveal={reveal} /> : null}
    </View>
  );
}

/**
 * `item` is the row as the list holds it. The list keeps its rows while only their content changes
 * (see `useListRows`), so the row reads its message from the context.
 */
function ChatRow({ item }: { item: VisibleMessage }) {
  const row = useContext(RowContext);
  const timeReveal = useContext(ChatTimeRevealContext);
  if (!row) return null;
  const message = row.rowsById.get(item.id) ?? item;
  const response = row.responseIds.has(message.id);
  const turn = row.turnSummaries?.get(message.id);
  const openTurn = row.onOpenTurn;
  const day = row.dayLabels.get(message.id);
  const messageRow =
    message.kind === "thinking" ? null : (
      <MessageRow
        message={message}
        isFirstUser={message.id === row.firstUserId}
        source={
          message.kind === "message" && message.replyToMessageId
            ? row.messagesById.get(message.replyToMessageId)
            : undefined
        }
        questionForm={message.id === row.promptController?.messageId ? row.promptController : undefined}
        upload={row.upload?.messageId === message.id ? row.upload : undefined}
        outbox={row.outboxStatuses?.get(message.id)}
        selecting={message.id === row.selectingMessageId}
        arriving={row.arrivals.has(message.id)}
        shared={row.shared}
      />
    );
  return (
    <Animated.View
      style={[
        message.kind === "room-note" && message.followed ? FOLLOWED_NOTE_STYLE : ROW_STYLE,
        response ? row.responseStyle : undefined,
      ]}
      accessibilityElementsHidden={response && !row.responseVisible}
      importantForAccessibility={response && !row.responseVisible ? "no-hide-descendants" : "auto"}
    >
      {message.id === row.highlightedRowId ? (
        <FocusHighlight rowId={message.id} color={row.highlightColor} shown={row.highlightShown} />
      ) : null}
      {day ? (
        row.calmStampColor ? (
          <Typography.Paragraph
            type="body-xs"
            align="center"
            className="pb-3 pt-2"
            style={{ color: row.calmStampColor }}
          >
            {day}
          </Typography.Paragraph>
        ) : (
          <Typography.Paragraph type="body-xs" align="center" className="pb-3 pt-1 text-muted">
            {day}
          </Typography.Paragraph>
        )
      ) : null}
      {message.id === row.unreadLineRowId ? (
        <UnreadLineRow rowId={message.id} color={row.unreadLineColor} animated={row.unreadLineAnimated} />
      ) : null}
      {turn ? (
        <ChatTurnStepsRow
          summary={turn}
          muted={row.shared.themeMuted}
          onPress={openTurn ? () => openTurn(turn.turnId) : undefined}
        />
      ) : null}
      {message.kind === "message" && timeReveal ? (
        <MessageWithTime createdAt={message.createdAt} reveal={timeReveal.offset}>
          {messageRow}
        </MessageWithTime>
      ) : (
        messageRow
      )}
      {row.threadLines?.get(message.id)?.map((line) => (
        <RoomThreadRow
          key={line.rootId}
          line={line}
          agentsById={row.shared.agentsById}
          people={row.shared.roomPeople}
          own={message.kind === "message" && message.author === "user"}
          onOpen={() => row.shared.actions.openThread(line.rootId, false)}
        />
      ))}
      {row.branchDivider?.rowId === message.id ? (
        <BranchDividerRow label={row.branchDivider.label} onOpen={row.branchDivider.onOpen} muted={row.shared.muted} />
      ) : null}
    </Animated.View>
  );
}

function renderRow({ item }: { item: VisibleMessage }) {
  return <ChatRow item={item} />;
}

/** True when both lists have the same rows in the same order: the same ids, each of the same kind. */
function sameRowStructure(
  previous: readonly VisibleMessage[],
  next: readonly VisibleMessage[],
  type: (message: VisibleMessage) => string,
): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const before = previous[index];
    const after = next[index];
    if (before === after) continue;
    if (!before || !after || before.id !== after.id || type(before) !== type(after)) return false;
  }
  return true;
}

/**
 * The rows that the list gets as its data. A streamed chunk gives one row a new object, and the list
 * takes a row with a new object as a change of its data: it then reads the key and the place of each
 * loaded row again, on each chunk. The list needs a new array only when a row comes, goes, moves or
 * changes its kind. Until then it keeps the array that it has, and each row reads its content from
 * `RowContext` by its id.
 */
function useListRows(rows: VisibleMessage[], type: (message: VisibleMessage) => string): VisibleMessage[] {
  const kept = useRef(rows);
  if (kept.current !== rows && !sameRowStructure(kept.current, rows, type)) kept.current = rows;
  return kept.current;
}

/** The header and the footer of the list change more often than the list: they read their content from here. */
const ListHeaderContext = createContext<ReactNode>(null);
const ListFooterContext = createContext<ReactNode>(null);

function ChatListHeader() {
  return useContext(ListHeaderContext);
}

function ChatListFooter() {
  return useContext(ListFooterContext);
}

const LIST_HEADER = <ChatListHeader />;
const LIST_FOOTER = <ChatListFooter />;
const LIST_STYLE = { flex: 1 } as const;

/**
 * The latest rows of the chat. They include the latest user message when it is near, so the list
 * keeps the same space under that message when the older rows come.
 */
function openingRows(rows: VisibleMessage[]): VisibleMessage[] {
  const start = Math.max(0, rows.length - OPENING_ROWS);
  const user = rows.findLastIndex((message) => message.kind === "message" && message.author === "user");
  const from = user >= 0 && user >= rows.length - OPENING_ROWS_TO_USER ? Math.min(start, user) : start;
  return from === 0 ? rows : rows.slice(from);
}

/** Every image the chat can show itself in the loaded messages, in chat order. */
function conversationImages(messages: readonly VisibleMessage[]): AttachmentSummary[] {
  return messages.flatMap((message) =>
    message.kind === "message" ? (message.attachments ?? []).filter(isViewableImage) : [],
  );
}

/** The text that Copy puts on the clipboard: tags and file references show their names. */
function messageCopyText(message: ChatBubbleMessage): string {
  const attachmentNames = new Map((message.attachments ?? []).map((attachment) => [attachment.id, attachment.name]));
  return expandAttachmentReferences(expandChatTagReferences(message.body), (reference) =>
    attachmentNames.get(reference.attachmentId),
  ).trim();
}

/** Under a user message whose turn failed. A reason that is missing or not safe to show uses the fallback. */
function TurnFailure({ reason }: { reason: string | undefined }) {
  const { t, errorMessage } = useText();
  const [danger] = useCSSVariable(["--pokebots-danger-text"]);
  const text = errorMessage(reason, t("mobile.chat.failure.fallback"));
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLabel={`${t("mobile.chat.failure.title")}. ${text}`}
      className="flex-row items-start gap-1.5 self-end px-1"
    >
      <CircleX size={14} color={String(danger)} strokeWidth={2} style={{ marginTop: 2 }} />
      <Typography.Paragraph type="body-xs" numberOfLines={6} className="shrink text-danger-text">
        {text}
      </Typography.Paragraph>
    </View>
  );
}

/** The motion state that only the screen reads. It changes while the reader scrolls. */
const SCREEN_MOTION = new Set(["atLatest", "userScrolled"]);

/** Whether the props or the motion state hold the same values, apart from the keys in `ignored`. */
function sameValues<T extends Omit<ChatMessageListProps, "motion"> | ChatMotion>(
  a: T,
  b: T,
  ignored?: ReadonlySet<string>,
): boolean {
  const before = new Map<string, unknown>(Object.entries(a));
  const after = Object.entries(b);
  return (
    after.length === before.size &&
    after.every(([key, value]) => ignored?.has(key) || (before.has(key) && Object.is(before.get(key), value)))
  );
}

/**
 * The list draws again when a prop changes, but not when only the motion state that the screen
 * reads changes. Remove a key from `SCREEN_MOTION` before the list reads it.
 */
function sameListProps(previous: ChatMessageListProps, next: ChatMessageListProps): boolean {
  const { motion: previousMotion, ...previousRest } = previous;
  const { motion: nextMotion, ...nextRest } = next;
  return sameValues(previousRest, nextRest) && sameValues(previousMotion, nextMotion, SCREEN_MOTION);
}

const NO_APPROVALS: readonly PendingApproval[] = [];
const NO_BROWSER_REQUESTS: readonly BrowserTakeoverRequest[] = [];
const NO_IDS: ReadonlySet<string> = new Set();
const NO_PULLS: readonly string[] = [];
const NO_CHANNELS: readonly { id: string; name: string }[] = [];

export const ChatMessageList = memo(function ChatMessageList({
  bubbleSurface,
  pullRequestTaskId,
  upload,
  outboxStatuses,
  target,
  rowsShown,
  accessibilityHidden = false,
  activity,
  activities,
  agents,
  markdownAgents = agents,
  motion,
  sending,
  awaitingTurn,
  keyboardOffset,
  canSend,
  online,
  appActive,
  activeTurnId,
  turnSummaries,
  onOpenTurn,
  onOpenSubagents,
  composerShowsSubagents = false,
  onOpenMemoryChanges,
  questionForm,
  onSelectQuestion,
  activityAccessory,
  approvals = NO_APPROVALS,
  browserRequests = NO_BROWSER_REQUESTS,
  serverName = "",
  onRespondApproval,
  readsWholeApprovals = false,
  onLoadWholeApproval,
  foreground,
  historyState,
  historyError,
  catchingUp = false,
  messages,
  messageAliases,
  referenceMessages,
  hasOlder,
  olderLoading,
  olderError,
  onLoadOlder,
  muted,
  showStarter,
  topInset,
  onRetryHistory,
  onReply,
  onOpenThread,
  threadRootIds = NO_IDS,
  threadLines,
  onBranch,
  onDeleteMessage,
  deletesAnyMessage = false,
  onMarkUnread,
  markUnreadMessageIds,
  onTogglePin,
  pinnedMessageIds = NO_IDS,
  unreadLineMessageIds = null,
  sendChannels = NO_CHANNELS,
  onSendToChannel,
  onSendCardText,
  branchPoints = NO_IDS,
  branchDivider = null,
  onOpenBranchSource,
  onReact,
  selectingMessageId = null,
  onSelectText,
  onSelectionChange,
  onDismissSelection,
  focusMessageId = null,
  focusUnread = false,
  onFocusPlaced,
  swipeGesture,
  pullShift,
  pullGesture,
}: ChatMessageListProps) {
  const { t, format, sourceText } = useText();
  const isFocused = useIsFocused();
  // How far the bubbles move to show the message times. A swipe on a message bubble sets it.
  const timeOffset = useSharedValue(0);
  const [timesMounted, setTimesMounted] = useState(false);
  const timeReveal = useMemo<ChatTimeReveal>(
    () => ({ offset: timeOffset, mount: () => setTimesMounted(true) }),
    [timeOffset],
  );
  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const messagesById = useMemo(
    () => indexChatMessages(messages, messageAliases, referenceMessages),
    [messages, messageAliases, referenceMessages],
  );
  const [screenReaderEnabled, setScreenReaderEnabled] = useState(false);
  // A message that reads aloud stops when its chat closes.
  useEffect(() => stopReadAloud, []);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setScreenReaderEnabled(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReaderEnabled);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const announcedPromptId = useRef<string | null>(null);
  useEffect(() => {
    const promptId = questionForm?.messageId ?? null;
    if (!questionForm?.question || !promptId || announcedPromptId.current === promptId) return;
    announcedPromptId.current = promptId;
    AccessibilityInfo.announceForAccessibility(
      t("mobile.chat.question.inputRequired", { question: markdownInlinePlainText(questionForm.question.question) }),
    );
  }, [questionForm?.messageId, questionForm?.question, t]);
  const announcedApprovals = useRef(new Set<string>());
  useEffect(() => {
    for (const approval of approvals) {
      const key = String(approval.requestId);
      if (announcedApprovals.current.has(key)) continue;
      announcedApprovals.current.add(key);
      AccessibilityInfo.announceForAccessibility(
        t("mobile.chat.approval.inputRequired", {
          name: agentsById.get(approval.agentId)?.name ?? target.name,
          title: approvalTitle(approval, t),
        }),
      );
    }
  }, [approvals, agentsById, target.name, t]);
  const [themeForegroundColor, themeMutedColor] = useCSSVariable(["--pokebots-text-primary", "--pokebots-text-muted"]);
  const themeForeground = String(themeForegroundColor);
  const themeMuted = String(themeMutedColor);
  const reducedMotion = useReducedMotion();
  const textReveal = useMotionPreference("textReveal");
  const animateMessages = isFocused && online && appActive;
  // The latest page that a kept chat reads brings messages that the user did not watch arrive.
  const watchesArrivals = animateMessages && historyState === "ready" && !catchingUp;
  const replyHaptics = useReplyHaptics(watchesArrivals && motion.responseVisible);
  const conversationKey = JSON.stringify([target.serverId, target.kind, target.id]);
  const replySession = useMemo(
    () => ({
      key: conversationKey,
      progress: new Map<string, number>(),
      // The rows that the reader opened or closed in this chat, for a row that the list mounts again.
      keptOpen: new Map<string, boolean>(),
    }),
    [conversationKey],
  );
  const arrivals = useMessageArrivals(replySession.key, messages, watchesArrivals);
  const messageColorMode = useMessageColor((state) => state.mode);
  const customMessageColor = useMessageColor((state) => state.customColor);
  const messageColorStyle = useMessageColor((state) => state.style);
  // A page that an agent set as the backdrop can bring the color of the reader's bubbles, as on desktop.
  const backdropBubbleColor = useChatBackdrop((state) =>
    state.choice === "agent" ? state.agentPage?.bubbles?.yours : undefined,
  );
  const [themeSurface, controlFill] = useCSSVariable(["--pokebots-bg-surface", "--pokebots-bg-control"]);
  // See-through bubbles apply only over a backdrop. With no backdrop, bubbles are always solid.
  const seeThroughSetting = useMessageColor((state) => state.seeThrough);
  const backdropShown = useChatBackdropBase() !== null;
  const seeThrough = seeThroughSetting && backdropShown;
  // Solid bubbles take the look of the see-through fill on the surface under them, so a chat with no
  // backdrop looks as before, and a backdrop does not show through a bubble.
  const solidBubbleSurface = seeThrough ? undefined : bubbleSurface;
  const plainBubbleFill = seeThrough
    ? undefined
    : (mixColor(bubbleSurface, String(controlFill), PLAIN_BUBBLE_SHARE) ?? String(controlFill));
  const dark = useUniwind().theme === "dark";
  // In an agent chat, the reader's bubbles take the agent's color, whatever the message color setting.
  const calmTimeColor = useCalmColors().time;
  const calmAgentColor = target.kind === "agent";
  const solidBubbleColor =
    (calmAgentColor ? undefined : backdropBubbleColor) ??
    (messageColorMode === "custom" && !calmAgentColor
      ? customMessageColor
      : avatarHeadColor(
          target.kind === "agent" ? target.avatarSeed : target.id,
          target.kind === "agent" ? target.avatarHue : null,
          target.kind === "agent" ? target.avatarColor : null,
        ));
  // Tint mixes a part of the color into the bubble surface, as the desktop Tint does.
  const userBubbleColor =
    messageColorStyle === "tint" && !calmAgentColor
      ? tintedMessageColor(solidBubbleColor, String(themeSurface), dark)
      : solidBubbleColor;
  // A channel has no one agent color for the reader's messages.
  const coloredMessages = calmAgentColor || messageColorMode === "custom";
  // Dark text on a light color and white text on a dark one, so the text stays readable.
  const userForeground = readableOn(userBubbleColor);
  const userBubbleStyle = useMemo(() => ({ backgroundColor: userBubbleColor }), [userBubbleColor]);

  const rowShown = useChatRowShown(turnSummaries);
  const groupedMessages = useMemo(
    () =>
      groupRoutineRunMarkers(
        groupExchangeMarkers(
          // The row that the chat opens at and the row before a branch line stay, also when a
          // setting hides their kind.
          messages.filter(
            (message) =>
              rowShown(message) ||
              (message.kind !== "thinking" && (message.id === focusMessageId || message.id === branchDivider?.afterId)),
          ),
        ),
        {
          unreadMessageIds: unreadLineMessageIds,
          // The NEW line already ends a group, so the group of the first unread message stays folded.
          focusMessageId: focusUnread ? null : focusMessageId,
          branchRowId: branchDivider?.afterId,
        },
      ),
    [messages, rowShown, unreadLineMessageIds, focusMessageId, focusUnread, branchDivider?.afterId],
  );
  // Fold only a standalone marker at the actual end. A group, a hidden later row, a
  // search target or a divider must keep its original place in the history.
  const last = groupedMessages.at(-1);
  const inlineRoutine =
    typeof activityAccessory === "function" &&
    last?.kind === "routine" &&
    last === messages.at(-1) &&
    !focusMessageId &&
    last.id !== branchDivider?.afterId &&
    (!unreadLineMessageIds || firstChatRowOf(groupedMessages, unreadLineMessageIds) !== groupedMessages.length - 1)
      ? last
      : null;
  const visibleMessages = useMemo(
    () => (inlineRoutine ? groupedMessages.slice(0, -1) : groupedMessages),
    [groupedMessages, inlineRoutine],
  );
  // One pass over the loaded rows when they change; the rows read their label from the context.
  // It also stamps the time between groups of messages that are an hour apart, in a quiet gray.
  const calmStampColor = calmTimeColor;
  const dayLabels = useMemo(
    () => chatDayLabels(visibleMessages, { t, format }, { hasOlder, groupGapMs: CALM_GROUP_GAP_MS }),
    [visibleMessages, t, format, hasOlder],
  );
  // Every image of the loaded messages, in chat order, for the viewer's carousel.
  const images = useMemo(() => conversationImages(visibleMessages), [visibleMessages]);
  // On Android the first commit of the chat has no rows, so the open animation starts at once. The
  // latest rows render after it, while the chat slides in, so the list can take its place before
  // the chat is in place. A chat that opens at a message from search waits for all of its rows.
  const [openingShown, setOpeningShown] = useState(false);
  useEffect(() => {
    if (rowsShown || openingShown) return;
    const frame = requestAnimationFrame(() => setOpeningShown(true));
    return () => cancelAnimationFrame(frame);
  }, [rowsShown, openingShown]);
  const startsAtEnd = motion.startsAtEnd;
  // The list renders only the rows in and near the view, so it gets every loaded message.
  const rows = useMemo(
    () => (rowsShown ? visibleMessages : openingShown && startsAtEnd ? openingRows(visibleMessages) : NO_ROWS),
    [rowsShown, openingShown, startsAtEnd, visibleMessages],
  );
  const tailIndex = rows.findLastIndex((message) => message.kind === "message" && message.author === "user");
  // The NEW line stands on the first unread message that has a row, as the line does.
  const focusIndex = !focusMessageId
    ? -1
    : focusUnread
      ? unreadLineMessageIds
        ? firstChatRowOf(rows, unreadLineMessageIds)
        : -1
      : chatRowIndex(rows, focusMessageId);
  const canLoadOlder = online && hasOlder && !olderLoading;
  useFoldScrollAnchor(motion.listRef);
  // The chat opens at the row of a message from search after the list has its rows in place.
  const placedFocus = useRef<string | null>(null);
  const focusId = historyState === "ready" && rowsShown && focusIndex >= 0 ? (rows[focusIndex]?.id ?? null) : null;
  const focusHandlers = useRef({ openAt: motion.openAt, onFocusPlaced });
  focusHandlers.current = { openAt: motion.openAt, onFocusPlaced };
  // The row that the chat opened at shows a short highlight once it is in place, as on desktop.
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const highlightShown = useRef(new Set<string>());
  const highlightColor = String(useCSSVariable("--pokebots-accent"));
  useEffect(() => {
    if (!focusId || !motion.listPlaced || placedFocus.current === focusId) return;
    placedFocus.current = focusId;
    // The search hold ends after the row is in view, so the chat does not move to the latest message first.
    void focusHandlers.current.openAt(focusIndex, focusUnread).then(() => {
      if (!focusUnread) setHighlightedRowId(focusId);
      focusHandlers.current.onFocusPlaced?.();
    });
  }, [focusId, focusIndex, focusUnread, motion.listPlaced]);
  // The loaded rows do not show the NEW line, so the chat opens at the latest message.
  const unreadRowMissing =
    focusUnread && Boolean(focusMessageId) && historyState === "ready" && rowsShown && focusIndex < 0;
  // The chat showed without the NEW line, such as while the server connected. It does not move to
  // the line later, under the reader.
  const shownWithoutUnread = focusUnread && motion.historyVisible && placedFocus.current === null;
  useEffect(() => {
    if (unreadRowMissing || shownWithoutUnread) focusHandlers.current.onFocusPlaced?.();
  }, [unreadRowMissing, shownWithoutUnread]);
  const header = topInset + 84;
  const screen = useWindowDimensions();
  // A long message, such as pasted text, shows only its end under the header, so the reply starts
  // on the screen. A message with images is not cut: the top of its images stays in view.
  const tailRow = rows[tailIndex];
  const tailHasImages = tailRow?.kind === "message" && Boolean(tailRow.attachments?.some(isStackImage));
  const anchorMaxSize = tailHasImages ? undefined : Math.round(screen.height * ANCHOR_SHOWN_SHARE);
  const onAnchorReady = motion.onAnchorReady;
  // The latest user message can always move to the top of the chat: the list adds blank space
  // under it while the rows after it are shorter than the screen.
  const anchoredEndSpace = useMemo<AnchoredEndSpaceConfig | undefined>(
    () =>
      tailIndex >= 0
        ? {
            anchorIndex: tailIndex,
            anchorOffset: header,
            anchorMaxSize,
            onReady: (info) => onAnchorReady(info, anchorMaxSize),
          }
        : undefined,
    [tailIndex, header, anchorMaxSize, onAnchorReady],
  );
  const sharedValues = useMemo(
    () => ({ scrollOffset: motion.scrollOffset, isAtEnd: motion.atEnd }),
    [motion.scrollOffset, motion.atEnd],
  );
  const columnWidth = useColumnWidth();
  const insets = useSafeAreaInsets();
  const estimatedListSize = useMemo(
    () => ({ width: columnWidth, height: screen.height }),
    [columnWidth, screen.height],
  );
  const onListReady = motion.onListReady;
  const hasRows = rows.length > 0;
  const onReady = useCallback(() => onListReady(hasRows), [onListReady, hasRows]);
  const selectionArea = useRef<ViewInstance | null>(null);
  const actionHandlers = useRef({
    onReply,
    onOpenThread,
    onBranch,
    onReact,
    onDeleteMessage,
    onMarkUnread,
    markUnreadMessageIds,
    onTogglePin,
    onSendToChannel,
    onSendCardText,
    onSelectText,
    onSelectionChange,
    onSelectQuestion,
  });
  actionHandlers.current = {
    onReply,
    onOpenThread,
    onBranch,
    onReact,
    onDeleteMessage,
    onMarkUnread,
    markUnreadMessageIds,
    onTogglePin,
    onSendToChannel,
    onSendCardText,
    onSelectText,
    onSelectionChange,
    onSelectQuestion,
  };
  const actions = useMemo<MessageRowShared["actions"]>(
    () => ({
      reply: (message) => actionHandlers.current.onReply?.(message),
      openThread: (rootId, write) => actionHandlers.current.onOpenThread?.(rootId, write),
      branch: (message) => actionHandlers.current.onBranch?.(message),
      selectQuestion: (messageId) => actionHandlers.current.onSelectQuestion?.(messageId),
      react: async (message, emoji) => actionHandlers.current.onReact?.(message, emoji),
      delete: async (message) => actionHandlers.current.onDeleteMessage?.(message),
      markUnread: (message) => actionHandlers.current.onMarkUnread?.(message),
      togglePin: async (message, pinned) => actionHandlers.current.onTogglePin?.(message, pinned),
      marksUnread: (message) => actionHandlers.current.markUnreadMessageIds?.has(message.id) ?? true,
      sendToChannel: (message, channelId) => actionHandlers.current.onSendToChannel?.(message, channelId),
      sendCardText: (text) => actionHandlers.current.onSendCardText?.(text) ?? false,
      selectText: (message) => actionHandlers.current.onSelectText?.(message),
      selectionChange: (selected) => actionHandlers.current.onSelectionChange?.(selected),
      selectionArea: (view) => {
        selectionArea.current = view;
      },
    }),
    [],
  );
  // A tap, not a scroll, outside the selected text ends the selection. Touch events only listen, so
  // the tap still reaches the button or the text under it.
  const touchStart = useRef<{ x: number; y: number; time: number } | null>(null);
  const dismissSelection = useRef(onDismissSelection);
  dismissSelection.current = onDismissSelection;
  const onTouchStart = ({ nativeEvent }: GestureResponderEvent) => {
    touchStart.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, time: nativeEvent.timestamp };
  };
  const onTouchEnd = ({ nativeEvent }: GestureResponderEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const area = selectionArea.current;
    if (!start || !area || !dismissSelection.current) return;
    const moved = Math.hypot(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y);
    if (moved > TAP_SLOP || nativeEvent.timestamp - start.time > TAP_DURATION_MS) return;
    const { pageX, pageY } = nativeEvent;
    area.measureInWindow((x, y, width, height) => {
      // The selection handles stand out of the row, so a touch near it is still on the selection.
      const inside =
        pageX >= x - HANDLE_MARGIN &&
        pageX <= x + width + HANDLE_MARGIN &&
        pageY >= y - HANDLE_MARGIN &&
        pageY <= y + height + HANDLE_MARGIN;
      if (!inside) dismissSelection.current?.();
    });
  };
  const animationActive = animateMessages && motion.responseVisible;
  // The parent passes new handler functions on each render. The rows call them through
  // `actionHandlers`, so only their presence keeps `shared`, and every row, from rendering again.
  const canReply = Boolean(onReply);
  const canReact = Boolean(onReact);
  const canDelete = Boolean(onDeleteMessage);
  const canMarkUnread = Boolean(onMarkUnread);
  const canPin = Boolean(onTogglePin);
  const shownPinnedIds = onTogglePin ? pinnedMessageIds : NO_IDS;
  const shownThreadRootIds = onOpenThread ? threadRootIds : NO_IDS;
  const shownSendChannels = onSendToChannel ? sendChannels : NO_CHANNELS;
  const canSelectText = Boolean(onSelectText);
  const canSelectQuestion = Boolean(onSelectQuestion);
  const shownBranchPoints = onBranch ? branchPoints : NO_IDS;
  // The rows keep clear of the side insets: the rail of iPhone Duo and the edges in landscape.
  const listWidth = columnWidth - insets.left - insets.right - LIST_PADDING * 2;
  const messageFiles = useMessageFileOpener(target.serverId);
  const roomPeople = target.kind === "channel" ? target.room?.people : undefined;
  const pullStore = usePullRequestStore(target.serverId);
  const pullAgent = target.kind === "agent" ? agentsById.get(target.id) : undefined;
  const pulls = useMemo<MessageRowShared["pulls"]>(
    () =>
      pullStore && pullRequestTaskId !== undefined && target.kind === "agent"
        ? {
            store: pullStore,
            chat: { serverId: target.serverId, agentId: target.id, taskId: pullRequestTaskId ?? undefined },
            agent: pullAgent,
          }
        : null,
    [pullStore, pullRequestTaskId, target.kind, target.serverId, target.id, pullAgent],
  );
  const shared = useMemo<MessageRowShared>(
    () => ({
      agents,
      markdownAgents,
      agentsById,
      roomPeople,
      serverId: target.serverId,
      canSend,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle: coloredMessages ? userBubbleStyle : undefined,
      backdropShown,
      plainBubbleFill,
      solidBubbleSurface,
      attachmentTint: coloredMessages ? { color: userBubbleColor, foreground: userForeground } : undefined,
      bubbleTone: coloredMessages ? bubbleTone(userForeground) : undefined,
      firstMessageStyle: motion.firstMessageStyle,
      animationActive,
      playbackActive: animationActive && textReveal && !screenReaderEnabled,
      screenReaderEnabled,
      textReveal,
      replySession,
      replyHaptics,
      canReply,
      canReact,
      canDelete,
      deletesAny: deletesAnyMessage,
      canMarkUnread,
      canPin,
      pinnedIds: shownPinnedIds,
      threadRootIds: shownThreadRootIds,
      sendChannels: shownSendChannels,
      canSelectText,
      canSelectQuestion,
      branchPoints: shownBranchPoints,
      listWidth,
      fileAgentId: target.kind === "agent" ? target.id : undefined,
      pulls,
      openSubagents: onOpenSubagents,
      composerShowsSubagents,
      openMemoryChanges: onOpenMemoryChanges,
      openFile: messageFiles.open,
      actions,
    }),
    [
      agents,
      markdownAgents,
      agentsById,
      roomPeople,
      target.kind,
      target.serverId,
      canSend,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle,
      userBubbleColor,
      coloredMessages,
      backdropShown,
      plainBubbleFill,
      solidBubbleSurface,
      motion.firstMessageStyle,
      screenReaderEnabled,
      animationActive,
      textReveal,
      replySession,
      replyHaptics,
      canReply,
      canReact,
      canDelete,
      deletesAnyMessage,
      canMarkUnread,
      canPin,
      shownPinnedIds,
      shownThreadRootIds,
      shownSendChannels,
      canSelectText,
      canSelectQuestion,
      shownBranchPoints,
      listWidth,
      target.id,
      pulls,
      onOpenSubagents,
      composerShowsSubagents,
      onOpenMemoryChanges,
      messageFiles.open,
      actions,
    ],
  );
  const { responseStyle, responseVisible } = motion;
  // The prompt controller is a new object on each render. Without a prompt it is left out, so the
  // list does not render every row again.
  const promptController = questionForm?.messageId ? questionForm : undefined;
  const responseIds = useMemo(() => new Set(rows.slice(tailIndex + 1).map((row) => row.id)), [rows, tailIndex]);
  // The opening rows do not start at the first message of the chat.
  const firstUserId = rowsShown && tailIndex === 0 && !hasOlder ? (rows[0]?.id ?? null) : null;
  // The line follows its row, or the row of the group that holds it.
  const openBranchSource = useRef(onOpenBranchSource);
  openBranchSource.current = onOpenBranchSource;
  const canOpenBranchSource = Boolean(onOpenBranchSource);
  const dividerRowId = useMemo(() => {
    const afterId = branchDivider?.afterId;
    if (!afterId) return null;
    return visibleMessages[chatRowHolding(visibleMessages, afterId)]?.id ?? null;
  }, [branchDivider?.afterId, visibleMessages]);
  // The NEW line shows above the first unread row. A message without a row, such as a thinking step,
  // gives the line to the next row that has one.
  const unreadLineColor = coloredMessages ? userBubbleColor : undefined;
  const unreadLineAnimated = useRef(new Set<string>());
  const unreadLineRowId = useMemo(() => {
    if (!unreadLineMessageIds) return null;
    return visibleMessages[firstChatRowOf(visibleMessages, unreadLineMessageIds)]?.id ?? null;
  }, [unreadLineMessageIds, visibleMessages]);
  const rowBranchDivider = useMemo<RowContextValue["branchDivider"]>(
    () =>
      dividerRowId && branchDivider
        ? {
            rowId: dividerRowId,
            label: branchDivider.label,
            onOpen: canOpenBranchSource ? () => openBranchSource.current?.() : undefined,
          }
        : null,
    [dividerRowId, branchDivider, canOpenBranchSource],
  );
  // Routine runs start as one closed line.
  const [routineGroupsState] = useState<RoutineGroupsState>(() => ({
    collapse: true,
    groups: new Map(),
  }));
  const routineRowType = useCallback(
    (message: VisibleMessage) => rowType(message, routineGroupsState),
    [routineGroupsState],
  );
  const listRows = useListRows(rows, routineRowType);
  const rowsById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const rowContext = useMemo<RowContextValue>(
    () => ({
      shared,
      rowsById,
      arrivals,
      responseIds,
      responseVisible,
      responseStyle,
      firstUserId,
      messagesById,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      threadLines,
      onOpenTurn,
      dayLabels,
      calmStampColor,
      branchDivider: rowBranchDivider,
      unreadLineRowId,
      unreadLineColor,
      unreadLineAnimated: unreadLineAnimated.current,
      highlightedRowId,
      highlightColor,
      highlightShown: highlightShown.current,
    }),
    [
      shared,
      rowsById,
      arrivals,
      responseIds,
      responseVisible,
      responseStyle,
      firstUserId,
      messagesById,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      threadLines,
      onOpenTurn,
      dayLabels,
      calmStampColor,
      rowBranchDivider,
      unreadLineRowId,
      unreadLineColor,
      highlightedRowId,
      highlightColor,
    ],
  );
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const activitySpec = (activity?: MobileAgentActivity): ChatActivitySpec | null => {
    const latestThinking = messages.findLast(
      (message) => message.kind === "thinking" && message.turnId === (activity?.turnId ?? activeTurnId),
    );
    // In a channel, only the reply of this activity's agent counts.
    const replying = messages.some(
      (message) =>
        isStreamingReply(message) &&
        message.kind === "message" &&
        message.body.trim() &&
        (!activity?.agentId || !message.speaker || message.speaker.id === activity.agentId),
    );
    // One run of text, as desktop shows it: the row clamps the label, and blank lines would fill it.
    // With the thinking display off, the row says only that the agent thinks.
    const latestStep =
      showThinking && !replying && latestThinking?.kind === "thinking" ? latestThinking.steps.at(-1) : undefined;
    // A progress update shows as a message, so the row does not say it again.
    const thinkingDetail = latestStep && !latestStep.progress ? latestStep.text.replace(/\s+/gu, " ").trim() : null;
    const activityLabel =
      sending && !activity
        ? t("common.sending")
        : activity?.phase === "waiting"
          ? // The reason of the wait names it first. A channel has no active turn of its own.
            activity.reason === "question" ||
            messages.some(
              (message) =>
                message.kind === "question" &&
                !message.prompt.resolution &&
                message.turnId === (activity.turnId ?? activeTurnId),
            )
            ? t("mobile.chat.activity.waitingForAnswer")
            : activity.reason === "approval" ||
                approvals.some((approval) => approval.agentId === (activity.agentId ?? target.id))
              ? t("mobile.chat.activity.waitingForApproval")
              : activity.reason === "takeover" ||
                  browserRequests.some((request) => request.agentId === (activity.agentId ?? target.id))
                ? t("mobile.chat.activity.waitingForBrowser")
                : t("mobile.chat.activity.waitingOnDesktop")
          : thinkingDetail
            ? thinkingDetail
            : activity?.phase === "responding"
              ? t("mobile.chat.activity.responding")
              : activity?.detail
                ? sourceText(activity.detail)
                : replying
                  ? t("mobile.chat.activity.responding")
                  : t("mobile.chat.activity.thinking");
    const activityAgent = activity?.agentId
      ? agentsById.get(activity.agentId)
      : target.kind === "agent"
        ? target
        : undefined;
    const turnId = activity?.turnId ?? activeTurnId;
    // As on desktop, the conversation's own turn keeps the row: turn events can arrive late.
    if (!(activity || sending || awaitingTurn || activeTurnId || messages.some(isStreamingReply))) return null;
    return {
      // The agent, not the signal that reported it: a turn moves from the local send flag to the
      // host's activity to the reply without remounting the avatar.
      key: activity?.agentId ?? activityAgent?.id ?? target.id,
      label: activityLabel,
      accessibilityLabel: `${activityAgent?.name ?? target.name}: ${activityLabel}`,
      agent: activityAgent,
      mood: animateMessages ? agentActivityMood(activity) : "idle",
      animateAvatar: animateMessages,
      onPress: onOpenTurn && turnId ? () => onOpenTurn(turnId) : undefined,
      shimmer:
        animateMessages &&
        motion.historyVisible &&
        motion.responseVisible &&
        !reducedMotion &&
        activity?.phase !== "waiting",
    };
  };
  const openTaggedTab = useTaggedTabOpener(target.serverId);
  const activityRows = useActivityPresence(
    (activities?.length ? activities : [activity]).flatMap((entry) => activitySpec(entry) ?? []),
  );

  // The list is one element while its own inputs stay. A streamed chunk changes the content of a
  // row, the activity row and the footer, which read the contexts below, so the list and its scroll
  // view do not render again for it.
  const startReached = useRef(() => {});
  startReached.current = () => {
    if (motion.historyVisible && canLoadOlder && !olderError) onLoadOlder();
  };
  const onStartReached = useCallback(() => startReached.current(), []);
  // No button loads older pages. The list reports the top again only when its data changes, so a top
  // that it reported while the history was hidden or the phone was offline loads the next page here.
  const historyVisible = motion.historyVisible;
  const startListRef = motion.listRef;
  useEffect(() => {
    if (historyVisible && online && startListRef.current?.getState().isNearStart) startReached.current();
  }, [historyVisible, online, startListRef]);
  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left + LIST_PADDING,
      paddingRight: insets.right + LIST_PADDING,
      paddingTop: header,
    }),
    [insets.left, insets.right, header],
  );
  const dataKey = `${conversationKey}:${motion.latestGeneration}`;
  const drawDistance = Math.round(screen.height * DRAW_SCREENS);
  const {
    listRef,
    startsAtEnd: listStartsAtEnd,
    followsEnd,
    composerHeight,
    keyboardLiftBehavior,
    onContentSizeChange,
    onViewportLayout,
    onScrollBeginDrag,
    onScrollEndDrag,
  } = motion;
  // A footer part that grows, such as the open sessions tray, scrolls the list to its end once laid
  // out, so it does not sit under the composer.
  const revealListEnd = useCallback(() => {
    requestAnimationFrame(() => void listRef.current?.scrollToEnd({ animated: !reducedMotion }));
  }, [listRef, reducedMotion]);
  const list = useMemo(
    () => (
      <KeyboardAwareLegendList
        ref={listRef}
        data={listRows}
        // A new data set when the latest messages replace a window around a searched message.
        dataKey={dataKey}
        keyExtractor={rowKey}
        getItemType={routineRowType}
        renderItem={renderRow}
        // Rows hold their own state: reveal progress, selection, media and animated sizes. A row
        // reused for another message would show the state of the message before it.
        recycleItems={false}
        estimatedItemSize={ESTIMATED_ROW_SIZE}
        estimatedListSize={estimatedListSize}
        drawDistance={drawDistance}
        experimental_adaptiveRender={ADAPTIVE_RENDER}
        // A reply can be many times taller than the estimate. Until the list has its size, the row
        // is laid out but not drawn, so the reader never sees it cut by the next row.
        experimental_hideItemsUntilMeasured
        initialScrollAtEnd={listStartsAtEnd}
        anchoredEndSpace={anchoredEndSpace}
        maintainVisibleContentPosition={KEEP_VISIBLE_POSITION}
        maintainScrollAtEnd={followsEnd ? FOLLOW_END : false}
        sharedValues={sharedValues}
        contentInsetEndAdjustment={composerHeight}
        keyboardOffset={keyboardOffset}
        keyboardLiftBehavior={keyboardLiftBehavior}
        applyWorkaroundForContentInsetHitTestBug
        automaticallyAdjustKeyboardInsets={false}
        onReady={onReady}
        onStartReached={onStartReached}
        onStartReachedThreshold={0.5}
        style={LIST_STYLE}
        contentContainerStyle={contentContainerStyle}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        // Keep taps on the centered header pill directly under the iOS status bar from scrolling the chat to the top.
        scrollsToTop={false}
        onContentSizeChange={onContentSizeChange}
        onLayout={onViewportLayout}
        onScrollBeginDrag={onScrollBeginDrag}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollEnd={onScrollEndDrag}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={LIST_HEADER}
        ListFooterComponent={LIST_FOOTER}
      />
    ),
    [
      listRef,
      listRows,
      dataKey,
      routineRowType,
      estimatedListSize,
      drawDistance,
      listStartsAtEnd,
      anchoredEndSpace,
      followsEnd,
      sharedValues,
      composerHeight,
      keyboardOffset,
      keyboardLiftBehavior,
      onReady,
      onStartReached,
      contentContainerStyle,
      onContentSizeChange,
      onViewportLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
    ],
  );
  const listHeader = (
    <>
      {hasOlder ? (
        // Scrolling to the top loads older pages by itself (onStartReached). The slot keeps one height
        // in every state, so the messages below it do not move when the state changes.
        <View className="h-13 items-center justify-center">
          {olderLoading ? (
            <View
              accessible
              accessibilityLabel={t("mobile.chat.history.loadingOlder")}
              accessibilityState={{ busy: true }}
            >
              <Spinner size="sm" color={themeMuted} />
            </View>
          ) : olderError ? (
            <Button size="sm" variant="tertiary" isDisabled={!canLoadOlder} onPress={onLoadOlder}>
              <Button.Label>{t("mobile.chat.history.retryOlder")}</Button.Label>
            </Button>
          ) : null}
        </View>
      ) : null}
      {historyState === "connecting" || historyState === "loading" ? (
        <View
          className="flex-1"
          accessible
          accessibilityLabel={
            historyState === "connecting" ? t("mobile.chat.history.connecting") : t("mobile.chat.history.loading")
          }
          accessibilityState={{ busy: true }}
        />
      ) : historyState === "error" ? (
        <View className="flex-1 items-center justify-center gap-2">
          <Typography.Paragraph align="center" className="text-text-secondary">
            {historyError ?? t("mobile.chat.history.loadFailed")}
          </Typography.Paragraph>
          <Button variant="tertiary" onPress={onRetryHistory}>
            <Button.Label>{t("common.tryAgain")}</Button.Label>
          </Button>
        </View>
      ) : null}
    </>
  );
  const listFooter = (
    <>
      <Animated.View style={motion.responseStyle}>
        {activityRows.map((spec) => (
          <ChatActivityRow
            key={spec.key}
            spec={spec}
            foreground={foreground ?? themeForeground}
            muted={muted ?? themeMuted}
          />
        ))}
      </Animated.View>
      {typeof activityAccessory === "function" ? activityAccessory(inlineRoutine) : activityAccessory}
      {onRespondApproval && approvals.length ? (
        <View className="gap-3 pb-3">
          {approvals.map((approval) => (
            <ChatApprovalCard
              key={String(approval.requestId)}
              approval={approval}
              agentName={agentsById.get(approval.agentId)?.name ?? target.name}
              showAgentName={target.kind === "channel"}
              serverName={serverName}
              canAnswer={canSend}
              respond={(decision) => onRespondApproval(approval, decision)}
              readsWhole={readsWholeApprovals && onLoadWholeApproval !== undefined}
              loadWhole={() => onLoadWholeApproval?.(approval) ?? Promise.resolve()}
            />
          ))}
        </View>
      ) : null}
      {showStarter ? (
        <View className="gap-1 px-1 py-4">
          <Typography.Heading type="h4">{t("mobile.chat.starter.title")}</Typography.Heading>
          <Typography.Paragraph className="text-text-secondary">{t("mobile.chat.starter.body")}</Typography.Paragraph>
        </View>
      ) : null}
    </>
  );

  const pullStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -(pullShift?.get() ?? 0) }] }));
  const body = (
    <Animated.View
      onTouchStart={selectingMessageId ? onTouchStart : undefined}
      onTouchEnd={selectingMessageId ? onTouchEnd : undefined}
      style={[{ flex: 1 }, historyState === "ready" ? motion.historyStyle : undefined, pullStyle]}
      accessibilityElementsHidden={accessibilityHidden || (historyState === "ready" && !motion.historyVisible)}
      importantForAccessibility={
        !accessibilityHidden && (historyState !== "ready" || motion.historyVisible) ? "auto" : "no-hide-descendants"
      }
    >
      <ChatSolidSurfaceProvider surface={solidBubbleSurface}>
        <ChatImageViewerProvider serverId={target.serverId} images={images}>
          {/* The history hides only once it is ready: a loading list shows what it has. */}
          <ChatTagActionsContext value={openTaggedTab}>
            <HistoryShownContext value={historyState !== "ready" || motion.historyVisible}>
              <RoutineGroupsContext value={routineGroupsState}>
                <KeptOpenContext value={replySession.keptOpen}>
                  <RowContext value={rowContext}>
                    <ChatSwipeGestureContext value={swipeGesture ?? null}>
                      <ChatTimeRevealContext value={timeReveal}>
                        <ChatTimesMountedContext value={timesMounted}>
                          <ListHeaderContext value={listHeader}>
                            <ListFooterContext value={listFooter}>
                              <ChatListEndContext value={revealListEnd}>{list}</ChatListEndContext>
                            </ListFooterContext>
                          </ListHeaderContext>
                        </ChatTimesMountedContext>
                      </ChatTimeRevealContext>
                    </ChatSwipeGestureContext>
                  </RowContext>
                </KeptOpenContext>
              </RoutineGroupsContext>
            </HistoryShownContext>
          </ChatTagActionsContext>
        </ChatImageViewerProvider>
      </ChatSolidSurfaceProvider>
      {messageFiles.sheet}
    </Animated.View>
  );
  // The pull is a hook gesture and the swipe an older one: each has its own detector. The detector of
  // a hook gesture takes no space of its own.
  const pulled = pullGesture ? <GestureDetector gesture={pullGesture}>{body}</GestureDetector> : body;
  return swipeGesture ? (
    <GestureDetector gesture={swipeGesture}>
      <View style={{ flex: 1 }}>{pulled}</View>
    </GestureDetector>
  ) : (
    pulled
  );
}, sameListProps);
