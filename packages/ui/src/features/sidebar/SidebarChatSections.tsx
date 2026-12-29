import { THREAD_SNOOZE_PRESETS, type ThreadSnoozePreset, threadSnoozeUntil } from "@pokebots/contracts/ipc";
import {
  type ChatSectionItem,
  type ChatVisits,
  chatFailed,
  chatListText,
  chatPlaceState,
  chatState,
  chatVisitsAfter,
  SETTLED_PAGE_SIZE,
} from "@pokebots/team-client/chat-state";
import {
  AlarmClock,
  Button,
  buttonVariants,
  Check,
  ChevronRight,
  ContextMenu,
  RotateCcw,
  Square,
  toast,
} from "@pokebots/ui";
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { QueueWaitText, QueueWaitTime, queueStatusLabel } from "../conversation/QueueWaitStatus";
import { ChatListLoadMore } from "../conversation/threads/AgentSessions";
import { ChatActivityMark, chatActivityLabel } from "../conversation/threads/ChatActivityMark";
import { chatAttentionLabel } from "../conversation/threads/chat-groups";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { SidebarBuiltInHead } from "./SidebarBuiltInHead";
import { createSidebarRowMemory, holdSidebarChatVisits, type ShownSidebarRow } from "./sidebar-chat-memory";
import { groupSidebarChats, type SidebarChatGroup, sidebarChatItem } from "./sidebar-chat-sections";
import { useSidebarScope } from "./sidebar-scope";
import { SNOOZE_PRESET_LABELS, snoozeRemainingLabel, snoozeRemainingTitle } from "./sidebar-snooze";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadDisplay,
  type SidebarThreadPreference,
  sidebarEventTime,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadSettlePatch,
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
  sidebarThreadUnsnoozePatch,
} from "./sidebar-thread-shelves";
import { SIDEBAR_SETTLED_SECTION_ID } from "./sidebar-top-order";
import type { SidebarActiveThreads, SidebarChatItem, SidebarThreadPreferenceUpdate } from "./sidebar-types";

type AgentChat = Extract<SidebarChatItem, { kind: "agent" }>;

/** One chat of an agent: its own chat (`main`) or a side thread. */
interface ChatRow extends SidebarThreadDisplay {
  key: string;
  chat: AgentChat;
  /** The thread id: `main` for the agent's own chat. */
  id: string;
  serverId: string | undefined;
  agentId: string;
  /** The chat is on the server in view, so its actions work here. */
  own: boolean;
  preference: SidebarThreadPreference;
  closed: boolean;
  open: () => void;
  current: boolean;
}

type SectionRow = ChatRow & ChatSectionItem;

/**
 * Needs you, Done and Working start open. Save each ID when closed.
 * Snoozed and Settled start closed. Save each ID when open.
 */
const SECTION_IDS = {
  needsYou: "chat-section:needsYou:closed",
  working: "chat-section:working:closed",
  done: "chat-section:done:closed",
  snoozed: "chat-section:snoozed:open",
  settled: "chat-section:settled:open",
} as const satisfies Record<SidebarChatGroup, string>;

/** The sections that are closed until the member opens them. */
const CLOSED_BY_DEFAULT: ReadonlySet<SidebarChatGroup> = new Set(["snoozed", "settled"]);
/** How long ⌘Z can undo the last settle: about as long as its toast shows. */
const UNDO_MS = 8_000;

function applyPreferenceUpdates(model: SidebarActiveThreads, entries: readonly SidebarThreadPreferenceUpdate[]) {
  if (entries.length === 0) return;
  if (model.updateMany) {
    model.updateMany(entries);
    return;
  }
  for (const entry of entries) model.update(entry.serverId, entry.agentId, entry.threadId, entry.patch);
}

