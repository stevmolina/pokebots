import { Button, Check, ChevronRight, Clock3, ContextMenu, DropdownMenu, Ellipsis, Plus, toast } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { ServerMark } from "../servers/ServerRail";
import { SidebarAgentContextMenu } from "./SidebarAgentContextMenu";
import { SidebarAgentThreads } from "./SidebarAgentThreads";
import { SidebarChatBody, SidebarChatRows } from "./SidebarChatDock";
import { SidebarDockHeadContent } from "./SidebarDockHead";
import { useSidebarScope } from "./sidebar-scope";
import { THREAD_LIST_LIMIT } from "./sidebar-thread-list";
import {
  activeThreadSnooze,
  retainReconnectingThread,
  type SidebarShelfBotGroup as ShelfBotGroup,
  type SidebarShelf,
  type SidebarThreadActivity,
  type SidebarThreadDisplay,
  type SidebarThreadPreference,
  sidebarEventTime,
  sidebarLegacySnooze,
  sidebarSessionMark,
  sidebarShelfBotGroups,
  sidebarShelfGroupSessions,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadPreference,
  sidebarThreadSettlePatch,
  sidebarThreadShelf,
  sidebarThreadShelfGroups,
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
  sidebarThreadWakePatch,
} from "./sidebar-thread-shelves";
import type { SidebarActiveThreads, SidebarChatItem, SidebarThreadPreferenceUpdate } from "./sidebar-types";
import { ThreadPreviewCard } from "./ThreadPreviewCard";

type AgentChat = Extract<SidebarChatItem, { kind: "agent" }>;

interface ThreadRow extends SidebarThreadDisplay {
  key: string;
  chat: AgentChat;
  id: string;
  serverId: string | undefined;
  agentId: string;
  server?: string | undefined;
  preference: SidebarThreadPreference;
  stored: SidebarThreadPreference;
  storedSnooze: SidebarThreadPreference["snoozed"];
  /** The end of the snooze that this main chat holds as an older marker. */
  legacyUntil: number | undefined;
  update: (patch: SidebarThreadPreference) => void;
  settle: () => void;
  togglePin: () => void;
  open: () => void;
  current: boolean;
}

const titleKeys = {
  pinned: "sidebar.thread.pinned",
  needs: "sidebar.waiting.title",
  working: "sidebar.lanes.working",
  done: "sidebar.dock.done",
  snoozed: "sidebar.dock.snoozed",
  settled: "sidebar.dock.settled",
} as const;

const phaseKeys = {
  waiting: "conversation.tasks.section.waiting",
  failed: "conversation.threads.state.failed",
  limited: "sidebar.state.usageLimitChip",
  working: "sidebar.lanes.working",
  done: "sidebar.dock.done",
  idle: "sidebar.thread.idle",
} as const;

/** The state word of a session row under a grouped bot. */
const sessionLabelKeys = { ...phaseKeys, waiting: "sidebar.waiting.title" } as const;

/** The snooze presets of the row menu and of the snooze button. */
const snoozePresets = [
  ["hour", "sidebar.snooze.hour"],
  ["threeHours", "sidebar.thread.snoozeThreeHours"],
  ["tomorrow", "sidebar.thread.snoozeTomorrow"],
  ["monday", "sidebar.thread.snoozeMonday"],
] as const;

function sidebarThreadShelfOpenId(shelf: SidebarShelf): string {
  return `thread-shelf:${shelf}`;
}

/** Settles rows in one write, with a toast that takes it back. */
function useSettleRows(input: { model: SidebarActiveThreads }) {
  const { snoozeAgent, unsnoozeAgent } = useSidebarScope();
  const { t } = useText();
  return (targets: readonly ThreadRow[], toastId: string) => {
    if (targets.length === 0) return;
    const snapshot = [...targets];
    const now = Date.now();
    const settleEntries: SidebarThreadPreferenceUpdate[] = snapshot.map((row) => ({
      serverId: row.serverId,
      agentId: row.agentId,
      threadId: row.id,
      patch: sidebarThreadSettlePatch(row.activity, now),
    }));
    const undoEntries: SidebarThreadPreferenceUpdate[] = snapshot.map((row) => ({
      serverId: row.serverId,
      agentId: row.agentId,
      threadId: row.id,
      patch: sidebarThreadUndoSettlePatch(row.stored),
    }));
    for (const row of snapshot) {
      if (row.legacyUntil !== undefined) unsnoozeAgent(row.chat.id);
    }
    applyPreferenceUpdates(input.model, settleEntries);
    toast.success(t("sidebar.thread.settledAll", { count: snapshot.length }), {
      id: toastId,
      action: {
        label: t("menu.undo"),
        onClick: () => {
          applyPreferenceUpdates(input.model, undoEntries);
          for (const row of snapshot) {
            if (row.legacyUntil !== undefined) snoozeAgent(row.chat.id, row.legacyUntil);
          }
        },
      },
    });
  };
}

