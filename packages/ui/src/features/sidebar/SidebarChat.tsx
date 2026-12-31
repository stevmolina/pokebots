/**
 * The chat sidebar. It takes the place of the page rail and the sections of the agent list, and it
 * stays on every page of the window.
 *
 * Open, it shows a top row with collapse, Search and New, the chat list, the provider usage and the
 * pill. Collapsed, it is a dock: the same buttons, the faces of the chats, the usage rings and the
 * pill in a column.
 *
 * The open chat list is one scroll: the main agent and the pinned chats, Needs you, Done and Working
 * (`SidebarChatSections`), then Settled, each folder with its bots and "No folder", in the order of this
 * device (`SidebarChatDock`). Only Settled starts closed. The "All machines" view keeps the same list for
 * the chats of every server, with machine chips
 * on top.
 */

import {
  Bot,
  Button,
  CheckCheck,
  ChevronDown,
  CircleFadingArrowUp,
  Cloud,
  ContextMenu,
  DropdownMenu,
  FolderPlus,
  Globe2,
  Hash,
  MotionTooltip,
  Plus,
  Search,
  Users,
} from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { ServerMark } from "../servers/ServerRail";
import { ShortcutLabel } from "../shortcuts/ShortcutHint";
import { type ShortcutId, type ShortcutPlatform, shortcutAria, shortcutText } from "../shortcuts/shortcut-registry";
import { SidebarChatDock, useSidebarChatDockGroups, useSidebarDockOpenState } from "./SidebarChatDock";
import { SidebarWorkingSection, useSidebarChatSections } from "./SidebarChatSections";
import { SidebarEmptyState } from "./SidebarEmptyState";
import { SidebarFeaturedAgent } from "./SidebarFeaturedAgent";
import { SidebarFooter, SidebarProfileMenu } from "./SidebarFooter";
import { SidebarInvitations } from "./SidebarInvitations";
import { SidebarMachineChips, SidebarMachineNotices } from "./SidebarMachineFilter";
import { SidebarPinnedGroup } from "./SidebarPinnedGroup";
import { sortByLayoutOrder } from "./sidebar-agent-order";
import type { SidebarPages } from "./sidebar-pages";
import { sidebarRecentChats } from "./sidebar-recent-chats";
import { useSidebarScope } from "./sidebar-scope";

/** The tooltip of a top row button: its name, and its keys when it has a shortcut. */
function buttonTip(label: string, shortcut: ShortcutId | undefined, platform: ShortcutPlatform | undefined) {
  return shortcut ? <ShortcutLabel label={label} shortcut={shortcut} platform={platform} /> : label;
}

/** A round button of the top row, with its name as a tooltip. */
function RoundButton(props: {
  label: string;
  onClick: () => void;
  children: JSX.Element;
  shortcut?: ShortcutId;
  platform?: ShortcutPlatform | undefined;
  /** Extra class, for the stronger New icon on the desktop top row. */
  class?: string;
}) {
  return (
    <MotionTooltip content={buttonTip(props.label, props.shortcut, props.platform)}>
      <Button
        variant="ghost"
        type="button"
        class={`sidebar-chat-round no-drag${props.class ? ` ${props.class}` : ""}`}
        aria-label={props.label}
        aria-keyshortcuts={props.shortcut && props.platform ? shortcutAria(props.shortcut, props.platform) : undefined}
        onClick={() => props.onClick()}
      >
        {props.children}
      </Button>
    </MotionTooltip>
  );
}

/**
 * New in the "All machines" view: no server is the one in view, so New asks for the server of the
 * new agent. Only a server that answers can take one.
 */
