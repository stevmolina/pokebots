/**
 * What a group heading of the chat list shows: the shared small uppercase label with the count beside
 * the name, and a small chevron that shows on hover and keyboard focus. While the group is closed and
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

export function SidebarDockHeadContent(headProps: SidebarDockHeadProps) {
  const { t, format } = useText();
  return (
    <>
      <span
        class="sidebar-dock-label ui-group-label"
        data-unread={!headProps.open && headProps.unread ? "" : undefined}
      >
        <span class="sidebar-dock-name">{headProps.name}</span>
        <span class="sidebar-dock-count ui-group-label-count">{format.number(headProps.count)}</span>
      </span>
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