/** The agent chats of the list, each with its side threads, as rows for the rule. */
function useChatRows(input: { chats: () => readonly SidebarChatItem[]; model: () => SidebarActiveThreads }) {
  const { props, resolvedPinnedItems, clock } = useSidebarScope();
  const { t } = useText();
  // Hosts with no start or wait time use the moment this client first saw the change.
  const memory = createSidebarRowMemory();
  return createMemo(() => {
    const shown = new Map<string, ShownSidebarRow>();
    const machines = props.serverMenu?.servers ?? [];
    const rows: ChatRow[] = [];
    const chats = new Map(
      [...resolvedPinnedItems().map((item) => item.chat), ...input.chats()].map((chat) => [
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
        input.model().main(chat.id) ??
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
          waitReason: state?.kind === "waiting" ? state.reason : undefined,
          eventAt: sidebarEventTime(chat.agent.updatedAt),
          unread: state?.kind === "unread" && state.count > 0,
        } satisfies SidebarThreadActivity);
      const sides = props.agentThreads?.activity?.(chat.id) ?? [];
      const activeSide = props.agentThreads?.openId(chat.id);
      for (const thread of [
        { id: MAIN_THREAD_ID, title: main.title || t("sidebar.lanes.mainChat"), activity: main, closed: false },
        ...sides,
      ]) {
        const key = JSON.stringify([serverId, agentId, thread.id]);
        const mainChat = thread.id === MAIN_THREAD_ID;
        const reconnecting = Boolean(
          thread.activity.reconnecting || ref?.reconnecting || input.model().reconnecting(serverId),
        );
        const previousRow = memory.previous(serverId, key, { ...thread.activity, reconnecting });
        const current = props.activeAgentId === chat.id && (activeSide ?? MAIN_THREAD_ID) === thread.id;
        const activity = sidebarThreadActivity(
          { ...thread.activity, reconnecting },
          previousRow?.activity,
          Date.now(),
          current,
        );
        const display = retainReconnectingThread(
          { activity, title: mainChat ? activity.title || thread.title : thread.title, reconnectAt: undefined },
          previousRow,
          untrack(clock),
        );
        shown.set(key, { serverId, display });
        rows.push({
          key,
          chat,
          id: thread.id,
          serverId,
          agentId,
          own,
          ...display,
          preference: input.model().preference(serverId, agentId, thread.id),
          closed: thread.closed === true,
          open: () => {
            if (!mainChat && props.agentThreads) props.agentThreads.onOpen(chat.id, thread.id);
            else if (!own && ref) props.allMachines?.onOpenAgent(ref.serverId, ref.agentId);
            else if (props.threadLanes) props.threadLanes.onOpenThread(agentId, MAIN_THREAD_ID);
            else if (activeSide) props.agentThreads?.onOpen(agentId, MAIN_THREAD_ID);
            else props.onSelectAgent(agentId);
          },
          current,
        });
      }
    }
    memory.keep(shown);
    return rows;
  });
}

/**
 * A chat the member can settle: open, and not waiting for an answer. Only the state of the chat decides, by
 * the rule that also places it, so each row in Done has the action. The state of its server does not count.
 */
function canSettle(row: ChatRow): boolean {
  return !row.closed && chatState({ ...sidebarChatItem(row), settled: "user" }) === "settled";
}

/**
 * Settle, snooze and their undo. Each action writes the rows in one change and shows a toast with Undo.
 * ⌘Z undoes the last settle or snooze while its toast shows.
 */
function useSettle(model: () => SidebarActiveThreads) {
  const { t } = useText();
  let last: { undo: () => void; at: number } | undefined;
  const undoLast = (): boolean => {
    const held = last;
    last = undefined;
    if (!held || Date.now() - held.at > UNDO_MS) return false;
    held.undo();
    return true;
  };
  const entry = (row: ChatRow, patch: SidebarThreadPreference): SidebarThreadPreferenceUpdate => ({
    serverId: row.serverId,
    agentId: row.agentId,
    threadId: row.id,
    patch,
  });
  const settle = (rows: readonly ChatRow[]): boolean => {
    const targets = rows.filter(canSettle);
    if (targets.length === 0) return false;
    const now = Date.now();
    const settles = targets.map((row) => entry(row, sidebarThreadSettlePatch(row.activity, now)));
    const undos = targets.map((row) => entry(row, sidebarThreadUndoSettlePatch(row.preference)));
    const toastId = "sidebar-chat-settle";
    const undo = () => {
      applyPreferenceUpdates(model(), undos);
      toast.dismiss(toastId);
    };
    applyPreferenceUpdates(model(), settles);
    last = { undo, at: now };
    toast.success(t("sidebar.thread.settledAll", { count: targets.length }), {
      id: toastId,
      action: {
        label: t("menu.undo"),
        onClick: () => {
          if (last?.undo === undo) last = undefined;
          applyPreferenceUpdates(model(), undos);
        },
      },
    });
    return true;
  };
  const snooze = (row: ChatRow, preset: ThreadSnoozePreset): boolean => {
    if (row.closed) return false;
    const now = Date.now();
    const until = threadSnoozeUntil(preset, now);
    const patch = entry(row, sidebarThreadSnoozePatch(row.activity, until, now));
    const undoEntry = entry(row, sidebarThreadUndoSettlePatch(row.preference));
    const toastId = "sidebar-chat-snooze";
    const undo = () => {
      applyPreferenceUpdates(model(), [undoEntry]);
      toast.dismiss(toastId);
    };
    applyPreferenceUpdates(model(), [patch]);
    last = { undo, at: now };
    toast.success(t("sidebar.snooze.done", { preset: t(SNOOZE_PRESET_LABELS[preset]) }), {
      id: toastId,
      action: {
        label: t("menu.undo"),
        onClick: () => {
          if (last?.undo === undo) last = undefined;
          applyPreferenceUpdates(model(), [undoEntry]);
        },
      },
    });
    return true;
  };
  return { settle, snooze, undoLast };
}

