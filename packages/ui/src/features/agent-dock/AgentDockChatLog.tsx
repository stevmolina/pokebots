/**
 * The messages of a chat above the other apps, in the agent dock and in Quick Chat: the recent text,
 * the messages that the user just sent, and at the end the request that the agent waits for. The user
 * answers it there: an approval, a question, a browser takeover or a usage limit.
 */

import type {
  AgentApproval,
  AgentDockBackupModel,
  AgentDockPrompt,
  AgentDockTakeover,
  AgentDockUsageLimit,
  BrowserTab,
  LocalBrowserSecretResponse,
} from "@pokebots/contracts/ipc";
import { withoutScreenQuotes } from "@pokebots/contracts/screen-context";
import { Bubble, BubbleContent, Button } from "@pokebots/ui";
import { createMemo, For, onCleanup, Show } from "solid-js";
import { createScrollFades } from "../../components/createScrollFades";
import { QuestionPromptBubble } from "../../components/QuestionPromptBubble";
import { TypingDots } from "../../components/TypingDots";
import type { AgentMessage, ComposerAgent } from "../../data";
import { useText } from "../../text";
import { UsageLimitAskCard } from "../conversation/BackupModels";
import { ApprovalCard, BrowserTakeoverCard } from "../conversation/ConversationPrompts";
import { MarkdownMessageText } from "../conversation/MarkdownMessageText";
import { SidebarWaitIcon } from "../sidebar/SidebarAgentIndicator";
import { SIDEBAR_WAIT_ACTION, SIDEBAR_WAIT_TITLE } from "../sidebar/sidebar-filtering";
import type { SidebarWaitReason } from "../sidebar/sidebar-types";

/** The panel shows the newest messages only; the main window has the full history. */
const VISIBLE_MESSAGES = 60;
/** Closer than this to the end, a new message scrolls the log down. */
const STICK_TO_END_PX = 80;
/** The space between the scroll thumb and the top and bottom of the log. */
const THUMB_INSET_PX = 6;
/** The shortest scroll thumb, so that a long log keeps a thumb that the eye finds. */
const THUMB_MIN_PX = 24;
/** How long the scroll thumb stays after the last scroll when the pointer is not on the log. */
const THUMB_HIDE_MS = 900;
/** How long after the reader's wheel, touch or pointer input a scroll counts as theirs. */
const SCROLL_INPUT_MS = 1000;

export interface AgentDockChatModel {
  /** The loaded messages of the agent or channel, oldest first. The panel shows the text ones. */
  messages: readonly AgentMessage[];
  /** True while the agent works on a turn. */
  working: boolean;
  /** Set while the agent waits for the user. Without a card for the request, the wait bar opens the main window. */
  wait: SidebarWaitReason | null;
  /*
   * The requests that the agent waits for, which the user answers in the chat. `attempt` changes when
   * an answer fails, so the card shows its controls again.
   */
  approval?: { approval: AgentApproval; attempt: number } | null | undefined;
  prompt?: AgentDockPrompt | null | undefined;
  takeover?: AgentDockTakeover | null | undefined;
  usageLimit?: AgentDockUsageLimit | null | undefined;
}

/** How the chat answers the requests that it shows. Each answer is true or resolves when it went. */
export interface AgentDockChatAnswers {
  approval: (approval: AgentApproval, decision: "accept" | "decline") => Promise<boolean>;
  /** An empty record cancels the question. */
  prompt: (prompt: AgentDockPrompt, answers: Record<string, string[]>) => Promise<boolean>;
  takeover: (takeover: AgentDockTakeover, decision: "complete" | "cancel") => Promise<boolean>;
  /** Sends a password or a code that the agent asked for. */
  secret: (takeover: AgentDockTakeover, input: LocalBrowserSecretResponse) => Promise<void>;
  /** Moves the held message to another model. A failure rejects, and the card shows it. */
  usageLimitSend: (limit: AgentDockUsageLimit, option: AgentDockBackupModel, remember: boolean) => Promise<void>;
  usageLimitWait: (limit: AgentDockUsageLimit) => void;
}

