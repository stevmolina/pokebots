import type { AppTextKey } from "@pokebots/i18n";
import {
  BookOpen,
  BriefcaseBusiness,
  Bug,
  CalendarClock,
  ChartNoAxesColumnIncreasing,
  Clock3,
  Code,
  FileText,
  Globe2,
  Hourglass,
  Mail,
  Megaphone,
  MessageSquareText,
  Palette,
  Search,
  Sparkles,
  UsersRound,
  X,
} from "@pokebots/ui";
import { TypingDots } from "@pokebots/ui/components/TypingDots";
import { SidebarWaitIcon } from "@pokebots/ui/features/sidebar/SidebarAgentIndicator";
import type { SidebarWaitReason } from "@pokebots/ui/features/sidebar/sidebar-types";
import { type TextValue, useText } from "@pokebots/ui/text";
import { Show } from "solid-js";
import type { SessionChat } from "./session-chats";
import { pickThreadTopicIcon, type ThreadTopicIconKind } from "./thread-topic-icon";
import type { ThreadStatus } from "./thread-types";

const WAIT_TEXT = {
  question: "sidebar.state.waitingQuestion",
  approval: "sidebar.state.waitingApproval",
  takeover: "sidebar.state.waitingTakeover",
} as const satisfies Record<SidebarWaitReason, AppTextKey>;

/** What a thread does now, for a screen reader. An idle thread has no label. */
function threadStatusLabel(status: ThreadStatus, t: TextValue["t"]): string {
  switch (status.kind) {
    case "working":
      return t("sidebar.state.working");
    case "queued":
      return t("conversation.threads.state.queued");
    case "waiting":
      return t(WAIT_TEXT[status.reason]);
    case "failed":
      return t("conversation.threads.state.failed");
    case "awaiting":
      return t("chat.awaiting.title");
    default:
      return "";
  }
}

/**
 * The mark of a thread: its state, or a dot for agent messages that the user has not read. A state
 * outranks the dot, as working and waiting outrank unread on a sidebar row.
 */
type ThreadMark = ThreadStatus | { kind: "unread" } | { kind: "limited" };

function threadMark(status: ThreadStatus, unread: number | undefined): ThreadMark {
  // No turn runs in a thread that waits for other agents, so a message to read comes first there too.
  return (status.kind === "idle" || status.kind === "awaiting") && (unread ?? 0) > 0 ? { kind: "unread" } : status;
}

/** What a chat waits for. A client that does not know the reason shows a question. */
function chatWait(chat: SessionChat): ThreadStatus {
  return chat.session.status.kind === "waiting" ? chat.session.status : { kind: "waiting", reason: "question" };
}

/**
 * The mark of a chat in the Chats tab and the header switcher. Only the state of the shared rule decides
 * it. An unread chat has no mark: its title is semibold, and the label below gives the words.
 */
function chatMark(chat: SessionChat): ThreadMark {
  switch (chat.state) {
    case "needsYou":
      if (chat.phase === "limited") return { kind: "limited" };
      return chat.phase === "waiting" ? chatWait(chat) : { kind: "failed" };
    case "working":
      return { kind: "working" };
    default:
      return { kind: "idle" };
  }
}

/** The state of a chat in words, for a screen reader and the tooltip of its mark. Empty for a chat at rest. */
function chatStateLabel(chat: SessionChat, t: TextValue["t"]): string {
  switch (chat.state) {
    case "needsYou":
      if (chat.phase === "limited") return t("sidebar.state.usageLimit");
      if (chat.phase === "interrupted") return t("conversation.chats.state.interrupted");
      return chat.phase === "waiting" ? threadStatusLabel(chatWait(chat), t) : t("conversation.threads.state.failed");
    case "working":
      return t("sidebar.state.working");
    case "doneUnread":
      return t("sidebar.state.unread", { count: chat.session.unread ?? 1 });
    default:
      return "";
  }
}

/** A thread that needs the user wears the tint of its badge. */
export function threadAttention(status: ThreadStatus): "waiting" | "failed" | undefined {
  if (status.kind === "waiting" || status.kind === "failed") return status.kind;
  return undefined;
}

function waitReason(status: ThreadMark): SidebarWaitReason | undefined {
  return status.kind === "waiting" ? status.reason : undefined;
}

