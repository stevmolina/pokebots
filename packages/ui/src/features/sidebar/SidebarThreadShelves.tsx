import { SIDEBAR_PEOPLE_SECTION_ID } from "@pokebots/contracts/ipc";
import { Button, Check, Clock3, DropdownMenu, Ellipsis } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, For, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { ServerMark } from "../servers/ServerRail";
import { SidebarChannelRow } from "./SidebarChannelRow";
import { SidebarChatBody, SidebarChatRows } from "./SidebarChatDock";
import { SidebarDockHeadContent } from "./SidebarDockHead";
import { SidebarHiddenGroup } from "./SidebarHiddenGroup";
import { SidebarPeopleSection } from "./SidebarPeopleSection";
import { sidebarChatTime } from "./SidebarChatRow";
import { useSidebarScope } from "./sidebar-scope";
import {
  activeThreadSettle,
  activeThreadSnooze,
  retainReconnectingThread,
  type SidebarShelf,
  type SidebarThreadActivity,
  type SidebarThreadDisplay,
  type SidebarThreadPreference,
  sidebarEventTime,
  sidebarShelfOrder,
  sidebarShelfSortTime,
  sidebarThreadShelf,
  threadSnoozeUntil,
} from "./sidebar-thread-shelves";
import type { SidebarActiveThreads, SidebarChatItem } from "./sidebar-types";

type AgentChat = Extract<SidebarChatItem, { kind: "agent" }>;