function useThreadRows(input: { chats: readonly SidebarChatItem[]; model: SidebarActiveThreads }) {
  const { props, resolvedPinnedItems, snoozedAgents, unsnoozeAgent, snoozeClock } = useSidebarScope();
  const { t } = useText();
  const settleRows = useSettleRows(input);
  // Hosts with no start or wait timestamp use the instant this client first saw the change.
  let previous = new Map<string, SidebarThreadDisplay>();
  // The start of each snooze that the older parts of the sidebar keep as a marker with an end time only.
  const legacySnoozes = new Map<string, { at: number; until: number }>();
  return createMemo(() => {
    const current = new Map<string, SidebarThreadDisplay>();
    const machines = props.serverMenu?.servers ?? [];
    const pinnedAgents = new Set(
      resolvedPinnedItems()
        .filter((item) => item.chat.kind === "agent")
        .map((item) => item.chat.id),
    );
    const rows: ThreadRow[] = [];
    const chats = new Map(
      [...resolvedPinnedItems().map((item) => item.chat), ...input.chats].map((chat) => [
        `${chat.kind}:${chat.id}`,
        chat,
      ]),
    );
    for (const chat of chats.values()) {
      if (chat.kind !== "agent") continue;
      const ref = props.allMachines?.agentServers.get(chat.id);
      const agentId = ref?.agentId ?? chat.id;
      const serverId = ref?.serverId ?? machines.find((server) => server.active)?.id;
      const own = !ref || ref.serverId === props.allMachines?.activeServerId;
      const state = props.agentStates[chat.id];
      const main: SidebarThreadActivity =
        input.model.main(chat.id) ??
        ({
          phase:
            state?.kind === "waiting" || state?.kind === "working" || state?.kind === "limited"
              ? state.kind
              : state?.kind === "routine"
                ? state.phase === "failed"
                  ? "failed"
                  : "working"
                : chat.agent.preview || state?.kind === "unread"
                  ? "done"
                  : "idle",
          eventAt: sidebarEventTime(chat.agent.updatedAt),
          unread: state?.kind === "unread" && state.count > 0,
        } satisfies SidebarThreadActivity);
      const sides = props.agentThreads?.activity?.(chat.id) ?? [];
      const activeSide = props.agentThreads?.openId(chat.id);
      for (const thread of [
        { id: MAIN_THREAD_ID, title: main.title || t("sidebar.lanes.mainChat"), activity: main },
        ...sides,
      ]) {
        const key = JSON.stringify([serverId, agentId, thread.id]);
        const stored = input.model.preference(serverId, agentId, thread.id);
        const mainChat = thread.id === MAIN_THREAD_ID;
        const legacyPinned = mainChat && pinnedAgents.has(chat.id);
        const legacyUntil = mainChat ? snoozedAgents().get(chat.id) : undefined;
        const previousRow = previous.get(key);
        const reconnecting = Boolean(
          thread.activity.reconnecting || ref?.reconnecting || input.model.reconnecting(serverId),
        );
        const activity = sidebarThreadActivity({ ...thread.activity, reconnecting }, previousRow?.activity, Date.now());
        const legacySnooze =
          legacyUntil === undefined ? undefined : sidebarLegacySnooze(legacySnoozes.get(key), legacyUntil, activity);
        if (legacySnooze) legacySnoozes.set(key, legacySnooze);
        const preference = sidebarThreadPreference({ stored, activity, legacyPinned, legacySnooze });
        const display = retainReconnectingThread(
          { activity, title: mainChat ? activity.title || thread.title : thread.title, reconnectAt: undefined },
          previousRow,
          untrack(snoozeClock),
        );
        current.set(key, display);
        const update = (patch: SidebarThreadPreference) => input.model.update(serverId, agentId, thread.id, patch);
        const row: ThreadRow = {
          key,
          chat,
          id: thread.id,
          serverId,
          agentId,
          ...display,
          server: machines.length > 1 ? machines.find((machine) => machine.id === serverId)?.name : undefined,
          preference,
          stored,
          storedSnooze: stored.snoozed,
          legacyUntil: legacySnooze?.until,
          settle: () => settleRows([row], `sidebar-thread-settle:${key}`),
          update: (patch) => {
            if (legacySnooze && "snoozed" in patch) unsnoozeAgent(chat.id);
            update(patch);
          },
          togglePin: () => {
            // A pin of the agent hides it from "Unpinned" places, so Unpin removes it also in "All machines".
            if (mainChat && (legacyPinned || !props.allMachines)) {
              const ref = { kind: "agent", id: chat.id } as const;
              if (legacyPinned) props.onUnpin(ref);
              else if (!preference.pinned) props.onPin(ref);
              if (stored.pinned !== undefined) update({ pinned: undefined });
            } else update({ pinned: !preference.pinned });
          },
          open: () => {
            if (!mainChat && props.agentThreads) props.agentThreads.onOpen(chat.id, thread.id);
            else if (!own && ref) props.allMachines?.onOpenAgent(ref.serverId, ref.agentId);
            else if (props.threadLanes) props.threadLanes.onOpenThread(agentId, MAIN_THREAD_ID);
            else if (activeSide) props.agentThreads?.onOpen(agentId, MAIN_THREAD_ID);
            else props.onSelectAgent(agentId);
          },
          current: props.activeAgentId === chat.id && (activeSide ?? MAIN_THREAD_ID) === thread.id,
        };
        rows.push(row);
      }
    }
    previous = current;
    return rows;
  });
}

