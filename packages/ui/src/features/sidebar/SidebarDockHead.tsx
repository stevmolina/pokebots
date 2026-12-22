/**
 * What a group heading of the chat list shows: the shared small uppercase label with the count beside
 * the name, and a small chevron. The chevron of a folder shows on hover and keyboard focus. While the group is closed and
 * holds an unread chat, the label has the primary text color and a semibold weight, as an unread title. The caller owns the button, so a folder heading keeps the
 * menu and the drag of its section.
 */

import { ChevronRight } from "@pokebots/ui";
import { Show } from "solid-js";
import { useText } from "../../text";

export interface SidebarDockHeadProps {
  name: string;
  count: number;
  open: boolean;
  /** A chat in the group, or in a folder in it, has a reply that the user did not read. */
  unread: boolean;
}

/** The label of a group: its name with the count beside it. */
export function SidebarDockLabel(labelProps: { name: string; count: number; unread?: boolean | undefined }) {
  const { format } = useText();
  return (
    <span class="sidebar-dock-label ui-group-label" data-unread={labelProps.unread ? "" : undefined}>
      <span class="sidebar-dock-name">{labelProps.name}</span>
      <span class="sidebar-dock-count ui-group-label-count">{format.number(labelProps.count)}</span>
    </span>
  );
}

export function SidebarDockHeadContent(headProps: SidebarDockHeadProps) {
  const { t } = useText();
  return (
    <>
      <SidebarDockLabel name={headProps.name} count={headProps.count} unread={!headProps.open && headProps.unread} />
      <Show when={!headProps.open && headProps.unread}>
        <span class="sr-only">{t("sidebar.chat.unread")}</span>
      </Show>
      <ChevronRight
        class={`sidebar-dock-chevron${headProps.open ? " sidebar-dock-chevron-open" : ""}`}
        aria-hidden="true"
      />
    </>
  );
}
