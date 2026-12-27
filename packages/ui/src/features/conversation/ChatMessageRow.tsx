import type {
  AttachmentSummary,
  AvatarColor,
  AvatarHue,
  ConversationReaction,
  InstalledSkill,
} from "@pokebots/contracts/ipc";
import {
  Bubble,
  BubbleContent,
  BubbleReactions,
  Button,
  ContextMenu,
  MessageAvatar,
  MessageContent,
  MessageHeader,
  UserAvatar,
} from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { children, createMemo, For, Show } from "solid-js";
import { avatarHeadColor } from "../../bloub-avatar";
import type { AgentMessage, AgentProfile, ComposerAgent } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { BridgedOrigin } from "../channels/ChannelBridgeParts";
import type { AttachmentDownloads, AttachmentMediaSource } from "./AttachmentCards";
import type { MessageImageFile } from "./MarkdownMessageText";
import { conversationBubbleVariant, MessageBody } from "./MessageRendering";

/**
 * Who wrote a message, as much as a row needs to draw it.
 *
 * `you` draws neither a face nor a name: a chat does not tell the reader who they are. `member` is
 * another person in an agent chat. People stand on the right and agents on the left, so a member
 * row stands with the reader's own and adds a name. Everything else is an author with an identity,
 * whether it is an agent of this chat or a member of a channel.
 */
export interface ChatMessageAuthor {
  avatarUrl?: string | null | undefined;
  kind: "you" | "agent" | "member";
  name: string;
  /** Missing for an author the agent list no longer holds, and for the reader's own messages. */
  agent?: AgentProfile | undefined;
  /** The face to draw when the profile is gone: the author id keeps deleted agents apart. */
  avatarSeed?: string | undefined;
  /** The hue and colour of that face, when they are known without the profile. */
  avatarHue?: AvatarHue | null | undefined;
  avatarColor?: AvatarColor | null | undefined;
  /**
   * The chat color of a person. The row does not draw it: every person has the same neutral bubble,
   * and an agent's reply has no bubble. The agent dock still tints an agent's bubble.
   */
  chatColor?: AvatarColor | undefined;
  /** Who owns a bot of a shared room, shown muted after its name: a person's name, or "You". */
  owner?: string | undefined;
  /**
   * "start" puts another person on the left, with their initials beside the bubble, as a shared room
   * does. Without it, every person stands on the right.
   */
  side?: "start" | undefined;
  /** The other Pokebots server of a message that came through a linked room. Its name shows after the author's. */
  origin?: { server: string; serverKey: string } | undefined;
}

export interface ChatMessageRowProps {
  message: AgentMessage;
  author: ChatMessageAuthor;
  /**
   * Whether the face stands beside the bubble and the name above it. The agent chat never shows a
   * face - one chat has one agent, and its name is in the header - but names another person once
   * for a run of their messages. A channel shows both once for a run of messages by one author.
   * `false` keeps an empty gutter where the face stands; leave it out when the row has no face.
   */
  showAuthor?: boolean | undefined;
  /** Whether the time stands beside the author name. Without a name, the time is in the action row. */
  showTime?: boolean | undefined;
  /** Draws a long message in full, with no fold: in-chat search and a quote jump read the drawn text. */
  showFull?: boolean | undefined;
  /** Opens a folded long message, as its "Show full message" button does. The reader can fold it again. */
  open?: boolean | undefined;
  animate?: boolean;
  /** An entering agent message shows its text at once instead of fading its words in. */
  textAtOnce?: boolean | undefined;
  /** Whom a mention in the text can name. */
  agents: ComposerAgent[];
  skills?: InstalledSkill[] | undefined;
  referencedMessage?: AgentMessage | undefined;
  /** Who wrote the quoted message. A chat with several authors has to name the one it quotes. */
  referencedAuthorName?: string | undefined;
  /** Opens the quoted message in the chat. */
  onOpenReference?: (() => void) | undefined;
  referenceState?: "loading" | "unavailable" | undefined;
  reactions?: readonly ConversationReaction[] | undefined;
  reactionOverflowCount?: number | undefined;
  onRemoveReaction?: (() => void) | undefined;
  actions?: JSX.Element;
  /** Draws the right-click menu, a `MessageMenu`. Without it, right-click keeps the native menu. */
  menu?: (() => JSX.Element) | undefined;
  /** Extra content inside the bubble, under the body: a question prompt, a note about the message. */
  children?: JSX.Element;
  /**
   * The steps of the turn that wrote the message. They stand at the end of the action row and show
   * with the actions, so a channel reads name, answer.
   */
  steps?: JSX.Element;
  /** Content above the bubble that stays in sight, such as the Brain and Rooms chips of the turn. */
  before?: JSX.Element;
  /** True when the actions and steps stand beside the bubble, as a channel shows an agent's answer. They go under it when the line has no room. */
  actionsBeside?: boolean | undefined;
  /**
   * False draws no row under the bubble: a progress update has no actions, and the answer of its turn
   * carries the time, so the updates of a turn stand close together.
   */
  actionRow?: boolean | undefined;
  /** False keeps the time out of the action row, when the separators of the chat show the time. */
  actionTime?: boolean | undefined;
  class?: string | undefined;
  "data-chat-search-message"?: string | undefined;
  onSelectAgent: (agentId: string) => void;
  onOpenLink: (url: string) => void;
  onPreview: (attachment: AttachmentSummary) => void;
  onAttachmentAction: (attachment: AttachmentSummary, action: "open" | "reveal" | "download") => void;
  onOpenSharedFile?: ((path: string, asWritten?: string) => void) | undefined;
  onOpenWorkspaceFile?: ((path: string, asWritten?: string) => void) | undefined;
  /** Opens a folder path chip. Without it, the chip copies the path. */
  onOpenFolderPath?: ((path: string) => void) | undefined;
  onOpenQuote?: ((messageId: string, text: string) => void) | undefined;
  onOpenTag?: ((kind: "tab" | "thread", id: string) => void) | undefined;
  onDownload?: ((attachment: AttachmentSummary) => void) | undefined;
  /** Loads the images and media of a client that gets no `previewUrl`. */
  mediaSource?: AttachmentMediaSource | undefined;
  /** The download state of attachments from a joined server. */
  downloads?: AttachmentDownloads | undefined;
  /** Reads an image file that an agent message names, for a preview under the text. */
  loadImageFile?: ((file: MessageImageFile) => Promise<string | null>) | undefined;
  onDownloadImageFile?: ((file: MessageImageFile) => void) | undefined;
  /** The window draws the macOS window controls over the top start corner. The image viewer leaves room. */
  macWindowControls?: boolean | undefined;
}

