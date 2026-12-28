/**
 * The right-click menu on an agent, in the pinned group and in a section alike. Filing the agent
 * away is `SidebarMoveToSubmenu`, which the channel menu shows too; everything here is agent-only.
 */

import {
  isIndefiniteSnooze,
  THREAD_SNOOZE_PRESETS,
  type ThreadSnoozePreset,
  threadSnoozeUntil,
} from "@pokebots/contracts/ipc";
import {
  AlarmClock,
  AppWindow,
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  CircleDot,
  ContextMenu,
  Copy,
  Ellipsis,
  Link2,
  MessageCirclePlus,
  Moon,
  Pin,
  PinOff,
  RotateCcw,
  Settings,
  Star,
  toast,
  Users,
} from "@pokebots/ui";
import { For, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { DeleteIcon } from "./SidebarIcons";
import { SidebarMoveToSubmenu } from "./SidebarMoveToSubmenu";
import { type SidebarPinnedItem, sidebarPinnedItemKey } from "./sidebar-pins";
import { useSidebarScope } from "./sidebar-scope";
import { SNOOZE_PRESET_LABELS } from "./sidebar-snooze";
import {
  sidebarEventTime,
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsnoozePatch,
} from "./sidebar-thread-shelves";

/**
 * The one row menu of a bot. Pin, the read state, Move to and Agent settings stay on top, with Make main
 * agent where it applies and Delete last. A new chat, Copy link, Mute, Open in new window, Duplicate and
 * Hide sit under More. The sidebar menus have no Snooze: the host keeps the snoozes it has, and a snoozed
 * chat shows where the chat state puts it. `userHidden` swaps the hide item for a restore item that names the section the agent
 * goes back to; Restore stays on top, since it is the one thing a hidden agent needs.
 */
export function SidebarAgentContextMenu(menuProps: {
  agent: AgentProfile;
  pinned: boolean;
  userHidden?: boolean;
  /** Set on a pinned agent that is not the tile at the top: the item moves it before the tile's agent. */
  mainAgentId?: string | undefined;
}) {
  const { chatPinnedItems, customSectionById, openDelete, props } = useSidebarScope();
  const { t } = useText();
  const ref = (): SidebarPinnedItem => ({ kind: "agent", id: menuProps.agent.id });
  const unread = () => props.unreadAgentIds?.has(menuProps.agent.id) ?? false;
  const muted = () => props.mutedAgentIds?.has(menuProps.agent.id) ?? false;
  const snoozeTarget = () => {
    const model = props.activeThreads;
    if (!model || menuProps.userHidden) return undefined;
    const ref = props.allMachines?.agentServers.get(menuProps.agent.id);
    const agentId = ref?.agentId ?? menuProps.agent.id;
    const serverId = ref?.serverId ?? props.serverMenu?.servers.find((server) => server.active)?.id;
    const preference = model.preference(serverId, agentId, MAIN_THREAD_ID);
    const snoozed = Boolean(
      preference.snoozed && (isIndefiniteSnooze(preference.snoozed.until) || preference.snoozed.until > Date.now()),
    );
    const snooze = (preset: ThreadSnoozePreset) => {
      const now = Date.now();
      const activity = model.main(menuProps.agent.id) ?? {
        phase: "done" as const,
        eventAt: sidebarEventTime(menuProps.agent.updatedAt),
        unread: unread(),
      };
      const previous = model.preference(serverId, agentId, MAIN_THREAD_ID);
      model.update(
        serverId,
        agentId,
        MAIN_THREAD_ID,
        sidebarThreadSnoozePatch(activity, threadSnoozeUntil(preset, now), now),
      );
      const toastId = "sidebar-chat-snooze";
      toast.success(t("sidebar.snooze.done", { preset: t(SNOOZE_PRESET_LABELS[preset]) }), {
        id: toastId,
        action: {
          label: t("menu.undo"),
          onClick: () => {
            model.update(serverId, agentId, MAIN_THREAD_ID, sidebarThreadUndoSettlePatch(previous));
          },
        },
      });
    };
    const unsnooze = () => {
      model.update(serverId, agentId, MAIN_THREAD_ID, sidebarThreadUnsnoozePatch());
    };
    return { snoozed, snooze, unsnooze };
  };
  const restoreLabel = () => {
    const assigned = props.layout.agentAssignments[menuProps.agent.id];
    const section = assigned ? customSectionById().get(assigned) : undefined;
    return section ? t("sidebar.agentMenu.restoreTo", { section: section.name }) : t("sidebar.agentMenu.restore");
  };
  /** The tile shows the first pinned agent, so moving this pin before the tile's pin makes it the main agent. */
  const makeMain = (mainAgentId: string) => {
    const items = [...chatPinnedItems()];
    const sourceIndex = items.findIndex((item) => sidebarPinnedItemKey(item) === sidebarPinnedItemKey(ref()));
    if (sourceIndex < 0) return;
    const [source] = items.splice(sourceIndex, 1);
    const targetIndex = items.findIndex((item) => item.kind === "agent" && item.id === mainAgentId);
    if (!source || targetIndex < 0) return;
    items.splice(targetIndex, 0, source);
    props.onReorderPinned(items);
  };
  /** Whether any item remains for the More submenu, so an empty submenu never shows. */
  const hasMore = () =>
    Boolean(props.onSetAgentMuted || props.onCopyAgentLink) ||
    (!menuProps.userHidden && Boolean(props.onNewAgentThread)) ||
    (!menuProps.userHidden && Boolean(props.onOpenAgentWindow || props.onHideAgent)) ||
    (props.duplicateSupported !== false && Boolean(props.onDuplicateAgent));
  return (
    <ContextMenu.Portal>
      <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.agentMenu.label")}>
        <Show
          when={
            menuProps.pinned &&
            !props.allMachines &&
            menuProps.mainAgentId !== menuProps.agent.id &&
            menuProps.mainAgentId
          }
        >
          {(mainAgentId) => (
            <ContextMenu.Item onSelect={() => makeMain(mainAgentId())}>
              <Star class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.makeMain")}</span>
            </ContextMenu.Item>
          )}
        </Show>
        {/* Pins belong to one server, so the "All machines" view shows none and offers none. */}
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
        <Show when={unread() && props.onMarkAgentRead}>
          {(markRead) => (
            <ContextMenu.Item onSelect={() => markRead()(menuProps.agent.id)}>
              <CheckCheck class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.markRead")}</span>
            </ContextMenu.Item>
          )}
        </Show>
        <Show when={!unread() && props.onMarkAgentUnread}>
          {(markUnread) => (
            <ContextMenu.Item onSelect={() => markUnread()(menuProps.agent.id)}>
              <CircleDot class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.markUnread")}</span>
            </ContextMenu.Item>
          )}
        </Show>
        <SidebarMoveToSubmenu chatId={menuProps.agent.id} />
        <Show when={snoozeTarget()}>
          {(target) => (
            <ContextMenu.Sub>
              <ContextMenu.SubTrigger>
                <AlarmClock class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.snooze.menu")}</span>
                <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
              </ContextMenu.SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent
                  class="ui-action-menu agent-context-menu agent-context-submenu"
                  aria-label={t("sidebar.snooze.menu")}
                >
                  <Show when={target().snoozed}>
                    <ContextMenu.Item onSelect={() => target().unsnooze()}>
                      <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("conversation.chats.bringBack")}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Separator />
                  </Show>
                  <For each={THREAD_SNOOZE_PRESETS}>
                    {(preset) => (
                      <ContextMenu.Item onSelect={() => target().snooze(preset)}>
                        <span>{t(SNOOZE_PRESET_LABELS[preset])}</span>
                      </ContextMenu.Item>
                    )}
                  </For>
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
          )}
        </Show>
        <ContextMenu.Item onSelect={() => props.onEditAgent(menuProps.agent.id)}>
          <Settings class="agent-context-icon size-4" aria-hidden="true" />
          <span>{t("sidebar.agentMenu.settings")}</span>
        </ContextMenu.Item>
        <Show
          when={
            !menuProps.userHidden && (props.sharedRooms?.canCreateWith?.(menuProps.agent.id) ?? !props.allMachines)
              ? props.sharedRooms
              : undefined
          }
        >
          {(rooms) => (
            <ContextMenu.Item onSelectAfterClose={() => rooms().onCreate(menuProps.agent.id)}>
              <Users class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sharedRooms.newWith", { name: menuProps.agent.name })}</span>
            </ContextMenu.Item>
          )}
        </Show>
        <Show when={menuProps.userHidden && props.onRestoreAgent}>
          <ContextMenu.Item onSelectAfterClose={() => props.onRestoreAgent?.(menuProps.agent.id)}>
            <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
            <span>{restoreLabel()}</span>
          </ContextMenu.Item>
        </Show>
        <Show when={hasMore()}>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>
              <Ellipsis class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("app.rail.more")}</span>
              <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent
                class="ui-action-menu agent-context-menu agent-context-submenu"
                aria-label={t("app.rail.more")}
              >
                <Show when={!menuProps.userHidden && props.onNewAgentThread}>
                  {(start) => (
                    <ContextMenu.Item onSelectAfterClose={() => start()(menuProps.agent.id)}>
                      <MessageCirclePlus class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("sidebar.agentMenu.newThread")}</span>
                    </ContextMenu.Item>
                  )}
                </Show>
                <Show when={props.onCopyAgentLink}>
                  {(copyLink) => (
                    <ContextMenu.Item onSelect={() => copyLink()(menuProps.agent.id)}>
                      <Link2 class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("plugin.copyLink")}</span>
                    </ContextMenu.Item>
                  )}
                </Show>
                <Show when={props.onSetAgentMuted}>
                  {(setMuted) => (
                    <ContextMenu.Item
                      data-cuelume-tap="toggle"
                      onSelect={() => setMuted()(menuProps.agent.id, !muted())}
                    >
                      <Show when={muted()} fallback={<BellOff class="agent-context-icon size-4" aria-hidden="true" />}>
                        <Bell class="agent-context-icon size-4" aria-hidden="true" />
                      </Show>
                      <span>{muted() ? t("sidebar.agentMenu.unmute") : t("sidebar.agentMenu.mute")}</span>
                    </ContextMenu.Item>
                  )}
                </Show>
                <Show when={!menuProps.userHidden && props.onOpenAgentWindow}>
                  {(open) => (
                    <ContextMenu.Item onSelect={() => open()(menuProps.agent.id)}>
                      <AppWindow class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("sidebar.agentMenu.openWindow")}</span>
                    </ContextMenu.Item>
                  )}
                </Show>
                <Show when={props.duplicateSupported !== false && props.onDuplicateAgent}>
                  <ContextMenu.Item
                    disabled={props.duplicatingAgentIds?.has(menuProps.agent.id) ?? false}
                    onSelect={() => void props.onDuplicateAgent?.(menuProps.agent.id).catch(() => undefined)}
                  >
                    <Copy class="agent-context-icon size-4" aria-hidden="true" />
                    <span>
                      {props.duplicatingAgentIds?.has(menuProps.agent.id)
                        ? t("sidebar.agentMenu.duplicating")
                        : t("sidebar.agentMenu.duplicate")}
                    </span>
                  </ContextMenu.Item>
                </Show>
                <Show when={!menuProps.userHidden && props.onHideAgent}>
                  <ContextMenu.Item onSelectAfterClose={() => props.onHideAgent?.(menuProps.agent.id)}>
                    <Moon class="agent-context-icon size-4" aria-hidden="true" />
                    <span>{t("sidebar.agentMenu.hide")}</span>
                  </ContextMenu.Item>
                </Show>
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
        </Show>
        <Show when={props.deleteSupported !== false}>
          <ContextMenu.Separator />
          <ContextMenu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => openDelete("agent", menuProps.agent.id)}
          >
            <DeleteIcon />
            <span>{t("sidebar.agentMenu.delete")}</span>
          </ContextMenu.Item>
        </Show>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}
