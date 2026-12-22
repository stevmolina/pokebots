/**
 * Every sidebar change that leaves the component: `onMutateLayout`, `onPin`, `onUnpin`,
 * `onReorderPinned` and `onReorderPeople`, each paired with what it announces. Gathered here so the
 * list of things the sidebar can ask its host to do is one file, reachable from the drag engine,
 * from the context menus and from the keyboard reorder shortcuts alike.
 */

import {
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutAction,
  type TeamPresenceMember,
} from "@pokebots/contracts/ipc";
import { currentText } from "../../../text";
import { teamMemberName } from "../../team/TeamPersonAvatar";
import type {
  ChatDropTarget,
  PersonDropTarget,
  SectionDropTarget,
  SidebarDragSource,
  SidebarDropTarget,
} from "../sidebar-drag-model";
import { type SidebarPinnedItem, sidebarPinnedItemKey } from "../sidebar-pins";
import { isSidebarBuiltInSection } from "../sidebar-top-order";
import { type SidebarChatItem, type SidebarProps, sidebarChatOrderSortsSections } from "../sidebar-types";

export function createSidebarLayoutActions(deps: {
  chatPinnedItems: () => SidebarPinnedItem[];
  announce: (message: string) => void;
  announceError: (cause: unknown) => void;
  assignedSectionId: (chatId: string) => string;
  canPinDraggedSidebarItem: () => boolean;
  chatsReorderableInSection: () => boolean;
  chatName: (chatId: string) => string;
  draggedSidebarItem: () => SidebarPinnedItem | null;
  /**
   * The chat sidebar shows its folders in a dock, with People and the chats in no folder after them
   * whatever their place in the layout. Its folder moves then step over those two sections.
   */
  dockFolders: () => boolean;
  filteredChatsBySection: () => Map<string, SidebarChatItem[]>;
  layoutMutable: () => boolean;
  orderedPeople: () => TeamPresenceMember[];
  personById: () => Map<string, TeamPresenceMember>;
  props: SidebarProps;
  sectionCanNest: (sectionId: string, parentId: string | null) => boolean;
  sectionChildren: (parentId: string | null) => string[];
  /** Whether the server of `sectionId` keeps folders in folders, so a folder moves with `nest`. */
  sectionFoldersSupported: (sectionId: string) => boolean;
  sectionLabel: (sectionId: string) => string;
  sectionParent: (sectionId: string) => string | null;
  /** The top folders, "No folder", Recent and Settled in view order, or null when only folders move. */
  topOrder: () => string[] | null;
  /** The sections of `topOrder` that are on the screen. */
  shownTopOrder: () => string[];
  visiblePinnedKeys: () => string[];
  visibleSectionIds: () => string[];
}) {
  const {
    announce,
    announceError,
    assignedSectionId,
    canPinDraggedSidebarItem,
    chatName,
    chatPinnedItems,
    draggedSidebarItem,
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
    topOrder,
    visiblePinnedKeys,
    visibleSectionIds,
  } = deps;
  const { t } = currentText();

  /** The sections that a move steps between: in the dock and in All machines, the folders only. */
  const movable = (sectionIds: string[]) =>
    deps.dockFolders() || props.allMachines
      ? sectionIds.filter((id) => id !== SIDEBAR_UNASSIGNED_SECTION_ID && id !== SIDEBAR_PEOPLE_SECTION_ID)
      : sectionIds;

  /** Whether a section moves with `nest`. In All machines it always does: the caller fits it to the server. */
  const movesByNest = (sectionId: string) => props.allMachines !== undefined || sectionFoldersSupported(sectionId);

  /** The folders next to this one, in its parent or at the top, and its index among them. */
  function sectionSiblingIndex(sectionId: string): { index: number; total: number } {
    if (topOrder()?.includes(sectionId)) {
      const shown = shownTopOrder();
      return { index: shown.indexOf(sectionId), total: shown.length };
    }
    const siblings = movable(movesByNest(sectionId) ? sectionChildren(sectionParent(sectionId)) : visibleSectionIds());
    return { index: siblings.indexOf(sectionId), total: siblings.length };
  }

  function announcePosition(sectionId: string, siblings: string[]): void {
    announce(
      t("sidebar.announce.movedToPosition", {
        name: sectionLabel(sectionId),
        position: siblings.indexOf(sectionId) + 1,
        total: siblings.length,
      }),
    );
  }

  /** Puts a folder with its folders in `parentId` (null: the top), before `beforeSectionId` or last. */
  function nestSection(
    sectionId: string,
    parentId: string | null,
    beforeSectionId: string | null,
    onMoved = () => announcePosition(sectionId, movable(sectionChildren(parentId))),
  ): void {
    if (!sectionCanNest(sectionId, parentId)) return;
    void props.onMutateLayout({ type: "nest", sectionId, parentId, beforeSectionId }).then(onMoved, announceError);
  }

  /**
   * Puts a section beside another one at the top of the list. The server gets an edit only when the order
   * of the folders changes. The device saves its order after the server accepts that edit.
   */
  function placeTopSection(sectionId: string, target: SectionDropTarget, before: readonly string[]): void {
    const order = before.filter((id) => id !== sectionId);
    const index = order.indexOf(target.sectionId);
    if (index < 0) return;
    order.splice(index + (target.placement === "after" ? 1 : 0), 0, sectionId);
    const save = () => {
      props.onTopOrderChange?.(order);
      const shown = new Set([...shownTopOrder(), sectionId]);
      announcePosition(
        sectionId,
        order.filter((id) => shown.has(id)),
      );
    };
    const folders = order.filter((id) => !isSidebarBuiltInSection(id));
    const foldersBefore = before.filter((id) => !isSidebarBuiltInSection(id));
    const place = folders.indexOf(sectionId);
    if (place < 0 || folders.join("\n") === foldersBefore.join("\n")) {
      save();
      return;
    }
    const next = folders[place + 1];
    const previous = folders[place - 1];
    if (next !== undefined) moveFolderBeside(sectionId, { sectionId: next, placement: "before" }, save);
    else if (previous !== undefined) moveFolderBeside(sectionId, { sectionId: previous, placement: "after" }, save);
  }

  /** The folder menu's "Move to": the end of another folder, or of the top of the list. */
  function moveFolderTo(sectionId: string, parentId: string | null): void {
    if (sectionParent(sectionId) === parentId) return;
    nestSection(sectionId, parentId, null);
  }

  function moveSection(sectionId: string, direction: "up" | "down"): void {
    const top = topOrder();
    if (top?.includes(sectionId)) {
      const shown = shownTopOrder();
      const neighbour = shown[shown.indexOf(sectionId) + (direction === "up" ? -1 : 1)];
      if (!neighbour) return;
      placeTopSection(sectionId, { sectionId: neighbour, placement: direction === "up" ? "before" : "after" }, top);
      return;
    }
    if (movesByNest(sectionId)) {
      const parentId = sectionParent(sectionId);
      const siblings = movable(sectionChildren(parentId));
      const index = siblings.indexOf(sectionId);
      if (index < 0) return;
      if (direction === "up") {
        const before = siblings[index - 1];
        if (before) nestSection(sectionId, parentId, before);
      } else if (index + 1 < siblings.length) {
        nestSection(sectionId, parentId, siblings[index + 2] ?? null);
      }
      return;
    }
    const visibleOrder = movable(visibleSectionIds());
    const index = visibleOrder.indexOf(sectionId);
    const targetSectionId = visibleOrder[index + (direction === "up" ? -1 : 1)];
    const serverOrder = props.layout.order;
    const rawIndex = serverOrder.indexOf(sectionId);
    const rawTargetIndex = targetSectionId ? serverOrder.indexOf(targetSectionId) : -1;
    if (index < 0 || rawIndex < 0 || rawTargetIndex < 0) return;
    const steps = Math.abs(rawTargetIndex - rawIndex);
    void props.onMutateLayout({ type: "move", sectionId, direction, steps }).catch(announceError);
  }

  /** The host reports a failed copy itself; the live region only needs to hear that it failed. */
  function duplicateSection(sectionId: string): void {
    void props.onDuplicateSection?.(sectionId).catch(announceError);
  }

  /**
   * Moves one chat into a section, or out of every section when `sectionId` is null. The action
   * keeps its released `agentId` field name; a channel id travels in it the same way.
   */
  function assignChatSection(chatId: string, sectionId: string | null): void {
    void props.onMutateLayout({ type: "assign", agentId: chatId, sectionId }).catch(announceError);
  }

  /** The ids a section shows, in order, without the chat that is being dragged out of it. */
  function sectionChatIdsWithout(sectionId: string, chatId: string): string[] {
    return (filteredChatsBySection().get(sectionId) ?? [])
      .map((item) => item.id)
      .filter((candidate) => candidate !== chatId);
  }

  function reorderDraggedPerson(sourceMemberId: string, target: PersonDropTarget): void {
    const memberIds = orderedPeople()
      .map((member) => member.id)
      .filter((memberId) => memberId !== sourceMemberId);
    const targetIndex = memberIds.indexOf(target.memberId);
    if (targetIndex < 0) return;
    memberIds.splice(targetIndex + (target.placement === "after" ? 1 : 0), 0, sourceMemberId);
    props.onReorderPeople(memberIds);
    const position = memberIds.indexOf(sourceMemberId) + 1;
    const member = personById().get(sourceMemberId);
    announce(
      t("sidebar.announce.movedToPosition", {
        name: member ? teamMemberName(member) : t("sidebar.announce.personFallback"),
        position,
        total: memberIds.length,
      }),
    );
  }

  function movePersonByKeyboard(memberId: string, direction: -1 | 1): void {
    const visibleMemberIds = orderedPeople().map((member) => member.id);
    const index = visibleMemberIds.indexOf(memberId);
    const targetMemberId = visibleMemberIds[index + direction];
    if (index < 0 || !targetMemberId) return;
    reorderDraggedPerson(memberId, {
      memberId: targetMemberId,
      placement: direction < 0 ? "before" : "after",
    });
  }

  function moveDraggedChat(chatId: string, target: ChatDropTarget): void {
    const action = moveChatAction(chatId, target);
    if (!action) return;
    void props
      .onMutateLayout(action)
      .then(
        () =>
          announce(t("sidebar.announce.movedIn", { name: chatName(chatId), section: sectionLabel(target.sectionId) })),
        announceError,
      );
  }

  function reorderDraggedSection(sourceSectionId: string, target: SectionDropTarget): void {
    if (sourceSectionId === target.sectionId) return;
    const top = topOrder();
    if (top?.includes(target.sectionId)) placeTopSection(sourceSectionId, target, top);
    else moveFolderBeside(sourceSectionId, target);
  }

  function moveFolderBeside(sourceSectionId: string, target: SectionDropTarget, onMoved?: () => void): void {
    if (movesByNest(sourceSectionId)) {
      const parentId = sectionParent(target.sectionId);
      const siblings = movable(sectionChildren(parentId)).filter((sectionId) => sectionId !== sourceSectionId);
      const index = siblings.indexOf(target.sectionId);
      if (index < 0) return;
      nestSection(
        sourceSectionId,
        parentId,
        target.placement === "before" ? target.sectionId : (siblings[index + 1] ?? null),
        onMoved,
      );
      return;
    }
    const serverOrder = props.layout.order;
    const sourceIndex = serverOrder.indexOf(sourceSectionId);
    if (sourceIndex < 0) return;
    const orderWithoutSource = serverOrder.filter((sectionId) => sectionId !== sourceSectionId);
    const targetIndex = orderWithoutSource.indexOf(target.sectionId);
    if (targetIndex < 0) return;
    const insertionIndex = targetIndex + (target.placement === "after" ? 1 : 0);
    const steps = Math.abs(insertionIndex - sourceIndex);
    if (steps === 0) return;
    const direction = insertionIndex < sourceIndex ? "up" : "down";

    const visibleOrder = movable(visibleSectionIds()).filter((sectionId) => sectionId !== sourceSectionId);
    const visibleTargetIndex = visibleOrder.indexOf(target.sectionId);
    const visibleInsertionIndex = visibleTargetIndex + (target.placement === "after" ? 1 : 0);
    const announceMove = () =>
      announce(
        t("sidebar.announce.movedToPosition", {
          name: sectionLabel(sourceSectionId),
          position: visibleInsertionIndex + 1,
          total: visibleOrder.length + 1,
        }),
      );
    void props
      .onMutateLayout({ type: "move", sectionId: sourceSectionId, direction, steps })
      .then(onMoved ?? announceMove, announceError);
  }

  function pinDraggedSidebarItem(): boolean {
    const item = draggedSidebarItem();
    if (!item || !canPinDraggedSidebarItem()) return false;
    props.onPin(item);
    announce(t("sidebar.announce.pinned", { name: chatName(item.id) }));
    return true;
  }

  function moveChatAction(chatId: string, target: ChatDropTarget): SidebarLayoutAction | null {
    // The dock and sorted orders show rows by activity, not in the saved order. A drop there only
    // moves the chat to another section; dropping in the same section does nothing.
    if (!deps.chatsReorderableInSection() || sidebarChatOrderSortsSections(props.chatOrder)) {
      return assignedSectionId(chatId) === target.sectionId ? null : appendChatAction(chatId, target.sectionId);
    }
    const idsWithoutSource = sectionChatIdsWithout(target.sectionId, chatId);
    const targetIndex = idsWithoutSource.indexOf(target.chatId);
    if (targetIndex < 0) {
      return assignedSectionId(chatId) === target.sectionId ? null : appendChatAction(chatId, target.sectionId);
    }
    return {
      type: "move-agent",
      agentId: chatId,
      sectionId: target.sectionId === SIDEBAR_UNASSIGNED_SECTION_ID ? null : target.sectionId,
      beforeAgentId: target.placement === "before" ? target.chatId : (idsWithoutSource[targetIndex + 1] ?? null),
    };
  }

  function appendChatAction(chatId: string, sectionId: string): SidebarLayoutAction {
    return {
      type: "move-agent",
      agentId: chatId,
      sectionId: sectionId === SIDEBAR_UNASSIGNED_SECTION_ID ? null : sectionId,
      beforeAgentId: null,
    };
  }

  /** The pin a dragged tile stands for, found by the key the tile carries. */
  function pinnedRef(key: string): SidebarPinnedItem | undefined {
    return chatPinnedItems().find((item) => sidebarPinnedItemKey(item) === key);
  }

  async function commitPinnedChatDrop(
    source: Extract<SidebarDragSource, { kind: "pinned" }>,
    target: SidebarDropTarget | null,
  ) {
    if (target && target.kind !== "pinned" && !layoutMutable()) {
      announce(t("sidebar.section.layoutUnsupported"));
      return;
    }
    let action: SidebarLayoutAction | null = null;
    let sectionId = assignedSectionId(source.id);
    if (target?.kind === "chat") {
      action = moveChatAction(source.id, target.target);
      sectionId = target.target.sectionId;
    } else if (target?.kind === "section") {
      sectionId = target.sectionId;
      if (assignedSectionId(source.id) !== target.sectionId) action = appendChatAction(source.id, target.sectionId);
    }
    const ref = pinnedRef(source.key);
    if (!ref) return;
    try {
      if (action) await props.onMutateLayout(action);
      props.onUnpin(ref);
      announce(t("sidebar.announce.movedTo", { name: chatName(source.id), section: sectionLabel(sectionId) }));
    } catch (error) {
      announceError(error);
    }
  }

  /**
   * The one signature that takes its source as a parameter. Everything below decides where a drag
   * lands, and the engine holds the only source that is current in this tick - reading it back off
   * the drag store would be one flush stale, and would land the drag in the previous target.
   */
  function commitSidebarDrop(source: SidebarDragSource, target: SidebarDropTarget | null): void {
    if ("origin" in source && source.origin === "pinned") {
      if (target?.kind === "pinned") {
        if (target.key) reorderPinnedItem(source.key, target.key);
      } else {
        void commitPinnedChatDrop(source, target);
      }
      return;
    }

    if (source.kind === "chat") {
      if (target?.kind === "pinned") pinDraggedSidebarItem();
      else if (target?.kind === "chat") moveDraggedChat(source.id, target.target);
      else if (target?.kind === "section") {
        if (assignedSectionId(source.id) === target.sectionId) return;
        void props
          .onMutateLayout(appendChatAction(source.id, target.sectionId))
          .then(
            () =>
              announce(
                t("sidebar.announce.movedTo", { name: chatName(source.id), section: sectionLabel(target.sectionId) }),
              ),
            announceError,
          );
      }
      return;
    }

    if (source.kind === "person") {
      if (target?.kind === "person") reorderDraggedPerson(source.id, target.target);
      return;
    }

    if (target?.kind === "section-order") reorderDraggedSection(source.id, target.target);
    else if (target?.kind === "section-into") nestSection(source.id, target.sectionId, null);
  }

  function reorderPinnedItem(sourceKey: string, targetKey: string): void {
    if (sourceKey === targetKey) return;
    const items = [...chatPinnedItems()];
    const sourceIndex = items.findIndex((item) => sidebarPinnedItemKey(item) === sourceKey);
    const targetIndex = items.findIndex((item) => sidebarPinnedItemKey(item) === targetKey);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const [source] = items.splice(sourceIndex, 1);
    if (!source) return;
    items.splice(targetIndex, 0, source);
    props.onReorderPinned(items);
    const position = visiblePinnedKeys().indexOf(targetKey) + 1;
    announce(t("sidebar.announce.movedPinned", { position, total: visiblePinnedKeys().length }));
  }

  function movePinnedItem(key: string, direction: -1 | 1): void {
    const keys = visiblePinnedKeys();
    const index = keys.indexOf(key);
    const targetKey = keys[index + direction];
    if (index < 0 || targetKey === undefined) return;
    reorderPinnedItem(key, targetKey);
  }

  return {
    assignChatSection,
    commitSidebarDrop,
    duplicateSection,
    moveDraggedChat,
    moveFolderTo,
    movePersonByKeyboard,
    movePinnedItem,
    moveSection,
    pinDraggedSidebarItem,
    reorderDraggedPerson,
    reorderDraggedSection,
    reorderPinnedItem,
    sectionSiblingIndex,
  };
}
