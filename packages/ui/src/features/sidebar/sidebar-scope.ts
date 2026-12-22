/**
 * Everything `Sidebar` is, minus the markup. The component builds this once and reads it, and the
 * regions read it through the scope context.
 *
 * The body here is composition: each store under `stores/` owns one concern and is built in
 * dependency order, because a store can only be handed what already exists. The drag&drop pipeline
 * is the one part that needs a closure of its own, and `createSidebarDragEngine` is it.
 */

import { SIDEBAR_UNASSIGNED_SECTION_ID } from "@pokebots/contracts/ipc";
import { createContext, createEffect, createMemo, createSignal, onCleanup, useContext } from "solid-js";
import { createScrollFades } from "../../components/createScrollFades";
import { createSidebarDragEngine } from "./createSidebarDragEngine";
import { SIDEBAR_NO_LIST_FILTER } from "./sidebar-list-filter";
import { isSidebarBuiltInSection, sidebarTopOrder } from "./sidebar-top-order";
import { SIDEBAR_DOCK_CLOSED_PREFIX, type SidebarProps, sidebarChatOrderSortsSections } from "./sidebar-types";
import { createSidebarAnnouncementStore } from "./stores/announcement-store";
import { createSidebarDataStore } from "./stores/data-store";
import { createSidebarDragStateStore } from "./stores/drag-state-store";
import { createSidebarLayoutActions } from "./stores/layout-actions";
import { createSidebarPendingStore } from "./stores/pending-store";