/** A short time: seconds under a minute, then minutes, hours and days. */
function shortTime(milliseconds: number, text: ReturnType<typeof useText>): string {
  const { t, format } = text;
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return t("sidebar.lanes.seconds", { value: format.number(seconds) });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("sidebar.lanes.minutes", { value: format.number(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("sidebar.lanes.hours", { value: format.number(hours) });
  return t("sidebar.dock.days", { value: format.number(Math.floor(hours / 24)) });
}

function SidebarChatSectionRow(cardProps: {
  row: SectionRow;
  group: SidebarChatGroup;
  now: number;
  onSettle?: (() => void) | undefined;
  onSnooze?: ((preset: ThreadSnoozePreset) => void) | undefined;
  onStop?: (() => void) | undefined;
  onRestore?: (() => void) | undefined;
}) {
  const text = useText();
  const { t } = text;
  const row = () => cardProps.row;
  const state = () => chatState(row());
  const working = () => cardProps.group === "working" && state() === "working";
  const restoreLabel = () =>
    cardProps.group === "snoozed" ? t("conversation.chats.bringBack") : t("sidebar.thread.unsettle");
  const step = () => row().activity.step ?? "working";
  const queued = () => (working() && !row().activity.reconnecting ? (row().activity.queue ?? undefined) : undefined);
  const attention = () =>
    (cardProps.group === "needsYou" || cardProps.group === "working") && state() === "needsYou"
      ? chatAttentionLabel(row().phase, row().activity.waitReason, t)
      : cardProps.group === "done" && chatFailed(row(), state())
        ? t(chatListText.failed)
        : undefined;
  const stop = () => (working() && !row().activity.reconnecting ? cardProps.onStop : undefined);
  // A chat that the member read stays in Done without the unread mark.
  const unread = () => cardProps.group === "done" && state() === "doneUnread";
  const hasAction = () => Boolean(stop() || cardProps.onSettle || cardProps.onRestore);
  const hasMenu = () => Boolean(hasAction() || cardProps.onSnooze);
  const snoozedUntil = () => (cardProps.group === "snoozed" ? row().preference.snoozed?.until : undefined);
  const workLabel = () => {
    const status = queued();
    if (status) return queueStatusLabel(status, t);
    return working() && !row().activity.reconnecting ? chatActivityLabel(step(), t) : undefined;
  };
  const label = () =>
    [
      row().title,
      row().chat.agent.name,
      row().activity.reconnecting ? t("sidebar.thread.reconnecting") : undefined,
      attention(),
      // The time is not part of the label, so a screen reader does not say it again each second.
      workLabel(),
      unread() ? t("sidebar.chat.unread") : undefined,
    ]
      .filter(Boolean)
      .join(". ");

  return (
    <ContextMenu.Root modal={false}>
      <div
        class="sidebar-work-card"
        data-state={attention() && cardProps.group !== "done" ? "needsYou" : cardProps.group}
        data-current={row().current && cardProps.group !== "settled" ? "" : undefined}
        data-action={hasAction() ? "" : undefined}
      >
        <ContextMenu.Trigger
          as="button"
          type="button"
          class={[buttonVariants({ variant: "ghost" }), "sidebar-work-open"]}
          aria-label={label()}
          aria-current={row().current ? "page" : undefined}
          data-unread={unread() ? "" : undefined}
          data-shelf-chat={working() || unread() || attention() ? `agent:${row().chat.id}` : undefined}
          onClick={() => row().open()}
        >
          <span class="sidebar-work-avatar" aria-hidden="true">
            <AgentAvatar agent={row().chat.agent} motion="idle" />
          </span>
          <span class="sidebar-work-copy" aria-hidden="true">
            <span class="sidebar-work-title" dir="auto">
              {row().title}
            </span>
            <span class="sidebar-work-meta" dir="auto">
              {row().chat.agent.name}
              <Show when={queued()}>
                {(status) => (
                  <>
                    {" · "}
                    <QueueWaitText status={status()} hideTime />
                  </>
                )}
              </Show>
            </span>
          </span>
          <span class="sidebar-work-end" aria-hidden="true">
            <Show when={queued()?.since}>
              {(since) => (
                <span class="sidebar-work-time">
                  <QueueWaitTime since={since()} />
                </span>
              )}
            </Show>
            <Show when={working() && !queued()}>
              <ChatActivityMark
                activity={step()}
                reconnecting={row().activity.reconnecting}
                threadKey={row().key}
                side="left"
              />
            </Show>
            <Show when={attention()}>{(label) => <span class="sidebar-work-attention">{label()}</span>}</Show>
            <Show
              when={snoozedUntil()}
              fallback={
                <Show when={!working() && !attention() && row().changedAt > 0}>
                  <span class="sidebar-work-time">
                    {shortTime((row().reconnectAt ?? cardProps.now) - row().changedAt, text)}
                  </span>
                </Show>
              }
            >
              {(until) => (
                <span class="sidebar-work-time" title={snoozeRemainingTitle(until(), cardProps.now, text)}>
                  {snoozeRemainingLabel(until(), cardProps.now, text)}
                </span>
              )}
            </Show>
          </span>
        </ContextMenu.Trigger>
        <Show when={hasAction()}>
          <div class="sidebar-work-actions">
            <Show when={stop()}>
              {(action) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="sidebar-work-action"
                  aria-label={t("sidebar.working.stop", { title: row().title })}
                  title={t("sidebar.working.stopShort")}
                  onClick={() => action()()}
                >
                  <Square aria-hidden="true" />
                </Button>
              )}
            </Show>
            <Show when={cardProps.onSettle}>
              {(action) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="sidebar-work-action"
                  aria-label={t("sidebar.working.settle", { title: row().title })}
                  title={t("sidebar.thread.settle")}
                  onClick={() => action()()}
                >
                  <Check aria-hidden="true" />
                </Button>
              )}
            </Show>
            <Show when={cardProps.onRestore}>
              {(action) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="sidebar-work-action"
                  aria-label={
                    cardProps.group === "snoozed"
                      ? `${restoreLabel()}: ${row().title}`
                      : t("sidebar.settled.restore", { title: row().title })
                  }
                  title={restoreLabel()}
                  onClick={() => action()()}
                >
                  <RotateCcw aria-hidden="true" />
                </Button>
              )}
            </Show>
          </div>
        </Show>
      </div>
      <Show when={hasMenu()}>
        <ContextMenu.Portal>
          <ContextMenu.Content class="agent-context-menu" aria-label={label()}>
            <Show when={cardProps.onRestore}>
              {(action) => (
                <ContextMenu.Item onSelect={() => action()()}>
                  <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{restoreLabel()}</span>
                </ContextMenu.Item>
              )}
            </Show>
            <Show when={cardProps.onSettle}>
              {(action) => (
                <ContextMenu.Item onSelect={() => action()()}>
                  <Check class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.thread.settle")}</span>
                </ContextMenu.Item>
              )}
            </Show>
            <Show when={cardProps.onSnooze}>
              {(snoozeAction) => (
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
                      <For each={THREAD_SNOOZE_PRESETS}>
                        {(preset) => (
                          <ContextMenu.Item onSelect={() => snoozeAction()(preset)}>
                            <span>{t(SNOOZE_PRESET_LABELS[preset])}</span>
                          </ContextMenu.Item>
                        )}
                      </For>
                    </ContextMenu.SubContent>
                  </ContextMenu.Portal>
                </ContextMenu.Sub>
              )}
            </Show>
            <Show when={stop()}>
              {(action) => (
                <ContextMenu.Item onSelect={() => action()()}>
                  <Square class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.working.stopShort")}</span>
                </ContextMenu.Item>
              )}
            </Show>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </Show>
    </ContextMenu.Root>
  );
}

