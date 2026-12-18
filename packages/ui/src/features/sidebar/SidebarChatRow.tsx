/**
 * One chat of the chat list: an agent or a channel. The open sidebar shows a row with the face, the
 * name and the last message. The collapsed sidebar shows the face alone, with the name and the last
 * message in its tooltip. Both have the context menu of the chat.
 *
 * A chat that waits for the user shows the wait in place of the last message, in the warning color.
 * The face shows that the agent works or waits through its mood. A row shows a reply that the user
 * did not read in a bold name; the face of the dock keeps a dot.
 */

import type { ChannelSummary } from "@pokebots/contracts/ipc";
import type { AppFormat } from "@pokebots/i18n";
import { Button, buttonVariants, ContextMenu, MotionTooltip, Plus } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, Match, Show, Switch } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { ChannelAvatar } from "../channels/ChannelAvatar";
import { ChannelSharedMark } from "../channels/ChannelBridgeParts";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { ServerMark, type ServerMarkServer } from "../servers/ServerRail";
import { SidebarAgentContextMenu } from "./SidebarAgentContextMenu";
import { SidebarAgentIndicator } from "./SidebarAgentIndicator";
import { SidebarAgentThreads } from "./SidebarAgentThreads";
import { SidebarChannelContextMenu } from "./SidebarChannelContextMenu";
import { useSidebarMachineMarks } from "./SidebarMachineFilter";
import { SIDEBAR_WAIT_ACTION, SIDEBAR_WAIT_TITLE, sidebarAgentStateLabel } from "./sidebar-filtering";
import { sidebarAgentWait } from "./sidebar-recent-chats";
import { useSidebarScope } from "./sidebar-scope";
import { sidebarBotRowClick } from "./sidebar-thread-list";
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
  /** The agent whose side threads show under the row. Undefined for a channel. */
  threadsAgent?: AgentProfile | undefined;
  name: string;
  preview: string;
  waiting: boolean;
  unread: boolean;
  active: boolean;
  /** Expansion state of a bot row whose conversation tree toggles on click. Undefined when it has no tree. */
  treeExpanded?: boolean | undefined;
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