function NewOnServerButton() {
  const { props } = useSidebarScope();
  const { t } = useText();
  const online = () => props.allMachines?.machines.filter((machine) => machine.state === "online") ?? [];
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={6}>
      <MotionTooltip content={t("server.allMachines.newAgentOn")}>
        <DropdownMenu.Trigger
          class="sidebar-chat-round sidebar-chat-new no-drag"
          aria-label={t("server.allMachines.newAgentOn")}
        >
          <Plus aria-hidden="true" />
        </DropdownMenu.Trigger>
      </MotionTooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="agent-context-menu" aria-label={t("server.allMachines.newAgentOn")}>
          <div class="ui-menu-label" aria-hidden="true">
            {t("server.allMachines.newAgentOn")}
          </div>
          <For each={online()} keyed={(machine) => machine.id}>
            {(machine) => (
              <DropdownMenu.Item onSelectAfterClose={() => props.allMachines?.onCreateAgent?.(machine().id)}>
                <span class="server-menu-mark" aria-hidden="true">
                  <ServerMark server={machine()} />
                </span>
                <span>{machine().name}</span>
              </DropdownMenu.Item>
            )}
          </For>
          <Show when={props.sharedRooms}>
            {(rooms) => (
              <>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelectAfterClose={() => rooms().onCreate()}>
                  <Users aria-hidden="true" />
                  <span>{t("sharedRooms.new")}</span>
                </DropdownMenu.Item>
              </>
            )}
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * New: a new agent, or a menu when there is something else to make: a channel of the open server, or a
 * shared room in the "All machines" view, where a channel has no one server to go to.
 */
function NewButton(newProps: { platform: ShortcutPlatform | undefined }) {
  const { props } = useSidebarScope();
  const { t } = useText();
  const createChannel = () => (props.allMachines ? undefined : props.onCreateChannel);
  const menuLabel = () => t(props.allMachines ? "sidebar.chat.newMenuRooms" : "sidebar.chat.newMenu");
  return (
    <Show when={!props.allMachines?.onCreateAgent} fallback={<NewOnServerButton />}>
      <Show
        when={createChannel() || (props.allMachines && props.sharedRooms)}
        fallback={
          <Show when={props.createSupported !== false}>
            <RoundButton
              label={t("sidebar.new.agent")}
              onClick={props.onCreateAgent}
              shortcut="newChat"
              platform={newProps.platform}
              class="sidebar-chat-new"
            >
              <Plus aria-hidden="true" />
            </RoundButton>
          </Show>
        }
      >
        <DropdownMenu.Root placement="bottom-end" gutter={6}>
          <MotionTooltip content={buttonTip(menuLabel(), "newChat", newProps.platform)}>
            <DropdownMenu.Trigger class="sidebar-chat-round sidebar-chat-new no-drag" aria-label={menuLabel()}>
              <Plus aria-hidden="true" />
            </DropdownMenu.Trigger>
          </MotionTooltip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <Show when={props.createSupported !== false}>
                <DropdownMenu.Item onSelectAfterClose={props.onCreateAgent}>
                  <Bot aria-hidden="true" />
                  {t("sidebar.new.agent")}
                  <Show when={newProps.platform}>
                    {(platform) => <span class="ui-menu-trailing">{shortcutText("newChat", platform())}</span>}
                  </Show>
                </DropdownMenu.Item>
              </Show>
              <Show when={createChannel()}>
                {(create) => (
                  <DropdownMenu.Item onSelectAfterClose={() => create()()}>
                    <Hash aria-hidden="true" />
                    {t("sidebar.new.channel")}
                  </DropdownMenu.Item>
                )}
              </Show>
              <Show when={props.sharedRooms}>
                {(rooms) => (
                  <DropdownMenu.Item onSelectAfterClose={() => rooms().onCreate()}>
                    <Users aria-hidden="true" />
                    {t("sharedRooms.new")}
                  </DropdownMenu.Item>
                )}
              </Show>
              {/* "Join with a link" moves into New shared room on a host that has it. */}
              <Show when={!props.sharedRooms && !props.allMachines && props.onJoinSharedChannel}>
                {(join) => (
                  <DropdownMenu.Item onSelectAfterClose={() => join()()}>
                    <Globe2 aria-hidden="true" />
                    {t("channel.bridge.joinAction")}
                  </DropdownMenu.Item>
                )}
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Show>
    </Show>
  );
}

function serverUpdateLabel(
  t: ReturnType<typeof useText>["t"],
  serverName: string,
  update: { running: boolean; version: string },
) {
  return update.running
    ? t("server.update.dialog.progressTitle", { name: serverName })
    : t("server.update.dialog.offerTitle", { name: serverName, version: update.version });
}

/** The update of the server, when it has one. */
function UpdateButton() {
  const { props } = useSidebarScope();
  const { t } = useText();
  return (
    <Show when={props.serverUpdate}>
      {(update) => {
        const label = () => serverUpdateLabel(t, props.serverName, update());
        return (
          <RoundButton label={label()} onClick={() => update().onOpen()}>
            <CircleFadingArrowUp aria-hidden="true" />
          </RoundButton>
        );
      }}
    </Show>
  );
}

/** Servers reconnecting on their own: a cloud icon with a count. Clicking retries them. */
function ReconnectButton() {
  const { props } = useSidebarScope();
  const { t } = useText();
  return (
    <Show when={props.reconnect}>
      {(reconnect) => {
        const label = () => t("sidebar.reconnect.label", { count: reconnect().count, name: reconnect().name });
        return (
          <MotionTooltip content={label()}>
            <Button
              type="button"
              variant="ghost"
              class="sidebar-chat-reconnect no-drag"
              aria-label={label()}
              onClick={() => reconnect().onRetry()}
            >
              <Cloud aria-hidden="true" />
              <span class="sidebar-chat-reconnect-count">{reconnect().count}</span>
            </Button>
          </MotionTooltip>
        );
      }}
    </Show>
  );
}

/**
 * Narrow-width fallback when both a server update and a reconnect notice are active at once:
 * combines both into one compact menu trigger so the single-row topbar never crowds or clips.
 */
function MergedNoticesButton() {
  const { props } = useSidebarScope();
  const { t } = useText();
  const pair = () => {
    const update = props.serverUpdate;
    const reconnect = props.reconnect;
    return update && reconnect ? { update, reconnect } : undefined;
  };
  return (
    <Show when={pair()}>
      {(notices) => {
        const updateLabel = () => serverUpdateLabel(t, props.serverName, notices().update);
        const reconnectLabel = () =>
          t("sidebar.reconnect.label", { count: notices().reconnect.count, name: notices().reconnect.name });
        const triggerLabel = () => `${reconnectLabel()}. ${updateLabel()}`;
        return (
          <div class="sidebar-chat-status-merged">
            <DropdownMenu.Root placement="bottom-end" gutter={6}>
              <MotionTooltip content={triggerLabel()}>
                <DropdownMenu.Trigger class="sidebar-chat-status-trigger no-drag" aria-label={triggerLabel()}>
                  <span class="sidebar-chat-status-dot" aria-hidden="true" />
                  <span class="sidebar-chat-reconnect-count">2</span>
                </DropdownMenu.Trigger>
              </MotionTooltip>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="agent-context-menu" aria-label={triggerLabel()}>
                  <DropdownMenu.Item onSelectAfterClose={() => notices().reconnect.onRetry()}>
                    <Cloud class="agent-context-icon size-4" aria-hidden="true" />
                    <span>{reconnectLabel()}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelectAfterClose={() => notices().update.onOpen()}>
                    <CircleFadingArrowUp class="agent-context-icon size-4" aria-hidden="true" />
                    <span>{updateLabel()}</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        );
      }}
    </Show>
  );
}

/**
 * The top row. It also moves the window. On the desktop Update, Reconnect, Search and New share one
 * quiet 26px scale at the inline-end edge, clear of the macOS traffic lights. The sidebar toggle is in
 * the header of the chat or page (`SidebarToggle`), so it stays in one place when the sidebar closes.
 * A phone keeps the large title.
 */
function SidebarChatTopbar(topProps: {
  pages: SidebarPages;
  /** The large title of the list, shown small in the top row once the large one scrolled away. */
  title?: string | undefined;
  titleShown?: boolean | undefined;
}) {
  const { props } = useSidebarScope();
  const { t } = useText();
  const platform = () => topProps.pages.shortcutPlatform;
  /** Desktop open row: the actions on the right. A phone keeps the large-title row. */
  const desktop = () => topProps.title === undefined;
  const bothNotices = () => Boolean(props.serverUpdate && props.reconnect);
  return (
    <div
      class="window-drag sidebar-chat-top"
      data-layout={desktop() ? "desktop" : undefined}
      data-has-both-notices={desktop() && bothNotices() ? "" : undefined}
    >
      <Show
        when={desktop()}
        fallback={
          <>
            {/* A phone has no footer: the profile photo sits in the top corner, as the iOS app has it. */}
            <Show when={topProps.title}>
              <SidebarProfileMenu pages={topProps.pages} compact placement="bottom-start" />
            </Show>
            <Show when={topProps.title} fallback={<span class="sidebar-chat-spacer" />}>
              {(title) => (
                <span
                  class="sidebar-chat-spacer sidebar-chat-bar-title"
                  data-shown={topProps.titleShown ? "" : undefined}
                  aria-hidden="true"
                  dir="auto"
                >
                  {title()}
                </span>
              )}
            </Show>
            <UpdateButton />
            <RoundButton
              label={t("sidebar.chat.search")}
              onClick={props.onOpenSearch}
              shortcut="search"
              platform={platform()}
            >
              <Search aria-hidden="true" />
            </RoundButton>
            <ReconnectButton />
            <NewButton platform={platform()} />
          </>
        }
      >
        <span class="sidebar-chat-brand">{t("menu.trayTooltip")}</span>
        <div class="sidebar-chat-top-end">
          <Show when={props.serverUpdate || props.reconnect}>
            <div class="sidebar-chat-status-split">
              <UpdateButton />
              <ReconnectButton />
            </div>
          </Show>
          <MergedNoticesButton />
          <RoundButton
            label={t("sidebar.chat.search")}
            onClick={props.onOpenSearch}
            shortcut="search"
            platform={platform()}
          >
            <Search aria-hidden="true" />
          </RoundButton>
          <NewButton platform={platform()} />
        </div>
      </Show>
    </div>
  );
}

/** The right-click menu of the free area of the list. */
function FreeAreaMenu() {
  const { layoutMutable, props, startCreateSection } = useSidebarScope();
  const { t } = useText();
  return (
    <Show
      when={
        props.createSupported !== false ||
        props.allMachines ||
        props.onCreateChannel ||
        layoutMutable() ||
        props.onMarkAllRead ||
        props.onToggleArchivedChannels
      }
    >
      <ContextMenu.Root modal={false}>
        <ContextMenu.Trigger class="sidebar-list-context-trigger" aria-label={t("sidebar.nav.freeArea")} />
        <ContextMenu.Portal>
          <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.nav.actions")}>
            <Show when={props.createSupported !== false && !props.allMachines}>
              <ContextMenu.Item onSelect={() => props.onCreateAgent()}>
                <Bot class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.new.agent")}</span>
              </ContextMenu.Item>
            </Show>
            <Show when={props.onCreateChannel}>
              <ContextMenu.Item onSelect={() => props.onCreateChannel?.()}>
                <Hash class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.new.channel")}</span>
              </ContextMenu.Item>
            </Show>
            <Show when={layoutMutable() && !props.allMachines}>
              <ContextMenu.Item onSelectAfterClose={() => startCreateSection()}>
                <FolderPlus class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.new.section")}</span>
              </ContextMenu.Item>
            </Show>
            <Show when={props.onMarkAllRead}>
              <ContextMenu.Item disabled={!props.hasUnread} onSelect={() => props.onMarkAllRead?.()}>
                <CheckCheck class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.markAllRead")}</span>
              </ContextMenu.Item>
            </Show>
            {/* Folders and channels belong to one server, so the view says where to add them. */}
            <Show when={props.allMachines}>
              <ContextMenu.Item disabled>
                <FolderPlus class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("server.allMachines.serverScoped")}</span>
              </ContextMenu.Item>
            </Show>
            <Show when={props.onToggleArchivedChannels}>
              <ContextMenu.Item onSelect={() => props.onToggleArchivedChannels?.()}>
                {props.showingArchivedChannels ? t("sidebar.deletedChannels.hide") : t("sidebar.deletedChannels.title")}
              </ContextMenu.Item>
            </Show>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </Show>
  );
}

