/**
 * What a group heading of the chat list shows: the shared small uppercase label with the count beside
 * the name, a blue dot while the group is closed and holds an unread chat, and a small chevron that
 * shows only on hover and keyboard focus. The caller owns the button, so a folder heading keeps the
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
  /**
   * The machine of a folder, as muted text after the count. The list gives it only when the folders on
   * screen come from more than one machine.
   */
  server?: { name: string } | undefined;
}

export function SidebarDockHeadContent(headProps: SidebarDockHeadProps) {
  const { t, format } = useText();
  return (
    <>
      <span class="sidebar-dock-label ui-group-label">
        <span class="sidebar-dock-name">{headProps.name}</span>
        <span class="sidebar-dock-count ui-group-label-count">{format.number(headProps.count)}</span>
        <Show when={headProps.server}>
          {(server) => (
            <span class="sidebar-dock-machine" dir="auto">
              {server().name}
            </span>
          )}
        </Show>
      </span>
      <Show when={!headProps.open && headProps.unread}>
        <span class="sidebar-dock-unread" aria-hidden="true" />
        <span class="sr-only">{t("sidebar.chat.unread")}</span>
      </Show>
      <ChevronRight
        class={`sidebar-dock-chevron${headProps.open ? " sidebar-dock-chevron-open" : ""}`}
        aria-hidden="true"
      />
    </>
  );
}
