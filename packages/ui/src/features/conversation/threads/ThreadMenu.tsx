import {
  buttonVariants,
  ChevronDown,
  DropdownMenu,
  Ellipsis,
  Link2,
  MessageCirclePlus,
  MessageSquareText,
  PanelRight,
  Pin,
  Undo2,
} from "@pokebots/ui";
import { createScrollFades } from "@pokebots/ui/components/createScrollFades";
import { sidebarMessageTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { asksForUser, previousChat, recentSessions, type SessionChat } from "./session-chats";
import { ChatStateMark } from "./ThreadStatusMark";
import { ThreadTitle } from "./ThreadTitle";
import type { ThreadHeaderProps } from "./thread-types";

/** The rows of the switcher. "All chats" opens the Chats tab, which shows the rest. */
const SWITCHER_ROWS = 12;

export interface ThreadSwitcherProps extends ThreadHeaderProps {
  /** Opens the Chats tab of the bot, which lists every chat. */
  onOpenAll: () => void;
  /** A phone shows the list as a sheet at the bottom of the screen. */
  sheet?: boolean | undefined;
  /** The bot of the chats, for the heading of the list. */
  agentName?: string | undefined;
}

/** Opens a chat of the switcher, and restores it first when it is archived. */
function openChat(props: ThreadHeaderProps, chat: SessionChat) {
  if (chat.closed) props.onRestore(chat.key);
  else props.onOpen(chat.key);
}

/** The chats of the switcher. The list scrolls without a scrollbar, and fades at an edge with more chats. */
function SwitcherList(props: ThreadHeaderProps & { chats: readonly SessionChat[] }) {
  const { t, format } = useText();
  const fades = createScrollFades();
  onSettled(() => fades.stop);
  return (
    <div class={["agent-threads-menu-list", fades.classes()]} ref={fades.bind} onScroll={fades.measure}>
      <For each={props.chats} keyed={(chat) => chat.key}>
        {(chat) => (
          <DropdownMenu.Item
            class="agent-threads-menu-item"
            aria-current={chat().key === props.activeId ? "true" : undefined}
            data-state={chat().state}
            onSelectAfterClose={() => openChat(props, chat())}
          >
            <ThreadTitle class="agent-threads-menu-title" title={chat().session.title} />
            <ChatStateMark chat={chat()} />
            <Show
              when={chat().key === props.activeId}
              fallback={
                <span class="agent-threads-menu-time ui-menu-trailing">
                  {chat().session.kind === "draft" ? "" : sidebarMessageTime(chat().session.updatedAt, format)}
                </span>
              }
            >
              <span class="agent-threads-menu-time agent-threads-menu-here ui-menu-trailing">
                {t("conversation.chats.here")}
              </span>
            </Show>
          </DropdownMenu.Item>
        )}
      </For>
    </div>
  );
}

/** A menu that opens under its trigger, or on a phone as a sheet at the bottom of the screen. */
function HeaderMenu(props: { sheet?: boolean | undefined; trigger: JSX.Element; children: JSX.Element }) {
  const content = () => (
    <DropdownMenu.Portal>
      <DropdownMenu.Content class={["agent-threads-menu", { "agent-threads-sheet": props.sheet === true }]}>
        <Show when={props.sheet}>
          <span class="agent-threads-sheet-handle" aria-hidden="true" />
        </Show>
        {props.children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
  return (
    <Show
      when={props.sheet}
      fallback={
        <DropdownMenu.Root placement="bottom" gutter={6}>
          {props.trigger}
          {content()}
        </DropdownMenu.Root>
      }
    >
      <DropdownMenu.Root
        placement="top"
        gutter={0}
        sameWidth
        flip={false}
        overflowPadding={0}
        getAnchorRect={screenBottomEdge}
      >
        {props.trigger}
        {content()}
      </DropdownMenu.Root>
    </Show>
  );
}

/**
 * The chat switcher of the header: the title of the open chat, which opens the chats of the bot. The rows
 * show the most recent chats, up to `SWITCHER_ROWS`. New chat and All
 * chats follow.
 */
export function ThreadSwitcher(props: ThreadSwitcherProps) {
  const { t } = useText();
  // The clock ends the time that a chat stays out of Settled after the user leaves it.
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(clock));
  const chats = createMemo(() => recentSessions(props, now()));
  const current = () => props.sessions.find((session) => session.id === props.activeId)?.title ?? "";
  const listed = createMemo(() => {
    const shown = chats().slice(0, SWITCHER_ROWS);
    // The open chat always shows, also when it is settled or old.
    const active = chats().find((chat) => chat.key === props.activeId);
    return active && !shown.includes(active) ? [...shown, active] : shown;
  });
  /** A chat other than the open one asks for the user: the trigger says so to a screen reader. */
  const othersAsk = () => chats().some((chat) => chat.key !== props.activeId && asksForUser(chat.state));
  return (
    <HeaderMenu
      sheet={props.sheet}
      trigger={
        <DropdownMenu.Trigger
          class={buttonVariants({ variant: "ghost", size: "sm", class: "conversation-chat-switcher no-drag" })}
          aria-label={t("conversation.chats.switch", { title: current() })}
          aria-description={othersAsk() ? t("conversation.chats.othersAsk") : undefined}
          title={current()}
        >
          <ThreadTitle class="conversation-session-title" title={current()} />
          <ChevronDown aria-hidden="true" />
        </DropdownMenu.Trigger>
      }
    >
      <Show when={props.sheet}>
        {/* A heading for the eye; the menu items already name each chat. */}
        <div class="agent-threads-sheet-title" aria-hidden="true">
          {t("conversation.chats.title")}
        </div>
      </Show>
      <Show when={previousChat(chats(), props.activeId, props.visits)}>
        {(last) => (
          <DropdownMenu.Item class="agent-threads-menu-back" onSelectAfterClose={() => openChat(props, last())}>
            <Undo2 aria-hidden="true" />
            <span class="agent-threads-menu-title" dir="auto">
              {t("conversation.chats.backTo", { title: last().session.title })}
            </span>
          </DropdownMenu.Item>
        )}
      </Show>
      {/* A heading for the eye, as the sheet title: the menu items already name each chat. */}
      <Show when={!props.sheet}>
        <div class="ui-menu-label agent-threads-menu-heading" aria-hidden="true">
          {props.agentName
            ? t("conversation.chats.recentOf", { name: props.agentName })
            : t("conversation.chats.recent")}
        </div>
      </Show>
      <SwitcherList {...props} chats={listed()} />
      <div class={props.sheet ? "agent-threads-sheet-group" : "agent-threads-menu-actions"}>
        <DropdownMenu.Item disabled={!props.canStartNew} onSelectAfterClose={() => props.onNew()}>
          <MessageCirclePlus aria-hidden="true" />
          {t("conversation.chats.new")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelectAfterClose={() => props.onOpenAll()}>
          <MessageSquareText aria-hidden="true" />
          {t("conversation.chats.all")}
        </DropdownMenu.Item>
      </div>
    </HeaderMenu>
  );
}

/** The bottom edge of the screen, full width: the sheet stands on it. */
function screenBottomEdge() {
  const root = document.documentElement;
  return { x: 0, y: root.clientHeight, width: root.clientWidth, height: 0 };
}

/**
 * The "More" menu of a phone chat header, for the actions that its header has no room for: a new chat,
 * the link, the pins and the side panel. The chats are in the switcher. A desktop header has no such menu.
 */
export function ThreadMenu(props: ThreadHeaderProps) {
  const { t } = useText();
  const activeKind = () => props.sessions.find((session) => session.id === props.activeId)?.kind;
  return (
    <div class="agent-threads-header">
      <HeaderMenu
        sheet
        trigger={
          <DropdownMenu.Trigger
            class={buttonVariants({
              variant: "ghost",
              size: "icon-sm",
              class: "agent-threads-icon-button agent-threads-menu-button agent-threads-phone-more no-drag",
            })}
            aria-label={t("agent.dock.more")}
            title={t("agent.dock.more")}
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenu.Trigger>
        }
      >
        <div class="agent-threads-sheet-group">
          <DropdownMenu.Item disabled={!props.canStartNew} onSelectAfterClose={() => props.onNew()}>
            <MessageCirclePlus aria-hidden="true" />
            {t("conversation.chats.new")}
          </DropdownMenu.Item>
          <Show when={activeKind() !== "draft" && props.onCopyLink}>
            {(copyLink) => (
              <DropdownMenu.Item onSelectAfterClose={() => copyLink()(props.activeId)}>
                <Link2 aria-hidden="true" />
                {t("plugin.copyLink")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={props.phoneActions?.onOpenPins}>
            {(openPins) => (
              <DropdownMenu.Item onSelectAfterClose={openPins()}>
                <Pin aria-hidden="true" />
                {t("chat.pins.title")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={props.phoneActions?.onToggleSidePanel}>
            {(togglePanel) => (
              <DropdownMenu.Item onSelectAfterClose={togglePanel()}>
                <PanelRight aria-hidden="true" />
                {t(props.phoneActions?.sidePanelOpen ? "conversation.sidePanel.close" : "conversation.sidePanel.open")}
              </DropdownMenu.Item>
            )}
          </Show>
        </div>
      </HeaderMenu>
    </div>
  );
}
