/**
 * One chat of the chat list: an agent or a channel. The open sidebar shows a row with the face, the
 * name and the last message. The collapsed sidebar shows the face alone, with the name and the last
 * message in its tooltip. Both have the context menu of the chat.
 *
 * A chat that waits for the user shows the wait in place of the last message, in the warning color.
 * The face shows that the agent works or waits through its mood. A reply that the user did not read
 * shows as a semibold name on a row (`data-unread`), and as a dot on the face of the dock, which has no
 * name. The chats of a bot show in the Working
 * and Settled sections and in its details, not under its row.
 */

import type { ChannelSummary } from "@pokebots/contracts/ipc";
import type { AppFormat } from "@pokebots/i18n";
import { buttonVariants, ContextMenu, MotionTooltip, Users } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, Match, Show, Switch } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { ChannelAvatar, channelFaces } from "../channels/ChannelAvatar";
import { ChannelSharedMark } from "../channels/ChannelBridgeParts";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { ServerMark, type ServerMarkServer } from "../servers/ServerRail";
import { SidebarAgentContextMenu } from "./SidebarAgentContextMenu";
import { SidebarAgentIndicator } from "./SidebarAgentIndicator";
import { SidebarChannelContextMenu } from "./SidebarChannelContextMenu";
import { useSidebarAgentMachine, useSidebarMachineMarks } from "./SidebarMachineFilter";
import { SidebarNameTooltip } from "./SidebarNameTooltip";
import { SIDEBAR_WAIT_ACTION, SIDEBAR_WAIT_TITLE, sidebarAgentStateLabel } from "./sidebar-filtering";
import { sidebarAgentWait } from "./sidebar-recent-chats";
import { useSidebarScope } from "./sidebar-scope";
import type { SidebarChannelWait, SidebarChatItem } from "./sidebar-types";

/** How a chat shows: a row of the open list, or a face of the collapsed dock. */
export type SidebarChatLook = "row" | "face";

/** When the last message came: the time today, the weekday this week, else the date. Empty without one. */
export function sidebarChatTime(at: string | null | undefined, format: AppFormat, now = Date.now()): string {
  if (!at) return "";
  const date = new Date(at);
  const time = date.getTime();
  if (Number.isNaN(time)) return "";
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return format.date(date, { hour: "numeric", minute: "2-digit" });
  if (now - time < 6 * 24 * 60 * 60_000 && time <= now) return format.date(date, { weekday: "short" });
  return format.date(date, { month: "short", day: "numeric" });
}

/** What one chat shows, the same for its row and its face. */
interface ChatView {
  /** A small mark after the name, such as the globe of a channel that other servers share. */
  nameMark?: () => JSX.Element | null;
  /** The chat's id, unique across agents and channels. */
  id: string;
  name: string;
  preview: string;
  waiting: boolean;
  unread: boolean;
  active: boolean;
  /** The words a screen reader reads after the name and the preview, such as the state. */
  extraLabel: string;
  /** When the last message came, as the phone list shows it at the end of the row. */
  time: string;
  /** The agent works now: the phone list marks its face with a dot. */
  present: boolean;
  avatar: () => JSX.Element;
  /** A mark on the face for a state that the mood does not show, such as a routine. */
  mark: () => JSX.Element;
  menu: () => JSX.Element;
  open: () => void;
  /** Called when the pointer goes down on the row, before the click. Undefined: nothing to start early. */
  prefetch?: (() => void) | undefined;
  /** The server of the chat, as a small mark at the end of the row. Undefined: no mark. */
  server: (ServerMarkServer & { name: string }) | undefined;
  /** The machine of a bot, shown on hover and focus only. Undefined: one machine, or not a bot. */
  machine?: (ServerMarkServer & { name: string }) | undefined;
  /** The machine of the bot is offline: the row is grey and says so. */
  offline?: boolean;
}

/** A chat shows as open only while the page of the chats is on screen, not under another page. */
function useChatsOnScreen() {
  const { props } = useSidebarScope();
  return () => {
    const current = props.pages?.current;
    return current === undefined || current === "chats" || current === "routines";
  };
}

/** The wait as the preview line says it: the action and the question, or the wait alone. */
function useWaitText() {
  const { t } = useText();
  return (wait: SidebarChannelWait) =>
    wait.detail
      ? t("sidebar.state.waitingDetail", { state: t(SIDEBAR_WAIT_ACTION[wait.reason]), detail: wait.detail })
      : t(SIDEBAR_WAIT_TITLE[wait.reason]);
}

