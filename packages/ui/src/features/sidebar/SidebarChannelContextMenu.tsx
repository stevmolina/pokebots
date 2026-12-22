/** The right-click menu on a channel, in the pinned strip and in a section alike. */

import type { ChannelSummary } from "@pokebots/contracts/ipc";
import { canLeaveSharedRoom } from "@pokebots/contracts/shared-rooms";
import { ContextMenu, Hash, Link2, LogOut, Pin, PinOff, RotateCcw } from "@pokebots/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { DeleteIcon, EditIcon } from "./SidebarIcons";
import { SidebarMoveToSubmenu } from "./SidebarMoveToSubmenu";
import type { SidebarPinnedItem } from "./sidebar-pins";
import { useSidebarScope } from "./sidebar-scope";

export function SidebarChannelContextMenu(menuProps: { channel: ChannelSummary; pinned: boolean }) {
  const { openDelete, props } = useSidebarScope();
  const { t } = useText();
  const ref = (): SidebarPinnedItem => ({ kind: "channel", id: menuProps.channel.id });
  const canLeave = () => menuProps.channel.room !== undefined && canLeaveSharedRoom(menuProps.channel.room);
  return (
    <ContextMenu.Portal>
      <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.channelMenu.label")}>
        <Show when={props.onCreateChannel}>
          <ContextMenu.Item onSelect={() => props.onCreateChannel?.()}>
            <Hash class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("sidebar.new.channel")}</span>
          </ContextMenu.Item>
        </Show>
        {/* The "All machines" view keeps no pins. */}
        <Show when={!props.allMachines}>
          <ContextMenu.Item
            data-cuelume-tap="toggle"
            onSelect={() => (menuProps.pinned ? props.onUnpin(ref()) : props.onPin(ref()))}
          >
            <Show when={menuProps.pinned} fallback={<Pin class="agent-context-icon size-4" aria-hidden="true" />}>
              <PinOff class="agent-context-icon size-4" aria-hidden="true" />
            </Show>
            <span>{menuProps.pinned ? t("sidebar.unpin") : t("sidebar.pin")}</span>
          </ContextMenu.Item>
        </Show>
        <SidebarMoveToSubmenu chatId={menuProps.channel.id} />
        <ContextMenu.Item onSelect={() => props.onEditChannel?.(menuProps.channel.id)}>
          <EditIcon />
          <span>{t("sidebar.channelMenu.edit")}</span>
        </ContextMenu.Item>
        <Show when={props.onCopyChannelLink}>
          {(copyLink) => (
            <ContextMenu.Item onSelect={() => copyLink()(menuProps.channel.id)}>
              <Link2 class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("plugin.copyLink")}</span>
            </ContextMenu.Item>
          )}
        </Show>
        <Show when={canLeave() && props.sharedRooms}>
          {(rooms) => (
            <>
              <ContextMenu.Separator />
              <ContextMenu.Item
                class="ui-action-menu-danger agent-context-danger"
                onSelect={() => rooms().onLeave(menuProps.channel.id)}
              >
                <LogOut class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sharedRooms.leave")}</span>
              </ContextMenu.Item>
            </>
          )}
        </Show>
        <Show when={!menuProps.channel.room && props.onDeleteChannel}>
          <ContextMenu.Separator />
          {/* The host refuses to delete a channel while a task runs there: the user stops it first. */}
          <ContextMenu.Item
            class="ui-action-menu-danger agent-context-danger"
            disabled={menuProps.channel.activeTasks > 0}
            onSelect={() => openDelete("channel", menuProps.channel.id)}
          >
            <DeleteIcon />
            <span>{t("sidebar.channelMenu.delete")}</span>
          </ContextMenu.Item>
        </Show>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}

/** The right-click menu on a row in Deleted channels. */
export function SidebarDeletedChannelContextMenu(menuProps: { channel: ChannelSummary }) {
  const { props } = useSidebarScope();
  const { t } = useText();
  return (
    <ContextMenu.Portal>
      <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.channelMenu.label")}>
        <ContextMenu.Item onSelectAfterClose={() => props.onRestoreChannel?.(menuProps.channel.id)}>
          <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
          <span>{t("sidebar.channelMenu.restore")}</span>
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}