/**
 * The chats of the list, newest first, or in the saved order of the layout for the "manual" order. The pinned and the hidden chats show in their own groups. The
 * list has no "Unread" group, so the chats that the "unread-group" order takes out of the sections
 * come back here.
 */
function useRecentChats() {
  const { filteredChats, waitingChats, unreadChats, props } = useSidebarScope();
  return createMemo(() => {
    const chats = [...waitingChats(), ...unreadChats(), ...filteredChats()];
    return props.chatOrder === "manual" ? sortByLayoutOrder(chats, props.layout.agentOrder) : sidebarRecentChats(chats);
  });
}

/**
 * The large title of the list. It reports when it has scrolled out of the list, so the top row shows
 * the name small, as an iOS large title does.
 */
function SidebarLargeTitle(titleProps: {
  name: string;
  onHiddenChange: (hidden: boolean) => void;
  onOpenServers?: (() => void) | undefined;
}) {
  let element: HTMLHeadingElement | undefined;
  onSettled(() => {
    const title = element;
    if (!title || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry) titleProps.onHiddenChange(!entry.isIntersecting);
      },
      // The whole list scrolls on a phone, not only its top zone.
      { root: title.closest(".sidebar-chat-list") },
    );
    observer.observe(title);
    return () => {
      observer.disconnect();
      titleProps.onHiddenChange(false);
    };
  });
  return (
    <h1
      ref={(heading) => {
        element = heading;
      }}
      class="sidebar-chat-large-title"
      dir="auto"
    >
      <Show when={titleProps.onOpenServers} fallback={titleProps.name}>
        {(open) => (
          <Button
            variant="ghost"
            type="button"
            class="sidebar-chat-large-title-button"
            aria-haspopup="dialog"
            onClick={() => open()()}
          >
            <span class="sidebar-chat-large-title-name">{titleProps.name}</span>
            <ChevronDown class="sidebar-chat-large-title-chevron" aria-hidden="true" />
          </Button>
        )}
      </Show>
    </h1>
  );
}