/** The one action that a bot of a server that is not open has: a shared room on its own server. */
function ElsewhereAgentMenu(menuProps: { agent: AgentProfile }) {
  const { props } = useSidebarScope();
  const { t } = useText();
  return (
    <Show when={props.sharedRooms?.canCreateWith?.(menuProps.agent.id) ? props.sharedRooms : undefined}>
      {(rooms) => (
        <ContextMenu.Portal>
          <ContextMenu.Content class="agent-context-menu" aria-label={menuProps.agent.name}>
            <ContextMenu.Item onSelectAfterClose={() => rooms().onCreate(menuProps.agent.id)}>
              <Users class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sharedRooms.newWith", { name: menuProps.agent.name })}</span>
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
    </Show>
  );
}

function useAgentView(agent: () => AgentProfile, pinned: () => boolean): ChatView {
  const { props } = useSidebarScope();
  const { t, format } = useText();
  const waitText = useWaitText();
  const chatsOnScreen = useChatsOnScreen();
  const agentMachine = useSidebarAgentMachine();
  const offline = () => agentMachine(agent().id)?.offline === true;
  /**
   * In the "All machines" view, an agent of a server that is not open. Its menu needs its server open,
   * so it has none, and a click opens it on its server.
   */
  const elsewhere = () => {
    const view = props.allMachines;
    const ref = view?.agentServers.get(agent().id);
    return view && ref && ref.serverId !== view.activeServerId ? { view, ref } : undefined;
  };
  const state = () => props.agentStates[agent().id];
  const wait = () => sidebarAgentWait(agent().id, state(), props.threadLanes?.threads);
  // A function, not a JSX ternary: the avatar reads its mood inside an effect.
  const mood = () => props.agentMoods[agent().id] ?? "idle";
  const markState = () => {
    const current = state();
    return current?.kind === "routine" || current?.kind === "limited" ? current : undefined;
  };
  const stateLabel = () => {
    const current = state();
    return current ? sidebarAgentStateLabel(current, t, format) : "";
  };
  return {
    get id() {
      return `agent:${agent().id}`;
    },
    get name() {
      return agent().name;
    },
    get preview() {
      const own = agentMachine(agent().id);
      if (own?.offline) return t("sidebar.agent.machineOffline", { name: own.machine.name });
      const current = wait();
      if (current) return waitText(current.state);
      return agent().preview;
    },
    get waiting() {
      return !offline() && wait() !== undefined;
    },
    get unread() {
      const id = agent().id;
      const openSideId = props.agentThreads?.openId(id);
      return (
        state()?.kind === "unread" ||
        (props.threadLanes?.unreadAgentIds.has(id) ?? false) ||
        (props.unreadAgentIds?.has(id) ?? false) ||
        (props.agentThreads?.threads(id).some((thread) => (thread.unread ?? 0) > 0 && thread.id !== openSideId) ??
          false)
      );
    },
    get active() {
      return chatsOnScreen() && !elsewhere() && props.activeAgentId === agent().id;
    },
    get extraLabel() {
      return wait() || offline() ? "" : stateLabel();
    },
    get time() {
      return sidebarChatTime(agent().updatedAt, format);
    },
    get present() {
      return state()?.kind === "working";
    },
    server: undefined,
    get machine() {
      return agentMachine(agent().id)?.machine;
    },
    get offline() {
      return offline();
    },
    avatar: () => <AgentAvatar agent={agent()} motion="idle" mood={mood()} />,
    mark: () => <SidebarAgentIndicator state={markState} />,
    menu: () =>
      elsewhere() ? (
        <ElsewhereAgentMenu agent={agent()} />
      ) : (
        <SidebarAgentContextMenu agent={agent()} pinned={pinned()} />
      ),
    open: () => {
      const other = elsewhere();
      if (other) {
        other.view.onOpenAgent(other.ref.serverId, other.ref.agentId);
        return;
      }
      const id = agent().id;
      // A bot that waits in a side thread opens that thread, where the answer goes.
      const threadId = wait()?.threadId;
      if (threadId && threadId !== MAIN_THREAD_ID && props.threadLanes) props.threadLanes.onOpenThread(id, threadId);
      else props.onSelectAgent(id);
    },
    prefetch: () => {
      // A chat of a server that is not open has no conversation to read here.
      if (!elsewhere()) props.onPrefetchAgent?.(agent().id);
    },
  };
}

function useChannelView(channel: () => ChannelSummary, pinned: () => boolean): ChatView {
  const { props } = useSidebarScope();
  const { t, format } = useText();
  const waitText = useWaitText();
  const chatsOnScreen = useChatsOnScreen();
  const marks = useSidebarMachineMarks();
  const wait = () => props.channelWaits?.[channel().id];
  // A channel from a saved frame has no last message yet: it shows no preview until the list loads.
  const previewPending = () => props.channelPreviewsPending === true && !channel().lastMessage;
  return {
    get id() {
      return `channel:${channel().id}`;
    },
    get name() {
      return channel().room?.name ?? channel().name;
    },
    get preview() {
      const current = wait();
      if (current) return waitText(current);
      const last = channel().lastMessage;
      const text =
        (channel().room && last?.authorName ? `${last.authorName}: ${last.text}` : last?.text) ??
        (previewPending() ? "" : t("sidebar.channel.noMessages"));
      return channel().activeTasks > 0 ? t("sidebar.channel.workingPreview", { preview: text }) : text;
    },
    get waiting() {
      return wait() !== undefined;
    },
    get unread() {
      return channel().unreadCount > 0;
    },
    get active() {
      return chatsOnScreen() && props.activeChannelId === channel().id;
    },
    get extraLabel() {
      return channel().unreadCount > 0 ? t("sidebar.channel.unread", { count: channel().unreadCount }) : "";
    },
    get time() {
      return sidebarChatTime(channel().lastMessage?.at, format);
    },
    get present() {
      return channel().activeTasks > 0;
    },
    get server() {
      return marks.channel(channel().id);
    },
    avatar: () => (
      <ChannelAvatar
        room={channel().room}
        members={channelFaces(channel())}
        agents={props.agents}
        layout="cluster"
        icon={channel().room ? channel().icon : undefined}
        imageUrl={channel().room ? channel().imageUrl : undefined}
      />
    ),
    mark: () => null,
    nameMark: () =>
      channel().bridge || channel().room ? (
        <ChannelSharedMark room={Boolean(channel().room)} picture={Boolean(channel().icon || channel().imageUrl)} />
      ) : null,
    menu: () => <SidebarChannelContextMenu channel={channel()} pinned={pinned()} />,
    open: () => props.onSelectChannel?.(channel().id),
  };
}

export function SidebarChatRow(rowProps: { chat: SidebarChatItem; look: SidebarChatLook; pinned?: boolean }) {
  const pinned = () => rowProps.pinned === true;
  const agent = () => (rowProps.chat.kind === "agent" ? rowProps.chat.agent : undefined);
  const channel = () => (rowProps.chat.kind === "channel" ? rowProps.chat.channel : undefined);
  return (
    <Switch>
      <Match when={agent()}>
        {(profile) => (
          <SidebarChatView
            view={useAgentView(profile, pinned)}
            look={rowProps.look}
            chatId={rowProps.chat.id}
            pinned={pinned()}
          />
        )}
      </Match>
      <Match when={channel()}>
        {(summary) => (
          <SidebarChatView
            view={useChannelView(summary, pinned)}
            look={rowProps.look}
            chatId={rowProps.chat.id}
            pinned={pinned()}
          />
        )}
      </Match>
    </Switch>
  );
}

function SidebarChatView(viewProps: { view: ChatView; look: SidebarChatLook; chatId: string; pinned: boolean }) {
  const {
    chatDraggable,
    dragOffset,
    draggedChatId,
    endChatDragging,
    props,
    sidebarClickIsSuppressed,
    startChatDragging,
  } = useSidebarScope();
  const { t } = useText();
  const [menuOpen, setMenuOpen] = createSignal(false);
  const view = viewProps.view;
  const draggable = () =>
    viewProps.look === "row" && !viewProps.pinned && chatDraggable(viewProps.chatId) && !props.compact;
  // The preview can end with its own full stop, so the label does not add a second one.
  const label = () =>
    [
      view.name,
      view.preview.replace(/[.!?…]\s*$/u, ""),
      view.extraLabel || (view.unread ? t("sidebar.chat.unread") : ""),
      view.server ? t("sidebar.chat.server", { name: view.server.name }) : "",
      // The offline line in the preview names the machine already.
      view.machine && !view.offline ? t("sidebar.chat.server", { name: view.machine.name }) : "",
    ]
      .filter(Boolean)
      .join(". ");
  const trigger = () => (
    <ContextMenu.Root modal={false} onOpenChange={setMenuOpen}>
      <ContextMenu.Trigger
        as="button"
        type="button"
        class={[
          buttonVariants({ variant: "ghost" }),
          viewProps.look === "row" ? "sidebar-chat-row" : "sidebar-chat-face",
          {
            "sidebar-chat-active": view.active,
            "sidebar-agent-row-dragging":
              viewProps.look === "row" && !viewProps.pinned && draggedChatId() === viewProps.chatId,
          },
        ]}
        aria-label={label()}
        aria-current={view.active ? "page" : undefined}
        data-cuelume-navigate=""
        data-sidebar-chat={view.id}
        data-unread={view.unread ? "" : undefined}
        data-offline={view.offline ? "" : undefined}
        onPointerDown={(event: PointerEvent) => {
          if (event.button === 0) view.prefetch?.();
        }}
        onClick={(event: MouseEvent) => {
          if (!sidebarClickIsSuppressed(event)) view.open();
        }}
      >
        <span class="sidebar-chat-avatar">
          {view.avatar()}
          {view.mark()}
          <Show when={view.present}>
            <span class="sidebar-chat-presence" aria-hidden="true" />
          </Show>
        </span>
        <Show when={viewProps.look === "row"}>
          <span class="sidebar-chat-copy" aria-hidden="true">
            <strong class="sidebar-chat-name">
              {view.name}
              {view.nameMark?.()}
            </strong>
            <span class={["sidebar-chat-preview", { "sidebar-chat-preview-wait": view.waiting }]}>{view.preview}</span>
          </span>
        </Show>
        <Show when={viewProps.look === "row" && view.time}>
          <span class="sidebar-chat-time" aria-hidden="true">
            {view.time}
          </span>
        </Show>
        <Show when={viewProps.look === "face" && view.unread}>
          <span class="sidebar-chat-unread" aria-hidden="true" />
        </Show>
        <Show when={viewProps.look === "row" ? view.server : undefined}>
          {(server) => (
            <span class="sidebar-chat-server" title={server().name} aria-hidden="true">
              <ServerMark server={server()} />
            </span>
          )}
        </Show>
      </ContextMenu.Trigger>
      {view.menu()}
    </ContextMenu.Root>
  );
  /** A row of a bot with several machines says its machine on hover and on keyboard focus. */
  const row = () => (
    <Show when={view.machine} fallback={trigger()}>
      {(machine) => (
        <SidebarNameTooltip name={view.name} machine={machine()} menuOpen={menuOpen()}>
          {trigger()}
        </SidebarNameTooltip>
      )}
    </Show>
  );
  return (
    <Show
      when={viewProps.look === "face"}
      fallback={
        <Show when={!viewProps.pinned} fallback={row()}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Native drag belongs to the wrapper around the accessible button. */}
          <div
            class={[
              "sidebar-agent-item",
              {
                "sidebar-agent-item-dragging": draggedChatId() === viewProps.chatId,
                "sidebar-drag-shifting": dragOffset(viewProps.chatId).y !== 0,
              },
            ]}
            style={`--sidebar-drag-y: ${dragOffset(viewProps.chatId).y}px;`}
            data-chat-id={viewProps.chatId}
            draggable={draggable() ? "true" : "false"}
            onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) => {
              if (!draggable()) {
                event.preventDefault();
                return;
              }
              startChatDragging(event, viewProps.chatId);
            }}
            onDragEnd={endChatDragging}
          >
            {row()}
          </div>
        </Show>
      }
    >
      <MotionTooltip
        class="ui-popover-menu-surface sidebar-chat-tip"
        suppressed={menuOpen()}
        content={
          <>
            <strong>{view.name}</strong>
            <Show when={view.preview}>
              <span class={{ "sidebar-chat-preview-wait": view.waiting }}>{view.preview}</span>
            </Show>
          </>
        }
      >
        {trigger()}
      </MotionTooltip>
    </Show>
  );
}