/** A message the user sent from the panel, until the host's copy is in `messages`. */
export interface AgentDockPendingMessage {
  key: number;
  text: string;
  messageId: string | null;
  /** The last message of the chat when the user sent it: the host's copy comes after it. */
  after: string | null;
  /** The screen tags of the picked parts, for their chips. The copy of the host has more text in them. */
  screen?: string | undefined;
  /** Why the message did not go out. The user can send it again or change it. */
  failed?: string | undefined;
}

/** The messages that the panel shows: the text of the people and of the agents. */
export function isDockMessage(message: AgentMessage): boolean {
  if (message.author !== "you" && message.author !== "agent") return false;
  if (message.kind !== undefined && message.kind !== "text" && message.kind !== "error") return false;
  return message.body.trim().length > 0;
}

/** A message of the reader. In a channel, a message of another person carries its author. */
function isOwn(message: AgentMessage): boolean {
  return message.author === "you" && !message.senderMember;
}

/**
 * True when the host's copy of a pending message has arrived. An earlier message with the same text is
 * not the copy. When the mark is no longer in the list, all the messages are later.
 */
export function pendingMessageDelivered(pending: AgentDockPendingMessage, messages: readonly AgentMessage[]): boolean {
  if (pending.messageId !== null && messages.some((message) => message.id === pending.messageId)) return true;
  const start = pending.after === null ? 0 : messages.findIndex((message) => message.id === pending.after) + 1;
  const words = (body: string) => (pending.screen ? withoutScreenQuotes(body) : body.trim());
  return messages.slice(start).some((message) => isOwn(message) && words(message.body) === pending.text);
}