export function useSidebarChatSections(input: {
  chats: () => readonly SidebarChatItem[];
  model: () => SidebarActiveThreads | undefined;
}) {
  const { props, clock } = useSidebarScope();
  const empty: SidebarActiveThreads = {
    main: () => undefined,
    preference: () => ({}),
    update: () => undefined,
    reconnecting: () => false,
  };
  const model = () => input.model() ?? empty;
  const rows = useChatRows({ chats: () => (input.model() ? input.chats() : []), model });
  const { settle, snooze, undoLast } = useSettle(model);
  // A settle on this device ends when newer activity comes. A host that decides wakes its chats itself.
  createEffect(
    () => {
      const now = clock();
      const target = model();
      const woken = rows().flatMap((row) => {
        const patch = sidebarStaleThreadPatch({
          activity: row.activity,
          settledAt: row.preference.settledAt,
          snoozed: row.preference.snoozed,
          serverDecides: row.preference.serverDecides,
          now,
        });
        return patch ? [{ row, patch }] : [];
      });
      return { target, woken };
    },
    ({ target, woken }) => {
      applyPreferenceUpdates(
        target,
        woken.map(({ row, patch }) => ({ serverId: row.serverId, agentId: row.agentId, threadId: row.id, patch })),
      );
    },
  );
  // Settled shows a page of rows, and adds one when the member scrolls to its end. The other sections show whole.
  const [settledPages, setSettledPages] = createSignal(1);
  // The visits of this device, by the row key (server, agent and thread). The open chat keeps its group
  // while it is open. A visit does not change the order of the rows.
  const visits = createMemo<ChatVisits>(() => {
    const now = Date.now();
    const open = rows().find((row) => row.current);
    return holdSidebarChatVisits((previous) =>
      chatVisitsAfter(
        previous,
        open && { key: open.key, state: chatPlaceState(sidebarChatItem(open), previous.get(open.key), now) },
        now,
      ),
    );
  });
  const groups = createMemo(() => groupSidebarChats(rows(), clock(), visits()));
  // ⌘⇧S settles the open chat, ⌘⇧H snoozes it for 1 hour, and ⌘Z undoes the last settle or snooze.
  onSettled(() => {
    const register = props.onShortcut;
    if (!register) return;
    const removals = [
      register("settleChat", () => {
        return settle(rows().filter((row) => row.current));
      }),
      register("snoozeChat", () => {
        const current = rows().find((row) => row.current);
        return current ? snooze(current, "hour") : false;
      }),
      register("undoSettle", undoLast),
    ];
    return () => {
      for (const remove of removals) remove();
    };
  });
  return {
    groups,
    visibleRows: (group: SidebarChatGroup) =>
      group === "settled" ? groups().settled.slice(0, settledPages() * SETTLED_PAGE_SIZE) : groups()[group],
    moreSettled: () => setSettledPages((pages) => pages + 1),
    now: clock,
    /** Settle for one card, or undefined when the card cannot be settled now. */
    settle: (row: SectionRow) => (canSettle(row) ? () => void settle([row]) : undefined),
    /** Settle for each chat of Done in one change, or undefined when fewer than two can be settled. */
    settleAll: () => {
      const targets = groups().done.filter(canSettle);
      return targets.length > 1 ? () => void settle(targets) : undefined;
    },
    /** Snooze for one card, or undefined when the chat is archived/closed. */
    snooze: (row: SectionRow) => (!row.closed ? (preset: ThreadSnoozePreset) => void snooze(row, preset) : undefined),
    restore: (row: SectionRow, snoozed: boolean) =>
      applyPreferenceUpdates(model(), [
        {
          serverId: row.serverId,
          agentId: row.agentId,
          threadId: row.id,
          patch: snoozed ? sidebarThreadUnsnoozePatch() : sidebarThreadUnsettlePatch(Date.now()),
        },
      ]),
    stop: (row: SectionRow) =>
      row.own && props.onStopChat ? () => props.onStopChat?.(row.agentId, row.id) : undefined,
    isOpen: (group: SidebarChatGroup) =>
      props.collapsedSectionIds.includes(SECTION_IDS[group]) === CLOSED_BY_DEFAULT.has(group),
    toggle: (group: SidebarChatGroup) => props.onToggleSection(SECTION_IDS[group]),
  };
}

