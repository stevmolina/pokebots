/**
 * The folders of the open chat list.
 *
 * Under the Working section, the list shows each folder at the top of the layout in the layout order,
 * with Settled over them and "No folder" after them. The user can drag both among the folders. Every bot stays in its folder whatever the state of its chats, so this part does
 * not reorder when an agent starts or finishes work. People, the hidden agents and the deleted channels
 * follow the chats of "No folder".
 *
 * Each folder heading is a plain group label, and the bots of the folder show under it. Every folder is
 * open by default. A click on the label closes or opens the folder, and the closed folders are saved
 * with the collapsed sections (`dock:closed:<id>`), so they stay closed after a restart. A folder group
 * keeps the menu, the drag and the drop of its section.
 */

import { SIDEBAR_PEOPLE_SECTION_ID, SIDEBAR_UNASSIGNED_SECTION_ID } from "@pokebots/contracts/ipc";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { SidebarBuiltInHead } from "./SidebarBuiltInHead";
import { SidebarChannelRow } from "./SidebarChannelRow";
import { SidebarChatRow } from "./SidebarChatRow";
import { type SidebarChatSectionsModel, SidebarSettledSection } from "./SidebarChatSections";
import { SidebarHiddenGroup } from "./SidebarHiddenGroup";
import { SidebarPeopleSection } from "./SidebarPeopleSection";
import { SidebarSectionDraft } from "./SidebarSectionEditor";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { sidebarSectionResolver } from "./sidebar-agent-order";
import { useSidebarScope } from "./sidebar-scope";
import { isSidebarBuiltInSection, SIDEBAR_SETTLED_SECTION_ID } from "./sidebar-top-order";
import type { SidebarChatItem } from "./sidebar-types";

/** Rows of the open list, in the order given. */
function SidebarChatRows(rowsProps: { chats: readonly SidebarChatItem[] }) {
  return (
    <div class="sidebar-chat-rows">
      {/* Keyed by chat, so a new order after a message keeps each row, its focus and its menu. */}
      <For each={rowsProps.chats} keyed={(chat) => `${chat.kind}:${chat.id}`}>
        {(chat) => <SidebarChatRow chat={chat()} look="row" />}
      </For>
    </div>
  );
}

/** Every chat by the folder that the layout puts it in. */
interface SidebarChatDockGroups {
  bySection: ReadonlyMap<string, SidebarChatItem[]>;
}

/** The groups of the list. `chats` is newest first, and each group keeps that order. */
export function useSidebarChatDockGroups(chats: () => readonly SidebarChatItem[]) {
  const { props } = useSidebarScope();
  return createMemo<SidebarChatDockGroups>(() => {
    const sectionOf = sidebarSectionResolver(props.layout);
    const bySection = new Map<string, SidebarChatItem[]>();
    for (const chat of chats()) {
      const sectionId = sectionOf(chat.id);
      bySection.set(sectionId, [...(bySection.get(sectionId) ?? []), chat]);
    }
    return { bySection };
  });
}

/** Whether a chat has a reply that the user did not read. */
function useChatUnread() {
  const { props } = useSidebarScope();
  return (chat: SidebarChatItem) => {
    if (chat.kind !== "agent") return chat.channel.unreadCount > 0;
    const openSideId = props.agentThreads?.openId(chat.id);
    return (
      props.agentStates[chat.id]?.kind === "unread" ||
      (props.threadLanes?.unreadAgentIds.has(chat.id) ?? false) ||
      (props.unreadAgentIds?.has(chat.id) ?? false) ||
      (props.agentThreads?.threads(chat.id).some((thread) => (thread.unread ?? 0) > 0 && thread.id !== openSideId) ??
        false)
    );
  };
}

/** The body of a group. It is in the DOM while closed, so it opens and closes with the section motion. */
function SidebarChatBody(bodyProps: { id: string; open: boolean; children: JSX.Element }) {
  return (
    <div
      class="sidebar-section-collapse"
      data-collapsed={bodyProps.open ? undefined : ""}
      aria-hidden={bodyProps.open ? undefined : "true"}
      inert={bodyProps.open ? undefined : true}
    >
      <div id={`sidebar-section-body-${bodyProps.id}`} class="sidebar-section-body">
        <div class="sidebar-dock-body">{bodyProps.children}</div>
      </div>
    </div>
  );
}