export function AgentDockChatLog(props: {
  /** The name of the agent or the channel. */
  name: string;
  /** The agent of the chat. Missing in a channel, where each message from someone else has its author. */
  agent: ComposerAgent | undefined;
  chat: AgentDockChatModel;
  pending: readonly AgentDockPendingMessage[];
  /** The agents that mentions in the messages name. */
  agents: ComposerAgent[];
  onSelectAgent?: ((agentId: string) => void) | undefined;
  onOpenLink?: ((url: string) => void) | undefined;
  onOpenInMain: () => void;
  onRetryPending?: ((key: number) => void) | undefined;
  /** Takes a failed message back to the input. */
  onEditPending?: ((key: number) => void) | undefined;
  /** Answers the requests. Without it, the chat shows the wait bar, which opens the main window. */
  answers?: AgentDockChatAnswers | undefined;
}) {
  const { t } = useText();
  let log: HTMLDivElement | undefined;
  /* An edge with more messages behind it fades out. */
  const fades = createScrollFades();
  onCleanup(() => fades.stop());
  const messages = createMemo(() => props.chat.messages.filter(isDockMessage).slice(-VISIBLE_MESSAGES));
  const pending = createMemo(() =>
    props.pending.filter((message) => !pendingMessageDelivered(message, props.chat.messages)),
  );
  /** The author shown over a message in a channel. The reader's own messages have no name. */
  const author = (message: AgentMessage): string | undefined => {
    if (props.agent || isOwn(message)) return undefined;
    if (message.senderMember) return message.senderMember.name;
    return props.agents.find((agent) => agent.id === message.senderAgentId)?.name;
  };
  /**
   * The chat color of an agent's bubble in the dock: a message from another agent takes the color of
   * that agent. An error keeps the plain bubble.
   */
  const agentTint = (message: AgentMessage) => {
    if (message.author !== "agent" || message.kind === "error") return undefined;
    const seated = props.agent;
    const senderId = message.exchange?.senderAgentId ?? message.senderAgentId;
    const agent =
      senderId === undefined || senderId === seated?.id
        ? seated
        : props.agents.find((candidate) => candidate.id === senderId);
    return agent?.chatColor;
  };
  /* The requests that the chat answers. A card replaces the wait bar. */
  const approval = () => (props.answers ? (props.chat.approval ?? undefined) : undefined);
  const approvalKey = () => {
    const current = approval();
    return current ? `${current.approval.agentId}:${current.approval.requestId}:${current.attempt}` : undefined;
  };
  const prompt = () => (props.answers ? (props.chat.prompt ?? undefined) : undefined);
  const promptKey = () => {
    const current = prompt();
    return current ? `${current.agentId}:${current.requestId}:${current.attempt}` : undefined;
  };
  const takeover = () => (props.answers ? (props.chat.takeover ?? undefined) : undefined);
  const takeoverKey = () => {
    const current = takeover();
    return current ? `${current.request.agentId}:${current.request.requestId}:${current.attempt}` : undefined;
  };
  const usageLimit = () => (props.answers ? (props.chat.usageLimit ?? undefined) : undefined);
  const usageLimitKey = () => {
    const current = usageLimit();
    return current ? `${current.agentId}:${current.resetsAt ?? ""}:${current.attempt}` : undefined;
  };
  const answering = () => Boolean(approval() || prompt() || takeover() || usageLimit());
  const waitReason = () => (answering() ? null : props.chat.wait);
  const respond = (current: AgentApproval, decision: "accept" | "decline") =>
    props.answers ? props.answers.approval(current, decision) : Promise.resolve(false);
  const answerPrompt = (current: AgentDockPrompt, answers: Record<string, string[]>) =>
    props.answers ? props.answers.prompt(current, answers) : Promise.resolve(false);
  const respondTakeover = (current: AgentDockTakeover, decision: "complete" | "cancel") =>
    props.answers ? props.answers.takeover(current, decision) : Promise.resolve(false);
  /** The page of a takeover, as the card shows it: the title and the origin, not the full address. */
  const takeoverTab = (current: AgentDockTakeover): BrowserTab | undefined => {
    const page = current.page;
    if (!page) return undefined;
    return {
      id: current.request.tabId,
      title: page.title,
      url: page.origin,
      loading: false,
      ownerThreadId: null,
      ownerAgentId: null,
    };
  };
  /** The vault choice of a password card, when the host can save it. */
  const takeoverSecret = (current: AgentDockTakeover) => ({
    vault: current.vault ?? undefined,
    onRespond: (input: LocalBrowserSecretResponse) =>
      props.answers ? props.answers.secret(current, input) : Promise.resolve(),
  });
  const sendOnBackup = (current: AgentDockUsageLimit, option: AgentDockBackupModel, remember: boolean) =>
    props.answers ? props.answers.usageLimitSend(current, option, remember) : Promise.resolve();
  const usageLimitModel = (current: AgentDockUsageLimit) => current.model ?? undefined;
  const usageLimitAgent = (current: AgentDockUsageLimit) => current.agentName ?? undefined;
  /* The log holds its end while the reader is there: when the chat opens, when a message comes, while
     an answer streams in and when the typing dots show. A scroll up lets go; a scroll back down to the
     end holds again. Growth of the content, not a change of the data, moves the log, because Markdown
     and chips reach their full height after the data changes. */
  let thumb: HTMLDivElement | undefined;
  let holdEnd = true;
  let lastTop = 0;
  /**
   * When the reader last used the wheel, a touch or the pointer on the log. Only a scroll soon after
   * shows the thumb: content that loads late also moves the position, and that is not the reader.
   */
  let inputAt = Number.NEGATIVE_INFINITY;
  let pointerIn = false;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  function keepAtEnd(): void {
    if (!log || !holdEnd) return;
    const end = log.scrollHeight - log.clientHeight;
    if (Math.abs(log.scrollTop - end) < 1) return;
    log.scrollTop = end;
  }

  function placeThumb(): void {
    if (!log || !thumb) return;
    const range = log.scrollHeight - log.clientHeight;
    thumb.toggleAttribute("data-scrollable", range > 1);
    if (range <= 1) return;
    const track = log.clientHeight - 2 * THUMB_INSET_PX;
    const size = Math.max(THUMB_MIN_PX, (track * log.clientHeight) / log.scrollHeight);
    thumb.style.height = `${size}px`;
    thumb.style.transform = `translateY(${THUMB_INSET_PX + ((track - size) * log.scrollTop) / range}px)`;
  }

  function showThumb(): void {
    if (!thumb) return;
    clearTimeout(hideTimer);
    thumb.setAttribute("data-shown", "");
    if (!pointerIn) hideTimer = setTimeout(hideThumb, THUMB_HIDE_MS);
  }

  function hideThumb(): void {
    thumb?.removeAttribute("data-shown");
  }

  function markInput(): void {
    inputAt = performance.now();
  }

  function onLogScroll(): void {
    if (!log) return;
    const top = log.scrollTop;
    const atEnd = log.scrollHeight - top - log.clientHeight < STICK_TO_END_PX;
    if (atEnd) holdEnd = true;
    else if (top < lastTop) holdEnd = false;
    lastTop = top;
    fades.measure();
    placeThumb();
    if (performance.now() - inputAt < SCROLL_INPUT_MS) showThumb();
  }

  const sizes = new ResizeObserver(() => {
    keepAtEnd();
    fades.measure();
    placeThumb();
  });
  onCleanup(() => {
    sizes.disconnect();
    clearTimeout(hideTimer);
  });

  return (
    <>
      <div
        class="agent-dock-log"
        onPointerEnter={() => {
          pointerIn = true;
          showThumb();
        }}
        onPointerLeave={() => {
          pointerIn = false;
          showThumb();
        }}
      >
        <div
          ref={(element) => {
            log = element;
            fades.bind(element);
            sizes.observe(element);
          }}
          class={["agent-dock-messages", fades.classes()]}
          role="log"
          aria-live="polite"
          onScroll={onLogScroll}
          onWheel={markInput}
          onPointerDown={markInput}
          onTouchStart={markInput}
        >
          <div class="agent-dock-messages-content" ref={(element) => sizes.observe(element)}>
            <Show
              when={messages().length > 0 || pending().length > 0}
              fallback={<p class="agent-dock-empty">{t("agent.dock.empty", { name: props.name })}</p>}
            >
              <For each={messages()}>
                {(message) => {
                  const tint = createMemo(() => agentTint(message));
                  return (
                    <Bubble
                      align={isOwn(message) ? "end" : "start"}
                      variant={isOwn(message) ? "secondary" : "muted"}
                      class={["agent-dock-bubble", { "message-bubble-colored": tint() !== undefined }]}
                      style={tint() === undefined ? undefined : `--message-chat-color: ${tint()}`}
                      data-error={message.kind === "error" ? "" : undefined}
                    >
                      <BubbleContent>
                        <Show when={author(message)}>
                          {(shown) => <span class="agent-dock-author">{shown()}</span>}
                        </Show>
                        {/* Markdown with mention chips, as in the main chat. */}
                        <div class="agent-dock-markdown message-markdown">
                          <MarkdownMessageText
                            body={message.body}
                            agents={props.agents}
                            attachments={message.attachments}
                            onSelectAgent={(agentId) => props.onSelectAgent?.(agentId)}
                            onOpenAttachment={() => props.onOpenInMain()}
                            onOpenLink={(url) => props.onOpenLink?.(url)}
                          />
                        </div>
                      </BubbleContent>
                    </Bubble>
                  );
                }}
              </For>
              <For each={pending()}>
                {(message) => (
                  <>
                    <Bubble
                      align="end"
                      variant="secondary"
                      class="agent-dock-bubble"
                      data-pending={message.failed === undefined ? "" : undefined}
                    >
                      <BubbleContent>
                        <Show when={message.screen} fallback={<p class="agent-dock-text">{message.text}</p>}>
                          {(screen) => (
                            <div class="agent-dock-markdown message-markdown">
                              <MarkdownMessageText
                                body={`${screen()}${message.text}`}
                                agents={props.agents}
                                onSelectAgent={(agentId) => props.onSelectAgent?.(agentId)}
                                onOpenLink={(url) => props.onOpenLink?.(url)}
                              />
                            </div>
                          )}
                        </Show>
                      </BubbleContent>
                    </Bubble>
                    <Show when={message.failed}>
                      {(error) => (
                        <div class="agent-dock-failed" role="alert">
                          <p>{error()}</p>
                          <Button variant="ghost" size="sm" onClick={() => props.onEditPending?.(message.key)}>
                            {t("common.edit")}
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => props.onRetryPending?.(message.key)}>
                            {t("common.retry")}
                          </Button>
                        </div>
                      )}
                    </Show>
                  </>
                )}
              </For>
            </Show>
            <Show when={usageLimitKey()} keyed>
              {(_key) => (
                <Show when={usageLimit()}>
                  {(current) => (
                    <div class="agent-dock-card">
                      <UsageLimitAskCard
                        provider={current().provider}
                        model={usageLimitModel(current())}
                        agentName={usageLimitAgent(current())}
                        resetsAt={current().resetsAt}
                        options={current().options}
                        rememberable={current().rememberable}
                        onSend={(option, remember) => sendOnBackup(current(), option, remember)}
                        onWait={() => props.answers?.usageLimitWait(current())}
                      />
                    </div>
                  )}
                </Show>
              )}
            </Show>
            {/* The dock has no image of the page, so the card shows the page title without a preview. */}
            <Show when={takeoverKey()} keyed>
              {(_key) => (
                <Show when={takeover()}>
                  {(current) => (
                    <div class="agent-dock-card">
                      <BrowserTakeoverCard
                        request={current().request}
                        agentName={current().agentName}
                        tab={takeoverTab(current())}
                        preview={null}
                        previewStatus="idle"
                        onOpen={() => props.onOpenInMain()}
                        onComplete={() => respondTakeover(current(), "complete")}
                        onCancel={() => respondTakeover(current(), "cancel")}
                        browserSecret={takeoverSecret(current())}
                      />
                    </div>
                  )}
                </Show>
              )}
            </Show>
            <Show when={promptKey()} keyed>
              {(_key) => (
                <Show when={prompt()}>
                  {(current) => (
                    <div class="agent-dock-card">
                      <QuestionPromptBubble
                        questions={current().questions}
                        onSubmit={(answers) => answerPrompt(current(), answers)}
                        onOpenLink={(url) => props.onOpenLink?.(url)}
                      />
                    </div>
                  )}
                </Show>
              )}
            </Show>
            {/* Always allow changes the permissions of the agent, so it stays in the main window. */}
            <Show when={approvalKey()} keyed>
              {(_key) => (
                <Show when={approval()}>
                  {(current) => (
                    <div class="agent-dock-card">
                      <ApprovalCard
                        approval={current().approval}
                        onApprove={() => respond(current().approval, "accept")}
                        onReject={() => respond(current().approval, "decline")}
                      />
                    </div>
                  )}
                </Show>
              )}
            </Show>
            <Show when={props.chat.working && !props.chat.wait}>
              <Bubble align="start" variant="muted" class="agent-dock-bubble">
                <BubbleContent>
                  <span class="agent-dock-typing" role="status">
                    <TypingDots class="agent-dock-typing-dots" />
                    <span class="agent-dock-sr">
                      {props.agent ? t("agent.dock.writing", { name: props.name }) : t("agent.dock.working")}
                    </span>
                  </span>
                </BubbleContent>
              </Bubble>
            </Show>
          </div>
        </div>
        {/* Where the reader is in the log. It shows while the reader scrolls or points at the log. */}
        <div class="agent-dock-scroll-thumb" aria-hidden="true" ref={(element) => (thumb = element)} />
      </div>

      <Show when={waitReason()}>
        {(reason) => (
          <div class="agent-dock-wait" role="status">
            <span class="agent-dock-wait-icon">
              <SidebarWaitIcon reason={reason()} />
            </span>
            <span class="agent-dock-wait-title">{t(SIDEBAR_WAIT_TITLE[reason()])}</span>
            <Button variant="secondary" size="sm" onClick={() => props.onOpenInMain()}>
              {t(SIDEBAR_WAIT_ACTION[reason()])}
            </Button>
          </div>
        )}
      </Show>
    </>
  );
}