export type SidebarChatSectionsModel = ReturnType<typeof useSidebarChatSections>;

const groupLabels = {
  needsYou: chatListText.needsYou,
  working: chatListText.working,
  done: chatListText.done,
  snoozed: chatListText.snoozed,
  settled: chatListText.settled,
} as const satisfies Record<SidebarChatGroup, string>;

/**
 * One section of the chat list. Its label is the toggle: the shared small uppercase label with the count,
 * as a folder label. The rows stay in the DOM while the section is closed, so it opens and closes with the
 * motion of the folders. Settled adds a page when the member scrolls to its end; it has no "more" row.
 */
function SidebarChatGroupSection(props: {
  group: SidebarChatGroup;
  sections: SidebarChatSectionsModel;
  /** The section that the user moves among the folders. Without it, the section keeps its place. */
  sectionId?: string;
}) {
  const { dragOffset, sectionDragClasses, topOrderMovable } = useSidebarScope();
  const { t } = useText();
  const movableId = () => (topOrderMovable() ? props.sectionId : undefined);
  const bodyId = createUniqueId();
  const count = () => props.sections.groups()[props.group].length;
  const rows = createMemo(() => props.sections.visibleRows(props.group));
  const open = () => props.sections.isOpen(props.group);
  // A closed Done section with an unread chat shows its label in the stronger text, as a closed folder does.
  const unread = () =>
    props.group === "done" && props.sections.groups().done.some((row) => chatState(row) === "doneUnread");
  return (
    <Show when={count() > 0}>
      <section
        class={["sidebar-work-section sidebar-section", sectionDragClasses(movableId() ?? "")]}
        style={`--sidebar-drag-y: ${dragOffset(movableId() ?? "").y}px;`}
        aria-label={t(groupLabels[props.group])}
        data-group={props.group}
        data-section-id={movableId()}
      >
        <div class="sidebar-work-head">
          <h2>
            <SidebarBuiltInHead
              sectionId={props.sectionId}
              bodyId={bodyId}
              name={t(groupLabels[props.group])}
              count={count()}
              open={open()}
              unread={unread()}
              onToggle={() => props.sections.toggle(props.group)}
            />
          </h2>
          <Show when={props.group === "done" && props.sections.settleAll()}>
            {(settleAll) => (
              <Button type="button" variant="ghost" class="sidebar-work-settle-all" onClick={() => settleAll()()}>
                {t("sidebar.thread.settleAll")}
              </Button>
            )}
          </Show>
        </div>
        <div
          class="sidebar-section-collapse"
          data-collapsed={open() ? undefined : ""}
          aria-hidden={open() ? undefined : "true"}
          inert={open() ? undefined : true}
        >
          <div id={bodyId} class="sidebar-section-body">
            <div class="sidebar-work-cards">
              <For each={rows()} keyed={(row) => row.key}>
                {(row) => (
                  <SidebarChatSectionRow
                    row={row()}
                    group={props.group}
                    now={props.sections.now()}
                    onSettle={
                      props.group === "settled" || props.group === "snoozed" ? undefined : props.sections.settle(row())
                    }
                    onSnooze={props.sections.snooze(row())}
                    onStop={props.sections.stop(row())}
                    onRestore={
                      (props.group === "settled" || props.group === "snoozed") && !row().closed
                        ? () => props.sections.restore(row(), props.group === "snoozed")
                        : undefined
                    }
                  />
                )}
              </For>
              <Show when={open() && count() > rows().length}>
                <ChatListLoadMore onMore={() => props.sections.moreSettled()} />
              </Show>
            </div>
          </div>
        </div>
      </section>
    </Show>
  );
}

/** Requests come before Done and Working. Snoozed sits quietly below them, collapsed by default. */
export function SidebarWorkingSection(props: { sections: SidebarChatSectionsModel }) {
  return (
    <>
      <SidebarChatGroupSection sections={props.sections} group="needsYou" />
      <SidebarChatGroupSection sections={props.sections} group="done" />
      <SidebarChatGroupSection sections={props.sections} group="working" />
      <SidebarChatGroupSection sections={props.sections} group="snoozed" />
    </>
  );
}

/** Settled: over the folders, until the user moves it among them. */
export function SidebarSettledSection(props: { sections: SidebarChatSectionsModel }) {
  return <SidebarChatGroupSection sections={props.sections} group="settled" sectionId={SIDEBAR_SETTLED_SECTION_ID} />;
}