/** "No folder": the unassigned section, so a chat dropped on it leaves its folder. */
function SidebarDockUnassigned(groupProps: {
  chats: readonly SidebarChatItem[];
  open: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  const { dragOffset, sectionDragClasses } = useSidebarScope();
  const { t } = useText();
  const unread = useChatUnread();
  const open = () => groupProps.open;
  return (
    <section
      class={["sidebar-dock-group sidebar-section", sectionDragClasses(SIDEBAR_UNASSIGNED_SECTION_ID)]}
      style={`--sidebar-drag-y: ${dragOffset(SIDEBAR_UNASSIGNED_SECTION_ID).y}px;`}
      aria-label={t("sidebar.dock.noFolder")}
      data-section-id={SIDEBAR_UNASSIGNED_SECTION_ID}
      data-dock-group={SIDEBAR_UNASSIGNED_SECTION_ID}
    >
      <header>
        <SidebarBuiltInHead
          sectionId={SIDEBAR_UNASSIGNED_SECTION_ID}
          bodyId={`sidebar-section-body-${SIDEBAR_UNASSIGNED_SECTION_ID}`}
          name={t("sidebar.dock.noFolder")}
          count={groupProps.chats.length}
          open={open()}
          unread={groupProps.chats.some(unread)}
          onToggle={() => groupProps.onToggle()}
        />
      </header>
      <SidebarChatBody id={SIDEBAR_UNASSIGNED_SECTION_ID} open={open()}>
        <SidebarChatRows chats={groupProps.chats} />
        {groupProps.children}
      </SidebarChatBody>
    </section>
  );
}

/** The chats of a folder and of the folders in it, for the count and the unread dot of its heading. */
function folderChatsDeep(
  sectionId: string,
  groups: SidebarChatDockGroups,
  children: (sectionId: string) => string[],
): SidebarChatItem[] {
  return [
    ...(groups.bySection.get(sectionId) ?? []),
    ...children(sectionId).flatMap((childId) => folderChatsDeep(childId, groups, children)),
  ];
}

/** A folder at the top of the layout, as a group of the list. The folders in it show inside. */
function SidebarDockFolder(folderProps: {
  sectionId: string;
  groups: SidebarChatDockGroups;
  open: boolean;
  onToggle: () => void;
}) {
  const { customSectionById, dragOffset, sectionChildren, sectionDragClasses, sectionLabel } = useSidebarScope();
  const unread = useChatUnread();
  const sectionId = () => folderProps.sectionId;
  const deep = createMemo(() => folderChatsDeep(sectionId(), folderProps.groups, sectionChildren));
  const open = () => folderProps.open;
  return (
    <section
      class={["sidebar-dock-group sidebar-section", sectionDragClasses(sectionId())]}
      style={`--sidebar-drag-y: ${dragOffset(sectionId()).y}px;`}
      aria-label={sectionLabel(sectionId())}
      data-section-id={sectionId()}
      data-depth="0"
    >
      <SidebarSectionHeader
        sectionId={sectionId()}
        name={customSectionById().get(sectionId())?.name ?? ""}
        dock={{ count: deep().length, unread: deep().some(unread), open: open(), onToggle: folderProps.onToggle }}
      />
      <SidebarChatBody id={sectionId()} open={open()}>
        <SidebarChatRows chats={folderProps.groups.bySection.get(sectionId()) ?? []} />
        <For each={sectionChildren(sectionId())}>
          {(childId) => <SidebarChatFolder sectionId={childId} depth={1} groups={folderProps.groups} />}
        </For>
        <SidebarSectionDraft parentId={sectionId()} />
      </SidebarChatBody>
    </section>
  );
}

/** A folder in a folder: its chats, then the folders in it, with the same quiet heading as a top folder. */
function SidebarChatFolder(folderProps: { sectionId: string; depth: number; groups: SidebarChatDockGroups }) {
  const {
    customSectionById,
    dragOffset,
    sectionChildren,
    sectionDragClasses,
    sectionIsCollapsed,
    sectionLabel,
    toggleSection,
  } = useSidebarScope();
  const unread = useChatUnread();
  const sectionId = () => folderProps.sectionId;
  const collapsed = () => sectionIsCollapsed(sectionId());
  const deep = createMemo(() => folderChatsDeep(sectionId(), folderProps.groups, sectionChildren));
  return (
    <section
      class={["sidebar-chat-group sidebar-section sidebar-chat-folder-group", sectionDragClasses(sectionId())]}
      style={`--sidebar-drag-y: ${dragOffset(sectionId()).y}px;`}
      aria-label={sectionLabel(sectionId())}
      data-section-id={sectionId()}
      data-depth={String(folderProps.depth)}
    >
      <SidebarSectionHeader
        sectionId={sectionId()}
        name={customSectionById().get(sectionId())?.name ?? ""}
        depth={folderProps.depth}
        dock={{
          count: deep().length,
          unread: deep().some(unread),
          open: !collapsed(),
          onToggle: () => toggleSection(sectionId()),
        }}
      />
      <div
        class="sidebar-section-collapse"
        data-collapsed={collapsed() ? "" : undefined}
        aria-hidden={collapsed() ? "true" : undefined}
        inert={collapsed() ? true : undefined}
      >
        <div id={`sidebar-section-body-${sectionId()}`} class="sidebar-section-body">
          <div class="sidebar-dock-body">
            <SidebarChatRows chats={folderProps.groups.bySection.get(sectionId()) ?? []} />
            <For each={sectionChildren(sectionId())}>
              {(childId) => (
                <SidebarChatFolder sectionId={childId} depth={folderProps.depth + 1} groups={folderProps.groups} />
              )}
            </For>
            <SidebarSectionDraft parentId={sectionId()} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Which groups the list shows, and which of them are open. */
export interface SidebarDockOpenState {
  /** The folders at the top of the layout, in its order. */
  folderIds: () => readonly string[];
  /** The chats in no folder. */
  unassigned: () => readonly SidebarChatItem[];
  rooms: () => readonly SidebarChatItem[];
  /** Whether "No folder" shows: it has chats, People, hidden agents or deleted channels. */
  unassignedShown: () => boolean;
  isOpen: (groupId: string) => boolean;
  /** Opens or closes one group. The other groups keep their state. */
  toggle: (groupId: string) => void;
}

/** The groups on screen and their open state. */
export function useSidebarDockOpenState(groups: () => SidebarChatDockGroups): SidebarDockOpenState {
  const {
    assignedSectionId,
    customSectionById,
    dockGroupIsOpen,
    draggedChatId,
    draggedPinnedKey,
    layoutDraggable,
    orderedPeople,
    props,
    sectionParent,
    toggleDockGroup,
    userHiddenAgentList,
  } = useSidebarScope();
  const folderIds = createMemo(() =>
    props.layout.order.filter((sectionId) => customSectionById().has(sectionId) && sectionParent(sectionId) === null),
  );
  /** A chat whose folder is not in the layout any more counts as in none. */
  const loose = createMemo(() => {
    const map = groups().bySection;
    return [
      ...(map.get(SIDEBAR_UNASSIGNED_SECTION_ID) ?? []),
      ...[...map].flatMap(([sectionId, chats]) =>
        sectionId !== SIDEBAR_UNASSIGNED_SECTION_ID && !customSectionById().has(sectionId) ? chats : [],
      ),
    ];
  });
  const isRoom = (item: SidebarChatItem) => item.kind === "channel" && Boolean(item.channel.room);
  const rooms = createMemo(() => loose().filter(isRoom));
  const unassigned = createMemo(() => loose().filter((item) => !isRoom(item)));
  const people = () => props.showPeople !== false && orderedPeople().length > 0;
  const unassignedDropTarget = () => {
    if (!layoutDraggable() || folderIds().length === 0) return false;
    const chatId = draggedChatId();
    if (chatId !== null) return assignedSectionId(chatId) !== SIDEBAR_UNASSIGNED_SECTION_ID;
    return draggedPinnedKey() !== null;
  };
  const unassignedShown = () =>
    unassigned().length > 0 ||
    people() ||
    userHiddenAgentList().length > 0 ||
    props.showingArchivedChannels === true ||
    unassignedDropTarget();
  return { folderIds, rooms, unassigned, unassignedShown, isOpen: dockGroupIsOpen, toggle: toggleDockGroup };
}

/** Where the editor of a new top folder shows in the list: after the last folder. */
const DRAFT_ENTRY = "draft";

/**
 * The list under the Working section: the folders, "No folder" and Settled, in the order of this
 * device. They scroll with the rows. It hides while it has no group.
 */
export function SidebarChatDock(dockProps: {
  groups: SidebarChatDockGroups;
  open: SidebarDockOpenState;
  sections: SidebarChatSectionsModel;
}) {
  const { pending, props, setBuiltInSectionIsShown, topOrder } = useSidebarScope();
  const { t } = useText();
  const open = () => dockProps.open;
  const roomsOpen = () => open().isOpen("shared-rooms");
  const unread = useChatUnread();
  const roomsUnread = createMemo(() => open().rooms().filter(unread).length);
  const draftShown = () => {
    const target = pending.sectionEditor?.target;
    return target?.kind === "create" && (target.parentId ?? null) === null;
  };
  const settledShown = () => dockProps.sections.groups().settled.length > 0;
  setBuiltInSectionIsShown((sectionId) => {
    if (sectionId === SIDEBAR_UNASSIGNED_SECTION_ID) return open().unassignedShown();
    return settledShown();
  });
  const entries = createMemo(() => {
    const order = topOrder();
    const last = order.findLastIndex((id) => !isSidebarBuiltInSection(id));
    const place = last < 0 ? order.indexOf(SIDEBAR_UNASSIGNED_SECTION_ID) : last + 1;
    return [...order.slice(0, place), DRAFT_ENTRY, ...order.slice(place)];
  });
  const folder = (sectionId: string) => (
    <SidebarDockFolder
      sectionId={sectionId}
      groups={dockProps.groups}
      open={open().isOpen(sectionId)}
      onToggle={() => open().toggle(sectionId)}
    />
  );
  const unassigned = () => (
    <Show when={open().unassignedShown()}>
      <SidebarDockUnassigned
        chats={open().unassigned()}
        open={open().isOpen(SIDEBAR_UNASSIGNED_SECTION_ID)}
        onToggle={() => open().toggle(SIDEBAR_UNASSIGNED_SECTION_ID)}
      >
        <SidebarPeopleSection sectionId={SIDEBAR_PEOPLE_SECTION_ID} />
        <SidebarHiddenGroup />
        <Show when={props.showingArchivedChannels}>
          <section class="sidebar-chat-group sidebar-section" aria-label={t("sidebar.deletedChannels.title")}>
            <h2 class="sidebar-section-name">{t("sidebar.deletedChannels.title")}</h2>
            <For each={props.deletedChannels} fallback={<p>{t("sidebar.deletedChannels.empty")}</p>}>
              {(channel) => <SidebarChannelRow channel={channel} />}
            </For>
          </section>
        </Show>
      </SidebarDockUnassigned>
    </Show>
  );
  return (
    <Show
      when={
        open().rooms().length > 0 ||
        open().folderIds().length > 0 ||
        open().unassignedShown() ||
        draftShown() ||
        settledShown()
      }
    >
      <div class="sidebar-dock">
        <For each={entries()}>
          {(entry) => (
            <Switch fallback={folder(entry)}>
              <Match when={entry === DRAFT_ENTRY}>
                <SidebarSectionDraft parentId={null} />
              </Match>
              <Match when={entry === SIDEBAR_UNASSIGNED_SECTION_ID}>{unassigned()}</Match>
              <Match when={entry === SIDEBAR_SETTLED_SECTION_ID}>
                <SidebarSettledSection sections={dockProps.sections} />
              </Match>
            </Switch>
          )}
        </For>
        <Show when={open().rooms().length}>
          <section
            class="sidebar-dock-group sidebar-section"
            aria-label={t("rooms.title")}
            data-dock-group="shared-rooms"
          >
            <header>
              <SidebarBuiltInHead
                bodyId="sidebar-section-body-shared-rooms"
                name={t("rooms.title")}
                count={roomsOpen() || !roomsUnread() ? open().rooms().length : roomsUnread()}
                unread={roomsUnread() > 0}
                open={roomsOpen()}
                onToggle={() => open().toggle("shared-rooms")}
              />
            </header>
            <SidebarChatBody id="shared-rooms" open={roomsOpen()}>
              <SidebarChatRows chats={open().rooms()} />
            </SidebarChatBody>
          </section>
        </Show>
      </div>
    </Show>
  );
}
