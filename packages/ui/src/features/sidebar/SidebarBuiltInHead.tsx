/**
 * The heading of a section that the app makes: "No folder" and the chat sections. It looks like a folder
 * heading. With a `sectionId` that the user can move, it is also the drag handle of the section, and its
 * menu has Move up and Move down. These sections cannot be renamed, deleted or put in a folder.
 */

import { ArrowDown, ArrowUp, Button, buttonVariants, ContextMenu } from "@pokebots/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { SidebarDockHeadContent, type SidebarDockHeadProps } from "./SidebarDockHead";
import { useSidebarScope } from "./sidebar-scope";

export function SidebarBuiltInHead(
  headProps: SidebarDockHeadProps & { sectionId?: string | undefined; bodyId: string; onToggle: () => void },
) {
  const {
    moveSection,
    props,
    sectionDraggable,
    sectionSiblingIndex,
    sidebarClickIsSuppressed,
    startSectionDragging,
    stopSidebarDragging,
    topOrderMovable,
  } = useSidebarScope();
  const { t } = useText();
  const content = () => (
    <SidebarDockHeadContent
      name={headProps.name}
      count={headProps.count}
      open={headProps.open}
      unread={headProps.unread}
    />
  );
  const movableId = () => (topOrderMovable() ? headProps.sectionId : undefined);
  return (
    <Show
      when={movableId()}
      fallback={
        <Button
          variant="ghost"
          type="button"
          class="sidebar-section-toggle sidebar-dock-head"
          aria-expanded={headProps.open ? "true" : "false"}
          aria-controls={headProps.bodyId}
          onClick={() => headProps.onToggle()}
        >
          {content()}
        </Button>
      }
    >
      {(sectionId) => {
        const sibling = () => sectionSiblingIndex(sectionId());
        const draggable = () => sectionDraggable(sectionId()) && !props.compact;
        return (
          <ContextMenu.Root modal={false}>
            <ContextMenu.Trigger
              as="button"
              type="button"
              class={buttonVariants({
                variant: "ghost",
                class: "sidebar-section-toggle sidebar-section-drag-handle sidebar-dock-head",
              })}
              draggable={draggable() ? "true" : "false"}
              aria-expanded={headProps.open ? "true" : "false"}
              aria-controls={headProps.bodyId}
              data-cuelume-open={headProps.open ? undefined : ""}
              data-cuelume-close={headProps.open ? "" : undefined}
              data-cuelume-emphasis="subtle"
              onClick={(event: MouseEvent) => {
                if (!sidebarClickIsSuppressed(event)) headProps.onToggle();
              }}
              onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) => {
                if (draggable()) startSectionDragging(event, sectionId());
                else event.preventDefault();
              }}
              onDragEnd={stopSidebarDragging}
            >
              {content()}
            </ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.section.actions")}>
                <ContextMenu.Item
                  disabled={!draggable() || sibling().index <= 0}
                  onSelect={() => moveSection(sectionId(), "up")}
                >
                  <ArrowUp class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.section.moveUp")}</span>
                </ContextMenu.Item>
                <ContextMenu.Item
                  disabled={!draggable() || sibling().index < 0 || sibling().index >= sibling().total - 1}
                  onSelect={() => moveSection(sectionId(), "down")}
                >
                  <ArrowDown class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.section.moveDown")}</span>
                </ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        );
      }}
    </Show>
  );
}