export function createSidebarScope(props: SidebarProps) {
  const layoutMutable = () => props.layoutMutable !== false;
  const scrollFades = createScrollFades({ stuck: ".sidebar-folder > header" });

  const { announce, announceError, reorderAnnouncement } = createSidebarAnnouncementStore();
  // The drag state is built from the data store, so the data store reads it through this reference,
  // which is set once the drag state exists.
  let dragActive = () => false;
  /**
   * True while a mouse or pen is over the list, or over a menu that is open on it. The read open chat
   * keeps its place in an unread order only then. A touch is false: a finger leaves nothing under it
   * after a tap.
   */
  const [pointerInList, setPointerInList] = createSignal(false);
  const {
    assignedSectionId,
    chatIsUnread,
    chatKind,
    chatName,
    chatPinnedItems,
    customSectionById,
    directThreadByMember,
    filterFolders,
    filteredAgents,
    filteredChats,
    filteredChatsBySection,
    listFilter,
    listFilterCount,
    listFiltered,
    orderedPeople,
    personById,
    resolvedPinnedItems,
    sectionAcceptsChat,
    sectionCanNest,
    sectionChatCount,
    sectionChildren,
    sectionIsCollapsed: layoutSectionIsCollapsed,
    sectionIsInside,
    sectionLabel,
    sectionParent,
    sectionPosition,
    sectionUnreadCount,
    setListFilter,
    shownPeople,
    unreadChats,
    userHiddenAgentList,
    userHiddenSince,
    visiblePinnedKeys,
    visibleSectionIds,
    waitingChats,
  } = createSidebarDataStore({ props, dragActive: () => dragActive(), pointerInList });
  /**
   * The dock of the chat sidebar: each folder at the top of the layout, and "No folder". Each group
   * opens and closes by itself. The other sections keep their own collapse.
   */
  const dockActive = () => props.pages !== undefined;
  /**
   * Nothing drags while a filter is set: a drop places a row among the rows that show, and the rows
   * that the filter hides would lose their place. Moving a chat between sections works in every chat
   * order; reordering inside a section applies only to manual orders outside the dock.
   */
  const layoutDraggable = () => layoutMutable() && !listFiltered();
  const chatsDraggable = () => layoutDraggable();
  const chatServerId = (chatId: string) => props.allMachines?.agentServers.get(chatId)?.serverId ?? null;
  const serverIsMutable = (serverId: string | null) =>
    !props.allMachines
      ? layoutMutable()
      : serverId !== null && (props.allMachines.mutableServerIds?.has(serverId) ?? false);
  const chatMutable = (chatId: string) => layoutMutable() && serverIsMutable(chatServerId(chatId));
  const chatDraggable = (chatId: string) => chatsDraggable() && serverIsMutable(chatServerId(chatId));
  /** The servers of a folder in All machines that take edits now. An edit of the folder goes to each of them. */
  const sectionMutableServers = (sectionId: string) =>
    (props.allMachines?.sectionServers.get(sectionId) ?? []).filter(serverIsMutable);
  const sectionMutable = (sectionId: string) =>
    layoutMutable() && (!props.allMachines || sectionMutableServers(sectionId).length > 0);
  /** Whether this device keeps the places of "No folder", Recent and Settled among the folders. */
  const topOrderMovable = () => dockActive() && props.onTopOrderChange !== undefined;
  const topOrder = createMemo(() =>
    sidebarTopOrder(
      props.topOrder ?? [],
      props.layout.order.filter((id) => customSectionById().has(id) && sectionParent(id) === null),
    ),
  );
  // The chat list knows which of these sections have chats. It gives the answer before a section renders.
  let builtInSectionIsShown = (_sectionId: string) => true;
  const setBuiltInSectionIsShown = (isShown: (sectionId: string) => boolean) => {
    builtInSectionIsShown = isShown;
  };
  const shownTopOrder = () => topOrder().filter((id) => !isSidebarBuiltInSection(id) || builtInSectionIsShown(id));
  const sectionDraggable = (sectionId: string) =>
    isSidebarBuiltInSection(sectionId) && topOrderMovable()
      ? !listFiltered()
      : layoutDraggable() && sectionMutable(sectionId);
  const chatsReorderableInSection = () =>
    layoutDraggable() && !dockActive() && !sidebarChatOrderSortsSections(props.chatOrder);
  const {
    cancelSectionEditor,
    closeDelete,
    confirmDelete,
    confirmSectionDelete,
    deleteError,
    deleteTarget,
    channelDeleteTarget,
    deleting,
    openDelete,
    pending,
    releaseSectionNameInput,
    saveSectionEditor,
    sectionDeleteTarget,
    setSectionNameInput,
    startCreateSection: startCreateSectionEditor,
    startRenameSection,
    updateSectionEditorName,
  } = createSidebarPendingStore({ customSectionById, props });
  /**
   * A new folder has no chats, so a filter hides it and its name editor. Thus a new folder clears the
   * filter first.
   */
  const startCreateSection = (agentId?: string, parentId?: string) => {
    setListFilter(SIDEBAR_NO_LIST_FILTER);
    startCreateSectionEditor(agentId, parentId);
  };
  let agentList: HTMLElement | undefined;

  const dockHolds = (sectionId: string) =>
    dockActive() &&
    (sectionId === SIDEBAR_UNASSIGNED_SECTION_ID ||
      (customSectionById().has(sectionId) && sectionParent(sectionId) === null));
  /** The closed groups of the dock. A group that is not in it is open. */
  const dockClosedGroups = createMemo<ReadonlySet<string>>(
    () =>
      new Set(
        props.collapsedSectionIds
          .filter((id) => id.startsWith(SIDEBAR_DOCK_CLOSED_PREFIX))
          .map((id) => id.slice(SIDEBAR_DOCK_CLOSED_PREFIX.length)),
      ),
  );
  const dockGroupIsOpen = (sectionId: string) => !dockClosedGroups().has(sectionId);
  /** Opens or closes one dock group. The other groups keep their state. */
  const toggleDockGroup = (sectionId: string) => props.onToggleSection(`${SIDEBAR_DOCK_CLOSED_PREFIX}${sectionId}`);
  /** Opens or closes a section. A dock group opens and closes without a change to the other groups. */
  const toggleSection = (sectionId: string) => {
    if (dockHolds(sectionId)) toggleDockGroup(sectionId);
    else props.onToggleSection(sectionId);
  };
  const sectionIsCollapsed = (sectionId: string) =>
    dockHolds(sectionId) ? !dockGroupIsOpen(sectionId) : layoutSectionIsCollapsed(sectionId);

  /** A clock for the times of the list and for a settle that newer activity ends: it ticks once a minute. */
  const [clock, setClock] = createSignal(Date.now());
  const clockTimer = setInterval(() => setClock(Date.now()), 60_000);
  onCleanup(() => clearInterval(clockTimer));
  const foldersSupported = () => props.foldersSupported === true && layoutMutable();
  const sectionFoldersSupported = (sectionId: string) => {
    if (!foldersSupported()) return false;
    if (!props.allMachines) return true;
    const nesting = props.allMachines.foldersSupportedServerIds;
    const servers = sectionMutableServers(sectionId);
    return servers.length > 0 && servers.every((serverId) => nesting?.has(serverId) ?? false);
  };
  /** All machines always has the rules, as its list mixes servers with and without folders in folders. */
  const dragFolders = (sectionId: string) =>
    isSidebarBuiltInSection(sectionId) ||
    sectionFoldersSupported(sectionId) ||
    (props.allMachines && sectionDraggable(sectionId))
      ? { canNest: sectionCanNest, isInside: sectionIsInside, parent: sectionParent }
      : null;

  const dragState = createSidebarDragStateStore({
    canPin: () => !props.allMachines,
    chatKind,
    sectionAcceptsChat,
  });
  dragActive = () => dragState.draggingKind() !== undefined;
  const {
    assignChatSection,
    commitSidebarDrop,
    duplicateSection,
    moveFolderTo,
    movePersonByKeyboard,
    movePinnedItem,
    moveSection,
    sectionSiblingIndex,
  } = createSidebarLayoutActions({
    announce,
    announceError,
    assignedSectionId,
    canPinDraggedSidebarItem: dragState.canPinDraggedSidebarItem,
    chatName,
    chatPinnedItems,
    chatsReorderableInSection,
    dockFolders: dockActive,
    draggedSidebarItem: dragState.draggedSidebarItem,
    filteredChatsBySection,
    layoutMutable,
    orderedPeople,
    personById,
    props,
    sectionCanNest,
    sectionChildren,
    sectionFoldersSupported,
    sectionLabel,
    sectionParent,
    shownTopOrder,
    topOrder: () => (topOrderMovable() ? topOrder() : null),
    visiblePinnedKeys,
    visibleSectionIds,
  });
  const {
    dropSidebarNativeDrag,
    endChatDragging,
    handleListDragLeave,
    sidebarClickIsSuppressed,
    startChatDragging,
    startNativeItemDragging,
    startPersonDragging,
    startSectionDragging,
    stopSidebarDragging,
    updateSidebarNativeDrag,
  } = createSidebarDragEngine({
    assignedSectionId,
    canPinDraggedItem: dragState.canPinDraggedSidebarItem,
    chatKind,
    chatPinnedItems,
    chatsReorderableInSection,
    commitSidebarDrop,
    dockFolders: dockActive,
    dragState,
    filteredChatsBySection,
    getAgentList: () => agentList,
    orderedPeople,
    props,
    scrollFades,
    sectionAcceptsChat,
    folders: dragFolders,
    sectionIsCollapsed,
    toggleSection,
    topOrderMovable,
    visiblePinnedKeys,
    visibleSectionIds: () => (topOrderMovable() ? shownTopOrder() : visibleSectionIds()),
  });

  // `pointerover` also fires when a menu closes and the pointer moves on, which a `pointerleave` on
  // the list does not report. An overlay (a menu, a tooltip, a popover) keeps the current state: one
  // opened from the list holds the row, and one opened elsewhere does not start a hold.
  const trackListPointer = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.pointerType === "touch" || target === null) {
      setPointerInList(false);
      return;
    }
    if (agentList?.contains(target) === true) setPointerInList(true);
    else if (target.closest("[data-popper-positioner], .agent-context-menu") === null) setPointerInList(false);
  };
  // The pointer left the window.
  const releaseListPointer = (event: PointerEvent) => {
    if (event.relatedTarget === null) setPointerInList(false);
  };
  // Another app or a keyboard shortcut took the focus while the pointer did not move.
  const releaseOnBlur = () => setPointerInList(false);
  document.addEventListener("pointerover", trackListPointer);
  document.addEventListener("pointerout", releaseListPointer);
  window.addEventListener("blur", releaseOnBlur);

  onCleanup(() => {
    document.removeEventListener("pointerover", trackListPointer);
    document.removeEventListener("pointerout", releaseListPointer);
    window.removeEventListener("blur", releaseOnBlur);
    stopSidebarDragging();
    scrollFades.stop();
  });

  createEffect(
    () => [
      resolvedPinnedItems(),
      waitingChats(),
      unreadChats(),
      filteredChats(),
      orderedPeople(),
      userHiddenAgentList(),
    ],
    () => {
      scrollFades.remeasure();
    },
  );

  /** The two statements the list's `ref` used to run inline, in the same order. */
  const setAgentListElement = (element: HTMLElement) => {
    agentList = element;
    scrollFades.bind(element);
  };
  /**
   * The chat list scrolls in two places, its top and the open group of its dock, so the drag measures
   * the whole list and the fades follow the top only.
   */
  const setDragListElement = (element: HTMLElement) => {
    agentList = element;
  };

  /**
   * The scope's public surface, and the whole of what a region component may reach for. The drag
   * store's writers are deliberately absent: only the engine may move a drag along.
   */
  return {
    assignChatSection,
    assignedSectionId,
    cancelSectionEditor,
    closeDelete,
    confirmDelete,
    confirmSectionDelete,
    customSectionById,
    deleteError,
    deleteTarget,
    channelDeleteTarget,
    deleting,
    chatDraggable,
    chatIsUnread,
    chatMutable,
    chatPinnedItems,
    chatServerId,
    chatsDraggable,
    clock,
    directThreadByMember,
    dragOffset: dragState.dragOffset,
    dragOverPinnedKey: dragState.dragOverPinnedKey,
    draggedChatId: dragState.draggedChatId,
    draggedPinnedKey: dragState.draggedPinnedKey,
    draggingKind: dragState.draggingKind,
    dockGroupIsOpen,
    dropSidebarNativeDrag,
    duplicateSection,
    emptyPinnedDropVisible: dragState.emptyPinnedDropVisible,
    endChatDragging,
    filterFolders,
    filteredAgents,
    filteredChats,
    filteredChatsBySection,
    foldersSupported,
    handleListDragLeave,
    layoutDraggable,
    layoutMutable,
    listFilter,
    listFilterCount,
    listFiltered,
    movePersonByKeyboard,
    movePinnedItem,
    moveFolderTo,
    moveSection,
    openDelete,
    orderedPeople,
    pending,
    pinnedDropActive: dragState.pinnedDropActive,
    props,
    releaseSectionNameInput,
    reorderAnnouncement,
    resolvedPinnedItems,
    saveSectionEditor,
    scrollFades,
    sectionDeleteTarget,
    sectionAcceptsChat,
    sectionCanNest,
    sectionChatCount,
    sectionChildren,
    sectionDragClasses: dragState.sectionDragClasses,
    sectionDraggable,
    sectionFoldersSupported,
    sectionIsCollapsed,
    sectionLabel,
    sectionMutable,
    sectionParent,
    sectionPosition,
    sectionSiblingIndex,
    sectionUnreadCount,
    setAgentListElement,
    setBuiltInSectionIsShown,
    toggleDockGroup,
    topOrder,
    topOrderMovable,
    setDragListElement,
    setListFilter,
    setSectionNameInput,
    shownPeople,
    sidebarClickIsSuppressed,
    startChatDragging,
    startCreateSection,
    startNativeItemDragging,
    startPersonDragging,
    startRenameSection,
    startSectionDragging,
    stopSidebarDragging,
    toggleSection,
    unreadChats,
    updateSectionEditorName,
    updateSidebarNativeDrag,
    userHiddenAgentList,
    userHiddenSince,
    visibleSectionIds,
    waitingChats,
  };
}

export type SidebarScope = ReturnType<typeof createSidebarScope>;

export const SidebarScopeContext = createContext<SidebarScope>();

export function useSidebarScope(): SidebarScope {
  const scope = useContext(SidebarScopeContext);
  if (!scope) throw new Error("Sidebar scope is unavailable outside Sidebar.");
  return scope;
}
