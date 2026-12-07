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
import {
  parseSidebarSnooze,
  SIDEBAR_DOCK_FOLDERS_VIEW_ID,
  SIDEBAR_DOCK_NONE_ID,
  SIDEBAR_DOCK_OPEN_PREFIX,
  SIDEBAR_DOCK_WORKING_ID,
  type SidebarChatListView,
  type SidebarProps,
  sidebarChatOrderSortsSections,
  sidebarSnoozeMarker,
  sidebarSnoozes,
} from "./sidebar-types";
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
  /** The agents whose side threads show under their rows. Only this window keeps them. */
  const [threadsOpenIds, setThreadsOpenIds] = createSignal<ReadonlySet<string>>(new Set());
  const agentThreadsOpen = (agentId: string) => threadsOpenIds().has(agentId);
  const toggleAgentThreads = (agentId: string) =>
    setThreadsOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(agentId)) next.add(agentId);
      return next;
    });
  /** Shows the sessions of an agent under its row. A row that is open stays open. */
  const openAgentThreads = (agentId: string) =>
    setThreadsOpenIds((current) => (current.has(agentId) ? current : new Set(current).add(agentId)));
  /** The bots of the tree whose sessions are hidden. Bots show their sessions until the user hides them. */
  const [treeThreadsCollapsedIds, setTreeThreadsCollapsedIds] = createSignal<ReadonlySet<string>>(new Set());
  const agentTreeThreadsOpen = (agentId: string) => !treeThreadsCollapsedIds().has(agentId);
  const toggleAgentTreeThreads = (agentId: string) =>
    setTreeThreadsCollapsedIds((current) => {
      const next = new Set(current);
      if (!next.delete(agentId)) next.add(agentId);
      return next;
    });
  /** Shows the sessions of a bot of the tree. A bot that shows them keeps them. */
  const openAgentTreeThreads = (agentId: string) =>
    setTreeThreadsCollapsedIds((current) => {
      if (!current.has(agentId)) return current;
      const next = new Set(current);
      next.delete(agentId);
      return next;
    });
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
   * Nothing drags while a filter is set: a drop places a row among the rows that show, and the rows
   * that the filter hides would lose their place. A chat drags only in the manual orders, because
   * "Recent activity" and "Unread first" sort each section.
   */
  const layoutDraggable = () => layoutMutable() && !listFiltered();
  const chatsDraggable = () => layoutDraggable() && !sidebarChatOrderSortsSections(props.chatOrder);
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
    // Only the "Folders" view of the chat list shows folders, so the new folder's name editor shows there.
    if (props.pages !== undefined) setChatListView("folders");
    startCreateSectionEditor(agentId, parentId);
  };
  let agentList: HTMLElement | undefined;

  /**
   * The dock of the chat sidebar: "Working", each folder at the top of the layout, and "Settled" (the
   * chats in no folder). Each group opens and closes by itself. The other sections keep their own collapse.
   */
  const dockActive = () => props.pages !== undefined;
  const dockHolds = (sectionId: string) =>
    dockActive() &&
    (sectionId === SIDEBAR_DOCK_WORKING_ID ||
      sectionId === SIDEBAR_UNASSIGNED_SECTION_ID ||
      (customSectionById().has(sectionId) && sectionParent(sectionId) === null));
  const dockMarker = (sectionId: string) =>
    sectionId === SIDEBAR_DOCK_NONE_ID || sectionId.startsWith(SIDEBAR_DOCK_OPEN_PREFIX);
  /** The open groups of the dock, empty when the user closed all of them. "Working" by default. */
  const dockOpenGroups = createMemo<readonly string[]>(() => {
    const markers = props.collapsedSectionIds.filter(dockMarker);
    if (markers.length === 0) return [SIDEBAR_DOCK_WORKING_ID];
    return markers
      .filter((marker) => marker !== SIDEBAR_DOCK_NONE_ID)
      .map((marker) => marker.slice(SIDEBAR_DOCK_OPEN_PREFIX.length));
  });
  /** Saves the open groups as the dock markers. Each toggle reads the saved set again, so the calls compose. */
  function setDockOpenGroups(groupIds: readonly string[]): void {
    const wanted = new Set(
      groupIds.length === 0 ? [SIDEBAR_DOCK_NONE_ID] : groupIds.map((id) => `${SIDEBAR_DOCK_OPEN_PREFIX}${id}`),
    );
    const saved = new Set(props.collapsedSectionIds.filter(dockMarker));
    for (const marker of saved) if (!wanted.has(marker)) props.onToggleSection(marker);
    for (const marker of wanted) if (!saved.has(marker)) props.onToggleSection(marker);
  }
  /** Opens or closes a section. A dock group opens and closes without a change to the other groups. */
  const toggleSection = (sectionId: string) => {
    if (!dockHolds(sectionId)) {
      props.onToggleSection(sectionId);
      return;
    }
    const open = dockOpenGroups();
    setDockOpenGroups(open.includes(sectionId) ? open.filter((id) => id !== sectionId) : [...open, sectionId]);
  };
  const sectionIsCollapsed = (sectionId: string) =>
    dockHolds(sectionId) ? !dockOpenGroups().includes(sectionId) : layoutSectionIsCollapsed(sectionId);

  /** The view of the chat list: "Active" by state, or "Folders". It is saved with the collapsed sections. */
  const chatListView = (): SidebarChatListView =>
    props.collapsedSectionIds.includes(SIDEBAR_DOCK_FOLDERS_VIEW_ID) ? "folders" : "active";
  const setChatListView = (view: SidebarChatListView) => {
    if (chatListView() !== view) props.onToggleSection(SIDEBAR_DOCK_FOLDERS_VIEW_ID);
  };
  /** A clock for the snoozes: a snooze ends by itself, so the list reads the time again once a minute. */
  const [snoozeClock, setSnoozeClock] = createSignal(Date.now());
  const snoozeTimer = setInterval(() => setSnoozeClock(Date.now()), 60_000);
  onCleanup(() => clearInterval(snoozeTimer));
  /** The snoozed agents that have not woken up, as agent id to end time. */
  const snoozedAgents = createMemo(() => sidebarSnoozes(props.collapsedSectionIds, snoozeClock()));
  /** Removes the snooze markers of one agent, and every marker that ran out. */
  const clearSnoozeMarkers = (agentId: string | undefined) => {
    const now = Date.now();
    for (const id of props.collapsedSectionIds) {
      const parsed = parseSidebarSnooze(id);
      if (parsed && (parsed.agentId === agentId || parsed.until <= now)) props.onToggleSection(id);
    }
  };
  const snoozeAgent = (agentId: string, until: number) => {
    clearSnoozeMarkers(agentId);
    props.onToggleSection(sidebarSnoozeMarker(agentId, until));
    setSnoozeClock(Date.now());
  };
  const unsnoozeAgent = (agentId: string) => {
    clearSnoozeMarkers(agentId);
    setSnoozeClock(Date.now());
  };
  const foldersSupported = () => props.foldersSupported === true && layoutMutable();
  const dragFolders = () =>
    foldersSupported() ? { canNest: sectionCanNest, isInside: sectionIsInside, parent: sectionParent } : null;

  const dragState = createSidebarDragStateStore({ chatKind, sectionAcceptsChat });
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
    dockFolders: dockActive,
    draggedSidebarItem: dragState.draggedSidebarItem,
    filteredChatsBySection,
    foldersSupported,
    layoutMutable,
    orderedPeople,
    personById,
    props,
    sectionCanNest,
    sectionChildren,
    sectionLabel,
    sectionParent,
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
    visiblePinnedKeys,
    visibleSectionIds,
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
    agentThreadsOpen,
    agentTreeThreadsOpen,
    openAgentThreads,
    openAgentTreeThreads,
    toggleAgentTreeThreads,
    assignChatSection,
    cancelSectionEditor,
    closeDelete,
    confirmDelete,
    confirmSectionDelete,
    customSectionById,
    deleteError,
    deleteTarget,
    channelDeleteTarget,
    deleting,
    chatIsUnread,
    chatListView,
    chatPinnedItems,
    chatsDraggable,
    setChatListView,
    snoozeAgent,
    snoozedAgents,
    snoozeClock,
    unsnoozeAgent,
    directThreadByMember,
    dragOffset: dragState.dragOffset,
    dragOverPinnedKey: dragState.dragOverPinnedKey,
    draggedChatId: dragState.draggedChatId,
    draggedPinnedKey: dragState.draggedPinnedKey,
    draggingKind: dragState.draggingKind,
    dockOpenGroups,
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
    sectionCanNest,
    sectionChatCount,
    sectionChildren,
    sectionDragClasses: dragState.sectionDragClasses,
    sectionIsCollapsed,
    sectionLabel,
    sectionParent,
    sectionPosition,
    sectionSiblingIndex,
    sectionUnreadCount,
    setAgentListElement,
    setDockOpenGroups,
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
    toggleAgentThreads,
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