/** The search field under the large title. It opens the search, as the Search button of the top row does. */
function SidebarSearchField(fieldProps: { onOpen: () => void }) {
  const { t } = useText();
  return (
    <Button variant="ghost" type="button" class="sidebar-chat-search-field" onClick={() => fieldProps.onOpen()}>
      <Search aria-hidden="true" />
      <span>{t("sidebar.chat.search")}</span>
    </Button>
  );
}

function SidebarChatList(listProps: { onTitleHiddenChange: (hidden: boolean) => void }) {
  const {
    dropSidebarNativeDrag,
    draggingKind,
    handleListDragLeave,
    orderedPeople,
    pending,
    props,
    reorderAnnouncement,
    resolvedPinnedItems,
    scrollFades,
    setDragListElement,
    updateSidebarNativeDrag,
    userHiddenAgentList,
  } = useSidebarScope();
  const { t } = useText();
  const recent = useRecentChats();
  const groups = useSidebarChatDockGroups(recent);
  const dockOpen = useSidebarDockOpenState(groups);
  const sections = useSidebarChatSections({ chats: recent, model: () => props.activeThreads });
  return (
    <nav
      ref={(element) => setDragListElement(element)}
      aria-label={t("sidebar.nav.label")}
      class="agent-list sidebar-chat-list"
      data-sidebar-dragging={draggingKind()}
      // While the list scrolls under the pointer, Chrome sends "dragenter" for each new row and no
      // "dragover". Without an answer to it, a drop at that moment is lost.
      onDragEnter={updateSidebarNativeDrag}
      onDragOver={updateSidebarNativeDrag}
      onDragLeave={handleListDragLeave}
      onDrop={dropSidebarNativeDrag}
    >
      {/* The chips stay over the list while it scrolls. */}
      <Show when={props.machineChips}>{(chips) => <SidebarMachineChips chips={chips()} />}</Show>
      <div
        ref={(element) => scrollFades.bind(element)}
        class={["sidebar-chat-scroll", scrollFades.classes()]}
        style={{ "--agent-list-stuck-height": `${scrollFades.stuckHeight()}px` }}
        onScroll={scrollFades.measure}
      >
        <div class="agent-list-content">
          <Show when={props.largeTitle}>
            <SidebarLargeTitle
              name={props.serverName}
              onHiddenChange={listProps.onTitleHiddenChange}
              onOpenServers={props.onOpenServers}
            />
            <SidebarSearchField onOpen={props.onOpenSearch} />
          </Show>
          <SidebarInvitations />
          <SidebarFeaturedAgent />
          <Show
            when={props.allMachines}
            fallback={
              <>
                <Show
                  when={
                    resolvedPinnedItems().length === 0 &&
                    recent().length === 0 &&
                    userHiddenAgentList().length === 0 &&
                    (props.showPeople === false || orderedPeople().length === 0) &&
                    pending.sectionEditor?.target.kind !== "create"
                  }
                >
                  <SidebarEmptyState />
                </Show>
                <SidebarPinnedGroup />
              </>
            }
          >
            {(view) => <SidebarMachineNotices view={view()} />}
          </Show>
          <SidebarWorkingSection sections={sections} />
          <SidebarChatDock groups={groups()} open={dockOpen} sections={sections} />
        </div>
      </div>
      {/* The free area takes the room under a short list. */}
      <FreeAreaMenu />
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {reorderAnnouncement()}
      </span>
    </nav>
  );
}

export function SidebarChat(chatProps: { pages: SidebarPages }) {
  const { props } = useSidebarScope();
  const [titleHidden, setTitleHidden] = createSignal(false);
  return (
    <Show when={!props.compact}>
      <SidebarChatTopbar
        pages={chatProps.pages}
        title={props.largeTitle ? props.serverName : undefined}
        titleShown={titleHidden()}
      />
      <SidebarChatList onTitleHiddenChange={setTitleHidden} />
      <div class="sidebar-chat-footer">{props.footer}</div>
      <div class="sidebar-chat-bottom">
        <SidebarFooter pages={chatProps.pages} />
      </div>
    </Show>
  );
}