function useAgentView(agent: () => AgentProfile, pinned: () => boolean, tree: () => boolean): ChatView {
  const {
    agentThreadsOpen,
    agentTreeThreadsOpen,
    openAgentThreads,
    openAgentTreeThreads,
    props,
    toggleAgentThreads,
    toggleAgentTreeThreads,
  } = useSidebarScope();
  const { t, format } = useText();
  const waitText = useWaitText();
  const chatsOnScreen = useChatsOnScreen();
  const marks = useSidebarMachineMarks();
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
      const current = wait();
      if (current) return waitText(current.state);
      return agent().preview;
    },
    get waiting() {
      return wait() !== undefined;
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
    get treeExpanded() {
      const id = agent().id;
      const inTree = tree() && !props.compact && !props.largeTitle && props.agentThreads !== undefined;
      if (!inTree || (props.agentThreads?.threads(id).length ?? 0) === 0) return undefined;
      return agentTreeThreadsOpen(id);
    },
    get extraLabel() {
      return wait() ? "" : stateLabel();
    },
    get time() {
      return sidebarChatTime(agent().updatedAt, format);
    },
    get present() {
      return state()?.kind === "working";
    },
    get server() {
      return props.allMachines ? marks.agent(agent().id) : props.chatServer;
    },
    get threadsAgent() {
      const current = agent();
      return elsewhere() && !props.agentThreads?.threads(current.id).length ? undefined : current;
    },
    avatar: () => <AgentAvatar agent={agent()} motion="idle" mood={mood()} />,
    mark: () => <SidebarAgentIndicator state={markState} />,
    menu: () => (elsewhere() ? null : <SidebarAgentContextMenu agent={agent()} pinned={pinned()} />),
    open: () => {
      const other = elsewhere();
      if (other) {
        other.view.onOpenAgent(other.ref.serverId, other.ref.agentId);
        return;
      }
      const id = agent().id;
      const hasThreads = !props.compact && (props.agentThreads?.threads(id).length ?? 0) > 0;
      const current = wait();
      const inTree = tree() && !props.compact && !props.largeTitle && props.agentThreads !== undefined;
      const plan = sidebarBotRowClick({
        waitThreadId: current?.threadId,
        hasLanes: props.threadLanes !== undefined,
        hasThreads,
        threadsOpen: inTree ? agentTreeThreadsOpen(id) : agentThreadsOpen(id),
      });
      if (plan.target === "wait-thread") props.threadLanes?.onOpenThread(id, current?.threadId ?? MAIN_THREAD_ID);
      else props.onSelectAgent(id);
      if (plan.threads === "toggle") {
        if (inTree) toggleAgentTreeThreads(id);
        else toggleAgentThreads(id);
      } else if (plan.threads === "open") {
        if (inTree) openAgentTreeThreads(id);
        else openAgentThreads(id);
      }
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
  const wait = () => props.channelWaits?.[channel().id];
  // A channel from a saved frame has no last message yet: it shows no preview until the list loads.
  const previewPending = () => props.channelPreviewsPending === true && !channel().lastMessage;
  return {
    get id() {
      return `channel:${channel().id}`;
    },
    get name() {
      return channel().name;
    },
    get preview() {
      const current = wait();
      if (current) return waitText(current);
      const text = channel().lastMessage?.text ?? (previewPending() ? "" : t("sidebar.channel.noMessages"));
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
      return props.chatServer;
    },
    avatar: () => <ChannelAvatar members={channel().members} agents={props.agents} layout="cluster" />,
    mark: () => null,
    nameMark: () => (channel().bridge ? <ChannelSharedMark /> : null),
    menu: () => <SidebarChannelContextMenu channel={channel()} pinned={pinned()} />,
    open: () => props.onSelectChannel?.(channel().id),
  };
}

export function SidebarChatRow(rowProps: {
  chat: SidebarChatItem;
  look: SidebarChatLook;
  pinned?: boolean;
  /** The folder of the chat, quiet after its name, where the row shows away from its folder. */
  folder?: string | undefined;
  /** A full row of the bot list, which can show the sessions of a bot under it. */
  tree?: boolean | undefined;
}) {
  const pinned = () => rowProps.pinned === true;
  const agent = () => (rowProps.chat.kind === "agent" ? rowProps.chat.agent : undefined);
  const channel = () => (rowProps.chat.kind === "channel" ? rowProps.chat.channel : undefined);
  return (
    <Switch>
      <Match when={agent()}>
        {(profile) => (
          <SidebarChatView
            view={useAgentView(profile, pinned, () => rowProps.tree === true)}
            look={rowProps.look}
            folder={rowProps.folder}
            tree={rowProps.tree}
          />
        )}
      </Match>
      <Match when={channel()}>
        {(summary) => (
          <SidebarChatView
            view={useChannelView(summary, pinned)}
            look={rowProps.look}
            folder={rowProps.folder}
            tree={rowProps.tree}
          />
        )}
      </Match>
    </Switch>
  );
}

function SidebarChatView(viewProps: {
  view: ChatView;
  look: SidebarChatLook;
  folder?: string | undefined;
  tree?: boolean | undefined;
}) {
  const { t } = useText();
  const { props: sidebarProps } = useSidebarScope();
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [rowElement, setRowElement] = createSignal<HTMLElement>();
  const view = viewProps.view;
  /**
   * The session tree: the latest sessions of a bot show under its row. The phone list keeps its own
   * rows, and a host without side threads has no tree.
   */
  const tree = () =>
    viewProps.tree === true &&
    !sidebarProps.compact &&
    !sidebarProps.largeTitle &&
    sidebarProps.agentThreads !== undefined;
  /** The side threads of an agent row: under the row, and all of them with a click or a hover. */
  const threads = () => {
    const model = sidebarProps.agentThreads;
    const agent = view.threadsAgent;
    if (viewProps.look !== "row" || sidebarProps.compact || !model || !agent) return undefined;
    const machines = sidebarProps.allMachines;
    const ref = machines?.agentServers.get(agent.id);
    return {
      agent,
      model: ref && ref.serverId !== machines?.activeServerId ? { ...model, onNew: undefined } : model,
    };
  };
  // The preview can end with its own full stop, so the label does not add a second one.
  const label = () =>
    [
      view.name,
      viewProps.folder ?? "",
      view.preview.replace(/[.!?…]\s*$/u, ""),
      view.extraLabel || (view.unread ? t("sidebar.chat.unread") : ""),
      view.server ? t("sidebar.chat.server", { name: view.server.name }) : "",
    ]
      .filter(Boolean)
      .join(". ");
  const trigger = () => (
    <ContextMenu.Root modal={false} onOpenChange={setMenuOpen}>
      <ContextMenu.Trigger
        ref={setRowElement}
        as="button"
        type="button"
        class={[
          buttonVariants({ variant: "ghost" }),
          viewProps.look === "row" ? "sidebar-chat-row" : "sidebar-chat-face",
          {
            "sidebar-chat-active": view.active,
            "sidebar-chat-tree": tree(),
          },
        ]}
        aria-label={label()}
        aria-current={view.active ? "page" : undefined}
        aria-expanded={view.treeExpanded === undefined ? undefined : view.treeExpanded ? "true" : "false"}
        data-cuelume-navigate=""
        data-sidebar-chat={view.id}
        data-unread={view.unread ? "" : undefined}
        onPointerDown={(event: PointerEvent) => {
          if (event.button === 0) view.prefetch?.();
        }}
        onClick={() => view.open()}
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
              <Show when={viewProps.folder}>{(folder) => <span class="sidebar-folder-label">{folder()}</span>}</Show>
            </strong>
            <span class={["sidebar-chat-preview", { "sidebar-chat-preview-wait": view.waiting }]}>{view.preview}</span>
          </span>
        </Show>
        <Show when={viewProps.look === "row" && view.time}>
          <span class="sidebar-chat-time" aria-hidden="true">
            {view.time}
          </span>
        </Show>
        {/* A row shows an unread reply in a bold name. Only the face of the dock keeps the dot. */}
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
  const row = () => (
    <Show when={threads()} fallback={trigger()}>
      {(current) => (
        <div class="sidebar-chat-item">
          {trigger()}
          {/* A bot row of the list starts a new thread from a plus that shows on hover. It sits beside
              the row button, not in it, because a button cannot hold another. */}
          <Show when={tree() ? current().model.onNew : undefined}>
            {(onNew) => (
              <Button
                variant="ghost"
                size="icon-xs"
                class="sidebar-chat-new-thread"
                aria-label={`${t("sidebar.agentMenu.newThread")}, ${current().agent.name}`}
                title={t("sidebar.agentMenu.newThread")}
                onClick={(event: MouseEvent) => {
                  event.stopPropagation();
                  onNew()(current().agent.id);
                }}
              >
                <Plus aria-hidden="true" />
              </Button>
            )}
          </Show>
          <SidebarAgentThreads
            tree={tree()}
            model={current().model}
            agentId={current().agent.id}
            agentName={current().agent.name}
            row={rowElement()}
            menuOpen={menuOpen()}
          />
        </div>
      )}
    </Show>
  );
  return (
    <Show when={viewProps.look === "face"} fallback={row()}>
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