function formatDuration(
  milliseconds: number,
  t: ReturnType<typeof useText>["t"],
  format: ReturnType<typeof useText>["format"],
) {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000));
  if (minutes < 60) return t("sidebar.lanes.minutes", { value: format.number(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("sidebar.lanes.hours", { value: format.number(hours) });
  return t("sidebar.dock.days", { value: format.number(Math.floor(hours / 24)) });
}

function useShelfRowMeta(row: () => ThreadRow, shelf: () => SidebarShelf) {
  const { props, snoozeClock } = useSidebarScope();
  const { t, format } = useText();
  const activity = () => row().activity;
  const preference = () => row().preference;
  const shelfClock = () => row().reconnectAt ?? snoozeClock();
  const snoozed = () => activeThreadSnooze(activity(), preference().snoozed, shelfClock(), preference().serverDecides);
  const settled = () => sidebarThreadShelf(activity(), { ...preference(), pinned: false }, shelfClock()) === "settled";
  /**
   * The state word of the second line. The header of Working, Done and Snoozed already names
   * the state, so only a row in Pinned or Needs you, which mix states, names its own.
   */
  const status = () => {
    if (activity().reconnecting) return t("sidebar.thread.reconnecting");
    if (shelf() !== "pinned" && shelf() !== "needs") return undefined;
    if (snoozed()) return t(titleKeys.snoozed);
    return t(settled() ? titleKeys.settled : phaseKeys[activity().phase]);
  };
  /** The time at the right edge of the row: the time since the state started, or the snooze time left. */
  const time = () => {
    if (activity().reconnecting) return undefined;
    if (snoozed()) {
      const left = (preference().snoozed?.until ?? 0) - snoozeClock() + 59_999;
      return t("sidebar.thread.timeLeft", { time: formatDuration(left, t, format) });
    }
    const at = activity().phase === "working" ? activity().startedAt : activity().eventAt;
    return at ? formatDuration(snoozeClock() - at, t, format) : undefined;
  };
  const subagents = () => (activity().reconnecting ? undefined : activity().subagents);
  const mainOwnAgent = () => row().id === MAIN_THREAD_ID && !props.allMachines;
  const wake = () => row().update(sidebarThreadWakePatch());
  const toggleSettled = () => {
    if (settled()) row().update(sidebarThreadUnsettlePatch(Date.now()));
    else row().settle();
  };
  const snooze = (preset: (typeof snoozePresets)[number][0]) => {
    row().update(sidebarThreadSnoozePatch(preset, activity(), Date.now()));
  };
  /** The machine of the row. The row marks it only while the list shows more than one machine. */
  const machine = () => props.serverMenu?.servers.find((server) => server.name === row().server);
  return {
    activity,
    preference,
    snoozed,
    settled,
    status,
    time,
    subagents,
    mainOwnAgent,
    wake,
    toggleSettled,
    snooze,
    machine,
  };
}

/** Shelves where settling is the main job, so the row keeps its check on hover. Settled keeps it to undo. */
const settleShelves: ReadonlySet<SidebarShelf> = new Set(["needs", "done", "settled"]);

function SidebarShelfActions(actionProps: {
  row: () => ThreadRow;
  meta: ReturnType<typeof useShelfRowMeta>;
  shelf: () => SidebarShelf;
}) {
  const { props } = useSidebarScope();
  const { t } = useText();
  const row = actionProps.row;
  const { preference, snoozed, settled, mainOwnAgent, wake, toggleSettled, snooze } = actionProps.meta;
  return (
    <div class="sidebar-thread-actions">
      {/* A bot's own chat row starts a new thread with that bot from a plus, as the bot rows of the list do. */}
      <Show when={mainOwnAgent() && props.onNewAgentThread}>
        {(start) => (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            class="sidebar-thread-action sidebar-thread-new"
            aria-label={`${t("sidebar.agentMenu.newThread")}, ${row().chat.agent.name}`}
            title={t("sidebar.agentMenu.newThread")}
            onClick={(event: MouseEvent) => {
              event.stopPropagation();
              start()(row().chat.id);
            }}
          >
            <Plus aria-hidden="true" />
          </Button>
        )}
      </Show>
      {/* Hover shows few buttons: snooze lives in the more menu, except on a snoozed row, where waking is the job. */}
      <Show when={actionProps.shelf() === "snoozed"}>
        <DropdownMenu.Root placement="bottom-end" gutter={4}>
          <DropdownMenu.Trigger
            as={Button}
            type="button"
            variant="ghost"
            size="icon-xs"
            class="sidebar-thread-action"
            aria-label={t("sidebar.snooze.menu")}
          >
            <Clock3 aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="ui-action-menu agent-context-menu">
              <Show
                when={snoozed()}
                fallback={
                  <For each={snoozePresets}>
                    {([preset, label]) => (
                      <DropdownMenu.Item onSelectAfterClose={() => snooze(preset)}>{t(label)}</DropdownMenu.Item>
                    )}
                  </For>
                }
              >
                <DropdownMenu.Item onSelectAfterClose={wake}>{t("sidebar.snooze.wake")}</DropdownMenu.Item>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Show>
      <Show when={settleShelves.has(actionProps.shelf())}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          class="sidebar-thread-action"
          aria-label={t(settled() ? "sidebar.thread.unsettle" : "sidebar.thread.settle")}
          onClick={toggleSettled}
        >
          <Check aria-hidden="true" />
        </Button>
      </Show>
      <DropdownMenu.Root placement="bottom-end" gutter={4}>
        <DropdownMenu.Trigger
          as={Button}
          type="button"
          variant="ghost"
          size="icon-xs"
          class="sidebar-thread-action"
          aria-label={t("sidebar.thread.actions", { title: row().title, agent: row().chat.agent.name })}
        >
          <Ellipsis aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="ui-action-menu agent-context-menu">
            <DropdownMenu.Item onSelectAfterClose={() => row().togglePin()}>
              {t(preference().pinned ? "sidebar.unpin" : "sidebar.pin")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelectAfterClose={toggleSettled}>
              {t(settled() ? "sidebar.thread.unsettle" : "sidebar.thread.settle")}
            </DropdownMenu.Item>
            <Show
              when={snoozed()}
              fallback={
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger>{t("sidebar.snooze.menu")}</DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent class="ui-action-menu agent-context-menu">
                      <For each={snoozePresets}>
                        {([preset, label]) => (
                          <DropdownMenu.Item onSelectAfterClose={() => snooze(preset)}>{t(label)}</DropdownMenu.Item>
                        )}
                      </For>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              }
            >
              <DropdownMenu.Item onSelectAfterClose={wake}>{t("sidebar.snooze.wake")}</DropdownMenu.Item>
            </Show>
            <Show when={mainOwnAgent() && props.onNewAgentThread}>
              {(start) => (
                <DropdownMenu.Item onSelectAfterClose={() => start()(row().chat.id)}>
                  {t("sidebar.agentMenu.newThread")}
                </DropdownMenu.Item>
              )}
            </Show>
            <Show when={mainOwnAgent()}>
              <DropdownMenu.Item onSelectAfterClose={() => props.onEditAgent(row().chat.id)}>
                {t("sidebar.agentMenu.edit")}
              </DropdownMenu.Item>
            </Show>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/** The name of the folder of a chat, or undefined for a chat in none. */
function useFolderName() {
  const { assignedSectionId, customSectionById } = useSidebarScope();
  return (chatId: string) => customSectionById().get(assignedSectionId(chatId))?.name;
}

/**
 * The box of a shelf row. The "Pinned" shelf replaces the pinned tiles, so a row of a pinned agent
 * opens the agent menu on a right click, as its tile did.
 */
function SidebarShelfRowBox(boxProps: {
  chat: ThreadRow["chat"];
  class: string;
  botKey?: string | undefined;
  children: JSX.Element;
}) {
  const { props, resolvedPinnedItems } = useSidebarScope();
  const pinned = () =>
    !props.allMachines &&
    resolvedPinnedItems().some((item) => item.chat.kind === "agent" && item.chat.id === boxProps.chat.id);
  return (
    <Show
      when={pinned()}
      fallback={
        <div class={boxProps.class} data-shelf-bot={boxProps.botKey}>
          {boxProps.children}
        </div>
      }
    >
      <ContextMenu.Root modal={false}>
        <ContextMenu.Trigger as="div" class={boxProps.class} data-shelf-bot={boxProps.botKey}>
          {boxProps.children}
        </ContextMenu.Trigger>
        <SidebarAgentContextMenu agent={boxProps.chat.agent} pinned />
      </ContextMenu.Root>
    </Show>
  );
}

function SidebarShelfRow(rowProps: { row: ThreadRow; shelf: SidebarShelf }) {
  const { props } = useSidebarScope();
  const { t } = useText();
  const row = () => rowProps.row;
  const meta = useShelfRowMeta(row, () => rowProps.shelf);
  const { activity, status, time, subagents, machine } = meta;
  const folderName = useFolderName();
  const [rowElement, setRowElement] = createSignal<HTMLElement>();
  return (
    <SidebarShelfRowBox chat={row().chat} class="sidebar-shelf-row">
      <Button
        ref={setRowElement}
        variant="ghost"
        type="button"
        class={["sidebar-chat-row sidebar-thread-open", { "sidebar-chat-active": row().current }]}
        aria-current={row().current ? "page" : undefined}
        data-unread={activity().unread ? "" : undefined}
        data-shelf-chat={`agent:${row().chat.id}`}
        onClick={() => row().open()}
      >
        <span class="sidebar-chat-avatar">
          <AgentAvatar agent={row().chat.agent} motion="idle" />
        </span>
        <span class="sidebar-chat-copy">
          <strong class="sidebar-thread-title">
            {row().chat.agent.name}
            <Show when={folderName(row().chat.id)}>
              {(folder) => <span class="sidebar-folder-label"> {folder()}</span>}
            </Show>
          </strong>
          <span class="sidebar-thread-line">
            <span class="sidebar-thread-agent">{row().title}</span>
            <Show when={status() || subagents()}>
              <span class="sidebar-thread-sep" aria-hidden="true">
                ·
              </span>
              <span class="sidebar-thread-status" data-phase={activity().reconnecting ? undefined : activity().phase}>
                {status()}
                <Show when={subagents()}>
                  {(count) => (
                    <>
                      {status() ? " · " : ""}
                      {t("sidebar.thread.subagents", { count: count() })}
                    </>
                  )}
                </Show>
              </span>
            </Show>
          </span>
          <Show when={activity().unread}>
            <span class="sr-only">{t("sidebar.chat.unread")}</span>
          </Show>
        </span>
        <Show when={time()}>
          {(value) => (
            <span class="sidebar-thread-time-end" data-phase={activity().phase}>
              {value()}
            </span>
          )}
        </Show>
        <Show when={machine()}>
          {(server) => (
            <span class="sidebar-chat-server" title={server().name} aria-hidden="true">
              <ServerMark server={server()} />
            </span>
          )}
        </Show>
      </Button>
      <Show when={props.agentThreads}>
        {(model) => (
          <SidebarAgentThreads
            cardOnly
            model={model()}
            agentId={row().chat.id}
            agentName={row().chat.agent.name}
            row={rowElement()}
            menuOpen={false}
          />
        )}
      </Show>
      <SidebarShelfActions row={row} meta={meta} shelf={() => rowProps.shelf} />
    </SidebarShelfRowBox>
  );
}

/** One session hanging on the branch line under a grouped bot row in a shelf. */
function SidebarShelfTreeSession(sessionProps: { row: ThreadRow; shelf: SidebarShelf }) {
  const { t } = useText();
  const { props } = useSidebarScope();
  const row = () => sessionProps.row;
  const meta = useShelfRowMeta(row, () => sessionProps.shelf);
  const { activity, status, time, subagents, snoozed, settled } = meta;
  /** The state word of the row, as in the inline list of a bot: Needs you, Working, Idle or Done. */
  const label = () => {
    if (activity().reconnecting) return status();
    if (snoozed()) return t(titleKeys.snoozed);
    if (settled() && activity().phase !== "idle") return t(titleKeys.settled);
    return t(sessionLabelKeys[activity().phase]);
  };
  /** As in the inline list of a bot, the spinning mark already says Working. */
  const quiet = () => activity().phase === "working" && !activity().reconnecting && !subagents();
  /** Only the selected session shows its progress line, when its thread has one. */
  const progress = () =>
    row().current
      ? props.agentThreads?.threads(row().chat.id).find((thread) => thread.id === row().id)?.progress
      : undefined;
  return (
    <ThreadPreviewCard
      model={props.agentThreads}
      agentId={row().chat.id}
      taskId={row().id}
      title={row().title}
      onOpen={() => row().open()}
      class="sidebar-shelf-tree-row"
    >
      <Button
        variant="ghost"
        type="button"
        class="sidebar-tree-session"
        aria-current={row().current ? "page" : undefined}
        data-state={sidebarSessionMark(activity())}
        data-unread={activity().unread ? "" : undefined}
        onClick={() => row().open()}
      >
        <span class="sidebar-session-mark" aria-hidden="true" />
        <span class="sidebar-session-copy">
          <span class="sidebar-tree-title">{row().title}</span>
          <Show when={progress()}>
            {(line) => (
              <span class="sidebar-session-progress" dir="auto">
                {line()}
              </span>
            )}
          </Show>
        </span>
        <span
          class={quiet() ? "sr-only" : "sidebar-session-label"}
          data-phase={activity().reconnecting ? undefined : activity().phase}
        >
          {label()}
          <Show when={subagents()}>
            {(count) => (
              <>
                {" · "}
                {t("sidebar.thread.subagents", { count: count() })}
              </>
            )}
          </Show>
        </span>
        <Show when={time()}>
          {(value) => (
            <span class="sidebar-tree-age" data-phase={activity().phase}>
              {value()}
            </span>
          )}
        </Show>
        <Show when={activity().unread}>
          <span class="sr-only">{t("sidebar.chat.unread")}</span>
        </Show>
      </Button>
      <SidebarShelfActions row={row} meta={meta} shelf={() => sessionProps.shelf} />
    </ThreadPreviewCard>
  );
}

/**
 * A bot with multiple sessions in one shelf: one bot row on top, with its sessions hanging on the
 * same branch line used in Folders. Groups start collapsed and expand or collapse only when clicked.
 */
function SidebarShelfBotGroup(groupProps: { group: ShelfBotGroup<ThreadRow>; lead: ThreadRow; shelf: SidebarShelf }) {
  const { props, shelfBotThreadsOpen, toggleShelfBotThreads } = useSidebarScope();
  const { t } = useText();
  const folderName = useFolderName();
  const [showAll, setShowAll] = createSignal(false);
  const [rowElement, setRowElement] = createSignal<HTMLElement>();
  const lead = () => groupProps.lead;
  const botId = () => (props.allMachines ? groupProps.group.key : lead().chat.id);
  const open = () => shelfBotThreadsOpen(groupProps.shelf, botId());
  const toggleOpen = () => toggleShelfBotThreads(groupProps.shelf, botId());
  const leadMeta = useShelfRowMeta(lead, () => groupProps.shelf);
  const anyUnread = () => groupProps.group.rows.some((row) => row.activity.unread && !row.current);
  const subtitle = () => (open() ? undefined : lead().title);
  const list = createMemo(() =>
    sidebarShelfGroupSessions({
      rows: groupProps.group.rows,
      open: open(),
      showAll: showAll(),
      limit: THREAD_LIST_LIMIT,
    }),
  );
  return (
    <SidebarShelfRowBox
      chat={lead().chat}
      class="sidebar-chat-item sidebar-shelf-bot-group"
      botKey={groupProps.group.key}
    >
      <Button
        ref={setRowElement}
        variant="ghost"
        type="button"
        class="sidebar-chat-row sidebar-chat-tree sidebar-thread-open sidebar-shelf-bot-head"
        aria-expanded={open() ? "true" : "false"}
        data-unread={anyUnread() ? "" : undefined}
        data-shelf-chat={`agent:${lead().chat.id}`}
        onClick={toggleOpen}
      >
        <span class="sidebar-chat-avatar">
          <AgentAvatar agent={lead().chat.agent} motion="idle" />
        </span>
        <span class="sidebar-chat-copy">
          <strong class="sidebar-thread-title">
            {lead().chat.agent.name}
            <Show when={folderName(lead().chat.id)}>
              {(folder) => <span class="sidebar-folder-label"> {folder()}</span>}
            </Show>
          </strong>
          <Show when={subtitle()}>
            {(line) => (
              <span class="sidebar-thread-line">
                <span class="sidebar-thread-agent">{line()}</span>
              </span>
            )}
          </Show>
          <Show when={anyUnread()}>
            <span class="sr-only">{t("sidebar.chat.unread")}</span>
          </Show>
        </span>
        <Show when={!open() && leadMeta.time()}>
          {(value) => (
            <span class="sidebar-thread-time-end" data-phase={lead().activity.phase}>
              {value()}
            </span>
          )}
        </Show>
        <Show when={leadMeta.machine()}>
          {(server) => (
            <span class="sidebar-chat-server" title={server().name} aria-hidden="true">
              <ServerMark server={server()} />
            </span>
          )}
        </Show>
      </Button>
      <Show when={!open() && props.agentThreads}>
        {(model) => (
          <SidebarAgentThreads
            cardOnly
            model={model()}
            agentId={lead().chat.id}
            agentName={lead().chat.agent.name}
            row={rowElement()}
            menuOpen={false}
          />
        )}
      </Show>
      <Show when={open()}>
        <ul
          class="sidebar-tree-list sidebar-shelf-tree-list"
          aria-label={t("sidebar.threads.label", { name: lead().chat.agent.name })}
        >
          <For each={list().shown} keyed={(row) => row.key}>
            {(row) => <SidebarShelfTreeSession row={row()} shelf={groupProps.shelf} />}
          </For>
          <Show when={list().pill}>
            <li>
              <Button
                variant="ghost"
                type="button"
                class="sidebar-thread-more sidebar-tree-more"
                aria-expanded={showAll() ? "true" : "false"}
                onClick={() => setShowAll((was) => !was)}
              >
                <span>
                  {showAll() ? t("sidebar.threads.less") : t("sidebar.threads.more", { count: list().hidden })}
                </span>
              </Button>
            </li>
          </Show>
        </ul>
      </Show>
    </SidebarShelfRowBox>
  );
}

function applyPreferenceUpdates(model: SidebarActiveThreads, entries: readonly SidebarThreadPreferenceUpdate[]) {
  if (entries.length === 0) return;
  if (model.updateMany) {
    model.updateMany(entries);
    return;
  }
  for (const entry of entries) {
    model.update(entry.serverId, entry.agentId, entry.threadId, entry.patch);
  }
}

function SidebarThreadShelfGroup(group: {
  shelf: SidebarShelf;
  rows: readonly ThreadRow[];
  channels: readonly SidebarChatItem[];
  onSettleAll?: (() => void) | undefined;
}) {
  const { t, format } = useText();
  const { props } = useSidebarScope();
  const folderName = useFolderName();
  const id = () => sidebarThreadShelfOpenId(group.shelf);
  const name = () => t(titleKeys[group.shelf]);
  const open = () => !props.collapsedSectionIds.includes(id());
  const count = () => group.rows.length + group.channels.length;
  const unread = () =>
    group.rows.some((row) => row.activity.unread) ||
    group.channels.some((chat) => chat.kind === "channel" && chat.channel.unreadCount > 0);
  return (
    <section class="sidebar-dock-group" aria-label={name()} data-dock-group={id()}>
      <Show
        when={group.onSettleAll}
        fallback={
          <header>
            <Button
              variant="ghost"
              type="button"
              class="sidebar-section-toggle sidebar-dock-head"
              aria-expanded={open() ? "true" : "false"}
              aria-controls={`sidebar-section-body-${id()}`}
              onClick={() => props.onToggleSection(id())}
            >
              <SidebarDockHeadContent name={name()} count={count()} open={open()} unread={unread()} />
            </Button>
          </header>
        }
      >
        {(settleAll) => (
          <header class="sidebar-shelf-head" data-has-action="">
            <Button
              variant="ghost"
              type="button"
              class="sidebar-section-toggle sidebar-dock-head"
              aria-expanded={open() ? "true" : "false"}
              aria-controls={`sidebar-section-body-${id()}`}
              onClick={() => props.onToggleSection(id())}
            >
              <span class="sidebar-dock-name">{name()}</span>
              <Show when={!open() && unread()}>
                <span class="sr-only">{t("sidebar.chat.unread")}</span>
              </Show>
            </Button>
            <Button type="button" variant="ghost" class="sidebar-shelf-action" onClick={() => settleAll()()}>
              {t("sidebar.thread.settleAll")}
            </Button>
            <span class="sidebar-dock-count" data-open={open() ? "" : undefined} aria-hidden="true">
              {format.number(count())}
            </span>
            <ChevronRight
              class={`sidebar-dock-chevron${open() ? " sidebar-dock-chevron-open" : ""}`}
              aria-hidden="true"
            />
          </header>
        )}
      </Show>
      <SidebarChatBody id={id()} open={open()}>
        <div class="sidebar-chat-rows">
          <For each={sidebarShelfBotGroups(group.rows)} keyed={(botGroup) => botGroup.key}>
            {(botGroup) => {
              const first = () => botGroup().rows[0];
              return (
                <Show when={first()}>
                  {(lead) => (
                    <Show
                      when={botGroup().rows.length > 1}
                      fallback={<SidebarShelfRow row={lead()} shelf={group.shelf} />}
                    >
                      <SidebarShelfBotGroup group={botGroup()} lead={lead()} shelf={group.shelf} />
                    </Show>
                  )}
                </Show>
              );
            }}
          </For>
        </div>
        <SidebarChatRows
          chats={group.channels}
          pinned={group.shelf === "pinned"}
          folder={(chat) => folderName(chat.id)}
          tree={false}
        />
      </SidebarChatBody>
    </section>
  );
}

/**
 * The sessions of every folder by state: Pinned, Needs you, Working, Done and Snoozed. A settled
 * session has no shelf. The user reaches it under its bot in the folders below.
 */
export function SidebarThreadShelves(input: { chats: readonly SidebarChatItem[]; model: SidebarActiveThreads }) {
  const { props, snoozeClock, resolvedPinnedItems } = useSidebarScope();
  const rows = useThreadRows(input);
  const settleRows = useSettleRows(input);
  createEffect(
    () => {
      const now = snoozeClock();
      return rows().flatMap<{ update: ThreadRow["update"]; patch: SidebarThreadPreference }>((row) => {
        const patch = sidebarStaleThreadPatch({
          activity: row.activity,
          settledAt: row.preference.settledAt,
          serverDecides: row.preference.serverDecides,
          snoozed: row.storedSnooze,
          now,
        });
        return patch ? [{ update: row.update, patch }] : [];
      });
    },
    (woken) => {
      for (const { update, patch } of woken) update(patch);
    },
  );
  const groups = createMemo(() => {
    const now = snoozeClock();
    const byShelf = new Map<SidebarShelf, { rows: ThreadRow[]; channels: SidebarChatItem[] }>(
      sidebarThreadShelfGroups(rows(), now).map((group) => [group.shelf, { rows: group.rows, channels: [] }]),
    );
    const pinned = resolvedPinnedItems().filter((item) => item.chat.kind === "channel");
    const pinIds = new Set(pinned.map((item) => item.chat.id));
    byShelf.get("pinned")?.channels.push(...pinned.map((item) => item.chat));
    for (const chat of input.chats) {
      if (chat.kind !== "channel" || pinIds.has(chat.id)) continue;
      const shelf = props.channelWaits?.[chat.id]
        ? "needs"
        : chat.channel.activeTasks > 0
          ? "working"
          : chat.channel.unreadCount > 0
            ? "done"
            : undefined;
      if (shelf) byShelf.get(shelf)?.channels.push(chat);
    }
    byShelf.delete("settled");
    return [...byShelf].map(([shelf, group]) => ({ shelf, ...group }));
  });
  return (
    <div class="sidebar-dock">
      <For each={groups()} keyed={(group) => group.shelf}>
        {(group) => (
          <Show when={group().rows.length || group().channels.length}>
            <SidebarThreadShelfGroup
              shelf={group().shelf}
              rows={group().rows}
              channels={group().channels}
              onSettleAll={
                group().shelf === "done" && group().rows.length > 0
                  ? () => settleRows(group().rows, "sidebar-thread-settle-all")
                  : undefined
              }
            />
          </Show>
        )}
      </For>
    </div>
  );
}