/** The badge of a mark, with the colors of the sidebar badges. An idle thread has no badge. */
function StatusBadge(props: { status: ThreadMark }) {
  return (
    <span class="agent-threads-tab-mark" data-kind={props.status.kind}>
      <Show when={props.status.kind === "working"}>
        <span class="agent-threads-state agent-threads-state-working">
          <TypingDots class="agent-row-thinking-dots" />
        </span>
      </Show>
      <Show when={waitReason(props.status)}>
        {(reason) => (
          <span class="agent-threads-state agent-threads-state-icon">
            <SidebarWaitIcon reason={reason()} />
          </span>
        )}
      </Show>
      <Show when={props.status.kind === "queued"}>
        <span class="agent-threads-state agent-threads-state-icon">
          <Clock3 />
        </span>
      </Show>
      <Show when={props.status.kind === "awaiting" || props.status.kind === "limited"}>
        <span class="agent-threads-state agent-threads-state-icon">
          <Hourglass />
        </span>
      </Show>
      <Show when={props.status.kind === "failed"}>
        <span class="agent-threads-state agent-threads-state-icon">
          <X />
        </span>
      </Show>
      <Show when={props.status.kind === "unread"}>
        <span class="agent-threads-state agent-threads-unread" />
      </Show>
    </span>
  );
}

/**
 * The icon of a mark. When the mark ends, it keeps its last icon and narrows to nothing, so the menu
 * row does not jump to its new width.
 */
function StatusIcon(props: { status: ThreadMark }) {
  let last: ThreadMark = { kind: "idle" };
  const shown = () => {
    if (props.status.kind !== "idle") last = props.status;
    return last;
  };
  const open = () => (props.status.kind === "idle" ? undefined : "");
  return (
    <span class="agent-threads-tab-mark-slot" data-open={open()} aria-hidden="true">
      <StatusBadge status={shown()} />
    </span>
  );
}

function ThreadTopicIcon(props: { kind: ThreadTopicIconKind }) {
  switch (props.kind) {
    case "bug":
      return <Bug aria-hidden="true" />;
    case "chart":
      return <ChartNoAxesColumnIncreasing aria-hidden="true" />;
    case "launch":
      return <Megaphone aria-hidden="true" />;
    case "users":
      return <UsersRound aria-hidden="true" />;
    case "search":
      return <Search aria-hidden="true" />;
    case "design":
      return <Palette aria-hidden="true" />;
    case "code":
      return <Code aria-hidden="true" />;
    case "mail":
      return <Mail aria-hidden="true" />;
    case "plan":
      return <CalendarClock aria-hidden="true" />;
    case "sales":
      return <BriefcaseBusiness aria-hidden="true" />;
    case "web":
      return <Globe2 aria-hidden="true" />;
    case "book":
      return <BookOpen aria-hidden="true" />;
    case "idea":
      return <Sparkles aria-hidden="true" />;
    case "document":
      return <FileText aria-hidden="true" />;
    default:
      return <MessageSquareText aria-hidden="true" />;
  }
}

/**
 * The icon slot of a thread tab, in the chat header and in the side panel: the badge of the thread's
 * state, the unread dot, or a topic-matched thread icon when idle.
 */
export function ThreadTabIcon(props: {
  status: ThreadStatus;
  unread?: number | undefined;
  title?: string | undefined;
}) {
  const mark = () => threadMark(props.status, props.unread);
  return (
    <Show when={mark().kind !== "idle"} fallback={<ThreadTopicIcon kind={pickThreadTopicIcon(props.title)} />}>
      <StatusBadge status={mark()} />
    </Show>
  );
}

/**
 * What a thread does now and its unread agent messages, for a screen reader, as the tab title says it.
 * An idle, read thread has no label.
 */
export function ThreadStatusText(props: { status: ThreadStatus; unread?: number | undefined }) {
  const { t } = useText();
  const unread = () => props.unread ?? 0;
  return (
    <>
      <Show when={threadStatusLabel(props.status, t)}>{(label) => <span class="sr-only">{label()}</span>}</Show>
      <Show when={unread() > 0}>
        <span class="sr-only">{t("sidebar.state.unread", { count: unread() })}</span>
      </Show>
    </>
  );
}

/** The state of a chat as a badge or the unread dot, with its words for a screen reader and a tooltip. */
export function ChatStateMark(props: { chat: SessionChat }) {
  const { t } = useText();
  const label = () => chatStateLabel(props.chat, t);
  return (
    <span class="agent-chat-state" title={label() || undefined}>
      <StatusIcon status={chatMark(props.chat)} />
      <Show when={label()}>{(text) => <span class="sr-only">{text()}</span>}</Show>
    </span>
  );
}