/**
 * One message of a chat: the alignment, the face, the name, the bubble, its reactions, the action
 * row under the bubble.
 *
 * It is shared because the agent chat and the channel chat draw the same message. They differed on
 * every part around the bubble - the channel had no entrance animation, no streaming state on the
 * bubble and no toolbar - for as long as each wrote its own row, and this component is what stops
 * that from happening a third time. It reads no store: what a caller knows about a conversation
 * arrives as a prop.
 */
export function ChatMessageRow(props: ChatMessageRowProps): JSX.Element {
  const { t } = useText();
  const own = () => props.author.kind === "you";
  const member = () => props.author.kind === "member";
  const person = () => own() || member();
  // Where the row stands. A person on the left keeps a bubble, so a bubble is a person there too.
  const atStart = () => member() && props.author.side === "start";
  const align = () => (person() && !atStart() ? "end" : "start");
  // A face, or the space for one, stands before every row that is not on the right.
  const faced = () => !person() || atStart();
  // A memo, because `Bubble` reads the variant more than once.
  const variant = createMemo(() => conversationBubbleVariant(props.message));
  const seed = () => props.author.agent?.avatarSeed ?? props.author.avatarSeed;
  const hue = () => (props.author.agent ? props.author.agent.avatarHue : props.author.avatarHue) ?? null;
  const color = () => (props.author.agent ? props.author.agent.avatarColor : props.author.avatarColor) ?? null;
  // A colour literal in an inline style is refused by `check:ui`, and rightly: this is the agent's
  // own head colour, read through the same helper the action markers use, so a name matches the
  // face beside it.
  const authorStyle = () => {
    const currentSeed = seed();
    if (own() || currentSeed === undefined) return undefined;
    return `--message-author-color: ${avatarHeadColor(currentSeed, hue(), color())}`;
  };
  const rowClass = () => [
    "message-entry",
    {
      "message-entry-animated": props.animate === true,
      "message-entry-user": person() && !atStart(),
      "message-entry-agent": !person(),
      "message-entry-person-start": atStart(),
      "message-entry-with-author": props.showAuthor === true && faced(),
      "message-entry-actions-beside": beside(),
    },
    props.class,
  ];
  // The native menu copies selected text, links and images, and Shift opens Inspect Element. These cases
  // stop the event before the trigger's delegated handler, which would prevent its default, so the
  // native menu still opens. The keyboard opens the menu with a synthetic event, which always opens it.
  const onSelection = (event: MouseEvent) => {
    const selection = window.getSelection();
    return (
      selection !== null &&
      selection.rangeCount > 0 &&
      !selection.isCollapsed &&
      [...selection.getRangeAt(0).getClientRects()].some(
        (rect) =>
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom,
      )
    );
  };
  const keepNativeMenu = (row: HTMLElement) => {
    // Chromium on macOS can select the word under the pointer before `contextmenu`, so the press
    // that opens a menu records the selection the user made before it.
    let pressOnSelection: boolean | undefined;
    row.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button === 2 || event.ctrlKey) pressOnSelection = onSelection(event);
      },
      { capture: true },
    );
    row.addEventListener(
      "contextmenu",
      (event) => {
        const selected = pressOnSelection ?? onSelection(event);
        pressOnSelection = undefined;
        if (!event.isTrusted) return;
        const target = event.target instanceof Element ? event.target : null;
        const link = Boolean(target?.closest("a[href]"));
        // The native menu copies only a loaded image, and icons and avatars keep the message menu.
        const image =
          target instanceof HTMLImageElement &&
          target.complete &&
          target.naturalWidth > 0 &&
          target.closest(".message-author-avatar, [aria-hidden='true']") === null;
        if (event.shiftKey || link || image || selected) event.stopPropagation();
      },
      { capture: true },
    );
  };
  // Read once: a person's row shows its bubble only when the bubble holds something, such as a voice player.
  const extra = children(() => props.children);
  const steps = children(() => props.steps);
  const messageBody = (frame?: (content: JSX.Element, imagesOnly: () => boolean) => JSX.Element) => (
    <MessageBody
      frame={frame}
      showFull={props.showFull}
      open={props.open}
      animate={props.animate === true && props.textAtOnce !== true}
      message={props.message}
      referencedMessage={props.referencedMessage}
      referencedAuthorName={props.referencedAuthorName}
      onOpenReference={props.onOpenReference}
      referenceState={props.referenceState}
      agents={props.agents}
      skills={props.skills}
      onSelectAgent={props.onSelectAgent}
      onOpenLink={props.onOpenLink}
      onPreview={props.onPreview}
      onAttachmentAction={props.onAttachmentAction}
      onOpenSharedFile={props.onOpenSharedFile}
      onOpenWorkspaceFile={props.onOpenWorkspaceFile}
      onOpenFolderPath={props.onOpenFolderPath}
      onOpenQuote={props.onOpenQuote}
      onOpenTag={props.onOpenTag}
      onDownload={props.onDownload}
      mediaSource={props.mediaSource}
      downloads={props.downloads}
      loadImageFile={props.loadImageFile}
      onDownloadImageFile={props.onDownloadImageFile}
      macWindowControls={props.macWindowControls}
    />
  );
  const bubble = (content: JSX.Element): JSX.Element => (
    <Bubble
      align={align()}
      variant={variant()}
      data-author={person() ? "user" : "assistant"}
      data-streaming={props.message.streaming === true ? "" : undefined}
    >
      <BubbleContent>
        {content}
        {extra()}
      </BubbleContent>
      <Show when={(props.reactions?.length ?? 0) > 0}>
        <BubbleReactions
          class="message-reaction-anchor"
          align={align() === "end" ? "start" : "end"}
          overflowCount={props.reactionOverflowCount}
          role="group"
          aria-label={t("chat.row.reactions", {
            emoji: (props.reactions ?? []).map((reaction) => reaction.emoji).join(", "),
          })}
        >
          <For each={props.reactions ?? []}>
            {(reaction) => (
              <Show
                when={reaction.actor.kind === "user"}
                fallback={
                  <span
                    class="message-reaction-pill message-reaction-pill-readonly"
                    role="img"
                    aria-label={t("chat.row.agentReaction", {
                      name:
                        props.agents.find(
                          (agent) => reaction.actor.kind === "agent" && agent.id === reaction.actor.agentId,
                        )?.name ?? t("chat.message.agentFallback"),
                      emoji: reaction.emoji,
                    })}
                  >
                    <span aria-hidden="true">{reaction.emoji}</span>
                  </span>
                }
              >
                <Button
                  variant="ghost"
                  type="button"
                  class="message-reaction-pill"
                  aria-label={t("chat.row.removeReaction", { emoji: reaction.emoji })}
                  onClick={() => props.onRemoveReaction?.()}
                >
                  <span aria-hidden="true">{reaction.emoji}</span>
                </Button>
              </Show>
            )}
          </For>
        </BubbleReactions>
      </Show>
    </Bubble>
  );
  // The actions, the time and the steps stand under the bubble. A named author shows the time beside
  // the name. A row beside the bubble goes under it only when the line has no room. The reader's own
  // row can stand beside the bubble too, before it; another person's row stays under it.
  // A person on the left has the actions beside the bubble, so a run of messages stays as close as mine.
  const beside = () => props.actionsBeside === true && (!member() || atStart());
  const actionRow = (): JSX.Element => (
    <div class="message-action-row">
      {props.actions}
      <Show when={props.actionTime !== false && (!props.showAuthor || own())}>
        <time class="message-time" datetime={props.message.createdAt}>
          {props.message.time}
        </time>
      </Show>
      <Show when={steps.toArray().length > 0}>
        <div class="message-steps">{steps()}</div>
      </Show>
    </div>
  );
  const body = (): JSX.Element => (
    <>
      <Show when={props.showAuthor && atStart()}>
        <MessageAvatar class="message-author-avatar">
          <UserAvatar
            class="shared-avatar"
            user={{ name: props.author.name, email: "", avatarUrl: props.author.avatarUrl ?? null }}
            decorative
          />
        </MessageAvatar>
      </Show>
      <Show when={props.showAuthor && !person()}>
        <MessageAvatar class="message-author-avatar">
          <Show
            when={props.author.agent}
            fallback={<AgentAvatar url={props.author.avatarUrl} seed={seed()} hue={hue()} color={color()} />}
          >
            {(agent) => (
              <Button
                variant="ghost"
                class="message-author-avatar-button"
                aria-label={t("chat.row.openChat", { name: props.author.name })}
                onClick={() => props.onSelectAgent(agent().id)}
              >
                <AgentAvatar agent={agent()} seed={seed()} />
              </Button>
            )}
          </Show>
        </MessageAvatar>
      </Show>
      <Show when={props.showAuthor === false && faced()}>
        <div class="message-author-gutter" aria-hidden="true" />
      </Show>
      <MessageContent>
        <Show when={props.showAuthor && !own()}>
          <MessageHeader class="message-author-name">
            <Show when={props.author.agent} fallback={<span dir="auto">{props.author.name}</span>}>
              {(agent) => (
                <Button
                  variant="ghost"
                  class="message-author-name-button"
                  aria-label={t("chat.row.openChat", { name: props.author.name })}
                  onClick={() => props.onSelectAgent(agent().id)}
                >
                  {props.author.name}
                </Button>
              )}
            </Show>
            <Show when={props.author.owner}>
              {(owner) => (
                <span class="message-author-owner" dir="auto">
                  {owner()}
                </span>
              )}
            </Show>
            <Show when={props.author.origin}>
              {(origin) => <BridgedOrigin server={origin().server} serverKey={origin().serverKey} />}
            </Show>
            <Show when={props.showTime}>
              <time class="message-time" datetime={props.message.createdAt}>
                {props.message.time}
              </time>
            </Show>
          </MessageHeader>
        </Show>
        {props.before}
        <div class="message-shell">
          {/* A person's images stand above the bubble, outside it. A message of images only has no bubble. */}
          <Show when={person()} fallback={bubble(messageBody())}>
            <div class="message-stack">
              {messageBody((content, imagesOnly) => (
                <Show when={!imagesOnly() || (props.reactions?.length ?? 0) > 0 || extra.toArray().length > 0}>
                  {bubble(content)}
                </Show>
              ))}
            </div>
          </Show>
          <Show when={props.actionRow !== false && beside()}>{actionRow()}</Show>
        </div>
        <Show when={props.actionRow !== false && !beside()}>{actionRow()}</Show>
      </MessageContent>
    </>
  );
  // One element with or without a menu. A sent message gets its menu when the host stores it, and a
  // new element would draw its images again and blink. Without a menu, the trigger is disabled and
  // the native menu opens.
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger
        as="div"
        disabled={!props.menu}
        ref={keepNativeMenu}
        aria-keyshortcuts={props.menu ? "Shift+F10" : undefined}
        onKeyDown={(event: KeyboardEvent & { currentTarget: HTMLElement }) => {
          if (!props.menu) return;
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const bounds = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: bounds.left,
              clientY: bounds.top,
            }),
          );
        }}
        role="article"
        // The trigger is the row, so it draws the `Message` primitive's element itself:
        // `as={Message}` would spread Kobalte's own props onto the DOM.
        data-slot="message"
        data-align={align()}
        aria-label={t("chat.row.label", { name: props.author.name })}
        data-author={person() ? "user" : "assistant"}
        data-chat-search-message={props["data-chat-search-message"]}
        // The trigger turns off the long-press callout. A row with no menu keeps it, as before.
        style={[authorStyle(), props.menu ? undefined : "-webkit-touch-callout: default"]
          .filter((style) => style !== undefined)
          .join("; ")}
        class={["ui-message", ...rowClass()]}
      >
        {body()}
      </ContextMenu.Trigger>
      <Show when={props.menu}>{(menu) => <ContextMenu.Portal>{menu()()}</ContextMenu.Portal>}</Show>
    </ContextMenu.Root>
  );
}