interface ThreadRow extends SidebarThreadDisplay {
  key: string;
  chat: AgentChat;
  id: string;
  server?: string | undefined;
  preference: SidebarThreadPreference;
  storedSnooze: SidebarThreadPreference["snoozed"];
  update: (patch: SidebarThreadPreference) => void;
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

function useThreadRows(input: { chats: readonly SidebarChatItem[]; model: SidebarActiveThreads }) {
  const { props, resolvedPinnedItems, snoozedAgents, unsnoozeAgent, snoozeClock } = useSidebarScope();
  const { t } = useText();
  // Hosts with no start or wait timestamp use the instant this client first saw the change.
  let previous = new Map<string, SidebarThreadDisplay>();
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
        const legacyPin = mainChat && pinnedAgents.has(chat.id);
        const legacySnooze = mainChat ? snoozedAgents().get(chat.id) : undefined;
        const preference = {
          ...stored,
          pinned: stored.pinned ?? legacyPin,
          snoozed:
            stored.snoozed ??
            (legacySnooze
              ? { at: Math.max(thread.activity.eventAt, thread.activity.userAt ?? 0), until: legacySnooze }
              : undefined),
        };
        const previousRow = previous.get(key);
        const previousActivity = previousRow?.activity;
        const reconnecting = Boolean(
          thread.activity.reconnecting || ref?.reconnecting || input.model.reconnecting(serverId),
        );
        const now = Date.now();
        const phaseChanged = previousActivity?.phase !== thread.activity.phase;
        const hasNewWork = previousActivity?.workId !== thread.activity.workId;
        const activity: SidebarThreadActivity = {
          ...thread.activity,
          title: thread.activity.title ?? previousActivity?.title,
          reconnecting,
          eventAt: Math.max(
            thread.activity.eventAt,
            previousActivity?.eventAt ?? 0,
            previousActivity && (phaseChanged || hasNewWork) ? now : 0,
          ),
          startedAt:
            thread.activity.startedAt ??
            (!hasNewWork ? previousActivity?.startedAt : undefined) ??
            (thread.activity.phase === "working"
              ? previousActivity
                ? now
                : thread.activity.eventAt || now
              : undefined),
        };
        const display = retainReconnectingThread(
          { activity, title: mainChat ? activity.title || thread.title : thread.title, reconnectAt: undefined },
          previousRow,
          untrack(snoozeClock),
        );
        current.set(key, display);
        const update = (patch: SidebarThreadPreference) => input.model.update(serverId, agentId, thread.id, patch);
        rows.push({
          key,
          chat,
          id: thread.id,
          ...display,
          server: machines.length > 1 ? machines.find((machine) => machine.id === serverId)?.name : undefined,
          preference,
          storedSnooze: stored.snoozed,
          update: (patch) => {
            if (legacySnooze && "snoozed" in patch) unsnoozeAgent(chat.id);
            update(patch);
          },
          togglePin: () => {
            if (mainChat && !props.allMachines) {
              const ref = { kind: "agent", id: chat.id } as const;
              if (legacyPin) props.onUnpin(ref);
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
        });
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

function SidebarShelfRow(rowProps: { row: ThreadRow }) {
  const { props, snoozeClock } = useSidebarScope();
  const { t, format } = useText();
  const row = () => rowProps.row;
  const activity = () => row().activity;
  const preference = () => row().preference;
  const shelfClock = () => row().reconnectAt ?? snoozeClock();
  const snoozed = () => activeThreadSnooze(activity(), preference().snoozed, shelfClock());
  const settled = () => sidebarThreadShelf(activity(), { ...preference(), pinned: false }, shelfClock()) === "settled";
  const status = () => {
    if (activity().reconnecting) return t("sidebar.thread.reconnecting");
    if (snoozed()) {
      return t("sidebar.thread.statusTime", {
        status: t(titleKeys.snoozed),
        time: formatDuration((preference().snoozed?.until ?? 0) - snoozeClock() + 59_999, t, format),
      });
    }
    const label = t(settled() ? titleKeys.settled : phaseKeys[activity().phase]);
    const at = activity().phase === "working" ? activity().startedAt : activity().eventAt;
    return at
      ? t("sidebar.thread.statusTime", { status: label, time: formatDuration(snoozeClock() - at, t, format) })
      : label;
  };
  const mainOwnAgent = () => row().id === MAIN_THREAD_ID && !props.allMachines;
  const wake = () => row().update({ snoozed: undefined });
  const toggleSettled = () => {
    const now = Date.now();
    if (settled()) row().update({ settledAt: undefined, reopenedAt: now });
    else {
      row().update({ settledAt: now, reopenedAt: undefined, snoozed: undefined });
    }
  };
  const snooze = (preset: (typeof snoozePresets)[number][0]) => {
    const at = Date.now();
    row().update({
      settledAt: undefined,
      snoozed: { at, until: threadSnoozeUntil(preset, at) },
    });
  };
  /** The machine of the row. The row names it only while the list shows more than one machine. */
  const machine = () => props.serverMenu?.servers.find((server) => server.name === row().server);
  const time = () => sidebarChatTime(new Date(activity().eventAt).toISOString(), format);
  return (
    <div class="sidebar-shelf-row">
      <Button
        variant="ghost"
        type="button"
        class={["sidebar-chat-row sidebar-thread-open", { "sidebar-chat-active": row().current }]}
        aria-current={row().current ? "page" : undefined}
        data-unread={activity().unread ? "" : undefined}
        onClick={() => row().open()}
      >
        <span class="sidebar-chat-avatar">
          <AgentAvatar agent={row().chat.agent} motion="idle" />
        </span>
        <span class="sidebar-chat-copy">
          <strong class="sidebar-thread-title">{row().title}</strong>
          <span class="sidebar-thread-line">
            <span class="sidebar-thread-agent">{row().chat.agent.name}</span>
            <span class="sidebar-thread-sep" aria-hidden="true">
              ·
            </span>
            <span class="sidebar-thread-status" data-phase={activity().reconnecting ? undefined : activity().phase}>
              {status()}
              <Show when={!activity().reconnecting && activity().subagents}>
                {(count) => <> · {t("sidebar.thread.subagents", { count: count() })}</>}
              </Show>
            </span>
          </span>
          <Show when={machine()}>
            {(server) => (
              <span class="sidebar-chat-machine">
                <span class="sidebar-chat-server" aria-hidden="true">
                  <ServerMark server={server()} />
                </span>
                <span class="sidebar-chat-machine-name">{server().name}</span>
              </span>
            )}
          </Show>
          <Show when={activity().unread}>
            <span class="sr-only">{t("sidebar.chat.unread")}</span>
          </Show>
        </span>
        <span class="sidebar-chat-time">{time()}</span>
      </Button>
      <div class="sidebar-thread-actions">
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
                            <DropdownMenu.Item onSelectAfterClose={() => snooze(preset)}>
                              {t(label)}
                            </DropdownMenu.Item>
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
    </div>
  );
}

function SidebarThreadShelfGroup(group: {
  shelf: SidebarShelf;
  rows: readonly ThreadRow[];
  channels: readonly SidebarChatItem[];
  children?: JSX.Element;
}) {
  const { t } = useText();
  const { props } = useSidebarScope();
  const id = () => sidebarThreadShelfOpenId(group.shelf);
  const name = () => t(titleKeys[group.shelf]);
  const open = () => props.collapsedSectionIds.includes(id()) === (group.shelf === "settled");
  return (
    <section class="sidebar-dock-group" aria-label={name()} data-dock-group={id()}>
      <header>
        <Button
          variant="ghost"
          type="button"
          class="sidebar-section-toggle sidebar-dock-head"
          aria-expanded={open() ? "true" : "false"}
          aria-controls={`sidebar-section-body-${id()}`}
          onClick={() => props.onToggleSection(id())}
        >
          <SidebarDockHeadContent
            name={name()}
            count={group.rows.length + group.channels.length}
            open={open()}
            unread={
              group.rows.some((row) => row.activity.unread) ||
              group.channels.some((chat) => chat.kind === "channel" && chat.channel.unreadCount > 0)
            }
          />
        </Button>
      </header>
      <SidebarChatBody id={id()} open={open()}>
        <div class="sidebar-chat-rows">
          <For each={group.rows} keyed={(row) => row.key}>
            {(row) => <SidebarShelfRow row={row()} />}
          </For>
        </div>
        <SidebarChatRows chats={group.channels} pinned={group.shelf === "pinned"} tree={false} />
        {group.children}
      </SidebarChatBody>
    </section>
  );
}

export function SidebarThreadShelves(input: { chats: readonly SidebarChatItem[]; model: SidebarActiveThreads }) {
  const { props, snoozeClock, resolvedPinnedItems, orderedPeople, userHiddenAgentList } = useSidebarScope();
  const { t } = useText();
  const rows = useThreadRows(input);
  createEffect(
    () => {
      const now = snoozeClock();
      return rows().flatMap<{ update: ThreadRow["update"]; patch: SidebarThreadPreference }>((row) => {
        if (row.activity.reconnecting) return [];
        const { settledAt } = row.preference;
        const snoozed = row.storedSnooze;
        if (settledAt !== undefined && !activeThreadSettle(row.activity, settledAt)) {
          return [{ update: row.update, patch: { settledAt: undefined } }];
        }
        if (snoozed !== undefined && !activeThreadSnooze(row.activity, snoozed, now)) {
          return [{ update: row.update, patch: { snoozed: undefined } }];
        }
        return [];
      });
    },
    (woken) => {
      for (const { update, patch } of woken) update(patch);
    },
  );
  const groups = createMemo(() => {
    const now = snoozeClock();
    const byShelf = new Map<(typeof sidebarShelfOrder)[number], { rows: ThreadRow[]; channels: SidebarChatItem[] }>(
      sidebarShelfOrder.map((shelf) => [shelf, { rows: [], channels: [] }]),
    );
    for (const row of rows()) {
      const shelf = sidebarThreadShelf(row.activity, row.preference, row.reconnectAt ?? now);
      byShelf.get(shelf)?.rows.push(row);
    }
    for (const [shelf, group] of byShelf) {
      group.rows.sort(
        (a, b) =>
          sidebarShelfSortTime(shelf, b.activity, b.preference) -
            sidebarShelfSortTime(shelf, a.activity, a.preference) || a.key.localeCompare(b.key),
      );
    }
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
            : "settled";
      byShelf.get(shelf)?.channels.push(chat);
    }
    return [...byShelf].map(([shelf, group]) => ({ shelf, ...group }));
  });
  const extras = () =>
    (props.showPeople !== false && orderedPeople().length > 0) ||
    userHiddenAgentList().length > 0 ||
    props.showingArchivedChannels;
  return (
    <div class="sidebar-dock" data-view="active">
      <For each={groups()} keyed={(group) => group.shelf}>
        {(group) => (
          <Show when={group().rows.length || group().channels.length || (group().shelf === "settled" && extras())}>
            <SidebarThreadShelfGroup shelf={group().shelf} rows={group().rows} channels={group().channels}>
              <Show when={group().shelf === "settled"}>
                <SidebarPeopleSection sectionId={SIDEBAR_PEOPLE_SECTION_ID} />
                <SidebarHiddenGroup />
                <Show when={props.showingArchivedChannels}>
                  <section class="sidebar-chat-group sidebar-section" aria-label={t("sidebar.deletedChannels.title")}>
                    <h2 class="sidebar-section-name">{t("sidebar.deletedChannels.title")}</h2>
                    <For each={props.deletedChannels} fallback={<p>{t("sidebar.deletedChannels.empty")}</p>}>
                      {(channel) => <SidebarChannelRow channel={channel} />}
                    </For>
                  </section>
                </Show>
              </Show>
            </SidebarThreadShelfGroup>
          </Show>
        )}
      </For>
    </div>
  );
}
