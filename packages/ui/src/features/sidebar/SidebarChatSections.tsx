/**
 * The two chat sections of the open list. Working, on top, holds the chats that need the member, work,
 * or have output that the member did not read, as plain rows with the newest change first. Settled, at the
 * bottom and closed by default, holds the settled chats, 25 at a time. A chat that is neither shows only
 * under its bot. The shared rule (`chatState`) decides; nothing here computes a state.
 *
 * Settle is on the hover of a card, on its right-click menu and on ⌘⇧S for the open chat. Each settle
 * shows a toast with Undo, and ⌘Z undoes the last one while the toast shows.
 */

import { type ChatSectionItem, type ChatState, chatState, SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
import {
  Button,
  buttonVariants,
  Check,
  ChevronRight,
  ContextMenu,
  LoaderCircle,
  RotateCcw,
  Square,
  toast,
} from "@pokebots/ui";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { sidebarChatItem, sidebarChatSections } from "./sidebar-chat-sections";
import { useSidebarScope } from "./sidebar-scope";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadDisplay,
  type SidebarThreadPreference,
  sidebarEventTime,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadSettlePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
} from "./sidebar-thread-shelves";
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

/** The id of the Settled section in `collapsedSectionIds`: it records that the member opened it. */
const SETTLED_OPEN_ID = "chat-section:settled:open";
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
  let previous = new Map<string, SidebarThreadDisplay>();
  return createMemo(() => {
    const current = new Map<string, SidebarThreadDisplay>();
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
        const previousRow = previous.get(key);
        const reconnecting = Boolean(
          thread.activity.reconnecting || ref?.reconnecting || input.model().reconnecting(serverId),
        );
        const activity = sidebarThreadActivity({ ...thread.activity, reconnecting }, previousRow?.activity, Date.now());
        const display = retainReconnectingThread(
          { activity, title: mainChat ? activity.title || thread.title : thread.title, reconnectAt: undefined },
          previousRow,
          untrack(clock),
        );
        current.set(key, display);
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
          current: props.activeAgentId === chat.id && (activeSide ?? MAIN_THREAD_ID) === thread.id,
        });
      }
    }
    previous = current;
    return rows;
  });
}

/**
 * A chat the member can settle: their own, open, and not working or waiting for an answer. The rule
 * keeps a chat that works or waits live, whatever the member settled.
 */
function canSettle(row: ChatRow): boolean {
  return row.own && !row.closed && chatState({ ...sidebarChatItem(row), settled: "user" }) === "settled";
}

/**
 * Settle and its undo. A settle writes the rows in one change and shows a toast with Undo. ⌘Z undoes
 * the last settle while its toast shows.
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
  const settle = (rows: readonly ChatRow[]): boolean => {
    const targets = rows.filter(canSettle);
    if (targets.length === 0) return false;
    const now = Date.now();
    const entry = (row: ChatRow, patch: SidebarThreadPreference): SidebarThreadPreferenceUpdate => ({
      serverId: row.serverId,
      agentId: row.agentId,
      threadId: row.id,
      patch,
    });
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
  return { settle, undoLast };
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

/**
 * A row of the Working section, in the style of a bot row: face, bot name, a muted line with the chat
 * title and the live state, then the time and the unread dot.
 */
function SidebarWorkCard(cardProps: {
  row: SectionRow;
  state: ChatState;
  now: number;
  onSettle?: (() => void) | undefined;
  onStop?: (() => void) | undefined;
}) {
  const text = useText();
  const { t } = text;
  const row = () => cardProps.row;
  const working = () => cardProps.state === "working" && !row().activity.reconnecting;
  const status = () => {
    if (row().activity.reconnecting) return t("sidebar.thread.reconnecting");
    if (cardProps.state === "needsYou") return t("sidebar.waiting.title");
    if (cardProps.state === "working") {
      const started = row().activity.startedAt ?? row().activity.eventAt;
      return t("sidebar.working.elapsed", { time: shortTime(cardProps.now - started, text) });
    }
    return undefined;
  };
  const label = () =>
    [row().title, row().chat.agent.name, status() ?? t("sidebar.chat.unread")].filter(Boolean).join(". ");
  return (
    <ContextMenu.Root modal={false}>
      <div class="sidebar-work-card" data-state={cardProps.state} data-current={row().current ? "" : undefined}>
        <ContextMenu.Trigger
          as="button"
          type="button"
          class={[buttonVariants({ variant: "ghost" }), "sidebar-work-open"]}
          aria-label={label()}
          aria-current={row().current ? "page" : undefined}
          data-unread={cardProps.state === "doneUnread" ? "" : undefined}
          data-shelf-chat={`agent:${row().chat.id}`}
          onClick={() => row().open()}
        >
          <span class="sidebar-work-avatar" aria-hidden="true">
            <AgentAvatar agent={row().chat.agent} motion="idle" />
          </span>
          <span class="sidebar-work-copy" aria-hidden="true">
            <span class="sidebar-work-title" dir="auto">
              {row().chat.agent.name}
            </span>
            <span class="sidebar-work-meta">
              <span class="sidebar-work-agent" dir="auto">
                {row().title}
              </span>
              <Show when={status()}>
                {(value) => (
                  <span class="sidebar-work-status" data-state={cardProps.state}>
                    <Show when={working()}>
                      <LoaderCircle class="sidebar-work-spinner" aria-hidden="true" />
                    </Show>
                    {value()}
                  </span>
                )}
              </Show>
            </span>
          </span>
          <span class="sidebar-work-end" aria-hidden="true">
            <Show when={!working()}>
              <span class="sidebar-work-time">{shortTime(cardProps.now - row().changedAt, text)}</span>
            </Show>
            <Show when={cardProps.state === "doneUnread"}>
              <span class="sidebar-work-dot" />
            </Show>
          </span>
        </ContextMenu.Trigger>
        <Show when={row().own}>
          <div class="sidebar-work-actions">
            <Show when={working() ? cardProps.onStop : undefined}>
              {(stop) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="sidebar-work-action"
                  aria-label={t("sidebar.working.stop", { title: row().title })}
                  title={t("sidebar.working.stopShort")}
                  onClick={() => stop()()}
                >
                  <Square aria-hidden="true" />
                </Button>
              )}
            </Show>
            <Show when={cardProps.onSettle}>
              {(settle) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="sidebar-work-action"
                  aria-label={t("sidebar.working.settle", { title: row().title })}
                  title={t("sidebar.thread.settle")}
                  onClick={() => settle()()}
                >
                  <Check aria-hidden="true" />
                </Button>
              )}
            </Show>
          </div>
        </Show>
      </div>
      <Show when={row().own && (cardProps.onSettle || (working() && cardProps.onStop))}>
        <ContextMenu.Portal>
          <ContextMenu.Content class="agent-context-menu" aria-label={label()}>
            <Show when={cardProps.onSettle}>
              {(settle) => (
                <ContextMenu.Item onSelect={() => settle()()}>
                  <Check class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.thread.settle")}</span>
                </ContextMenu.Item>
              )}
            </Show>
            <Show when={working() ? cardProps.onStop : undefined}>
              {(stop) => (
                <ContextMenu.Item onSelect={() => stop()()}>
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

/** A row of the Settled section, as a Working row: face, bot name, chat title, the time, and Restore on hover. */
function SidebarSettledRow(rowProps: { row: SectionRow; now: number; onRestore: () => void }) {
  const text = useText();
  const { t } = text;
  const row = () => rowProps.row;
  const restorable = () => row().own && !row().closed;
  const label = () => [row().title, row().chat.agent.name].join(". ");
  return (
    <ContextMenu.Root modal={false}>
      <div class="sidebar-settled-row" data-current={row().current ? "" : undefined}>
        <ContextMenu.Trigger
          as="button"
          type="button"
          class={[buttonVariants({ variant: "ghost" }), "sidebar-work-open"]}
          aria-label={label()}
          aria-current={row().current ? "page" : undefined}
          onClick={() => row().open()}
        >
          <span class="sidebar-work-avatar" aria-hidden="true">
            <AgentAvatar agent={row().chat.agent} motion="idle" />
          </span>
          <span class="sidebar-work-copy" aria-hidden="true">
            <span class="sidebar-work-title" dir="auto">
              {row().chat.agent.name}
            </span>
            <span class="sidebar-work-meta">
              <span class="sidebar-work-agent" dir="auto">
                {row().title}
              </span>
            </span>
          </span>
          <span class="sidebar-work-end" aria-hidden="true">
            <span class="sidebar-work-time">{shortTime(rowProps.now - row().changedAt, text)}</span>
          </span>
        </ContextMenu.Trigger>
        <Show when={restorable()}>
          <div class="sidebar-work-actions">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="sidebar-work-action"
              aria-label={t("sidebar.settled.restore", { title: row().title })}
              title={t("sidebar.thread.unsettle")}
              onClick={() => rowProps.onRestore()}
            >
              <RotateCcw aria-hidden="true" />
            </Button>
          </div>
        </Show>
      </div>
      <Show when={restorable()}>
        <ContextMenu.Portal>
          <ContextMenu.Content class="agent-context-menu" aria-label={label()}>
            <ContextMenu.Item onSelect={() => rowProps.onRestore()}>
              <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.thread.unsettle")}</span>
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </Show>
    </ContextMenu.Root>
  );
}

/**
 * The chats of both sections, and what their buttons do. The list calls it once and gives the result to
 * `SidebarWorkingSection` and `SidebarSettledSection`, so the bot rows sit between the two.
 */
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
  const { settle, undoLast } = useSettle(model);
  // A settle on this device ends when newer activity comes. A host that decides wakes its chats itself.
  createEffect(
    () => {
      const now = clock();
      const target = model();
      const woken = rows().flatMap((row) => {
        const patch = sidebarStaleThreadPatch({
          activity: row.activity,
          settledAt: row.preference.settledAt,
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
  const [settledPages, setSettledPages] = createSignal(1);
  const sections = createMemo(() => sidebarChatSections(rows(), settledPages()));
  // "Working 6s" counts while a card works, so the clock ticks each second only then.
  const [now, setNow] = createSignal(Date.now());
  const anyWorking = createMemo(() => sections().working.some((row) => chatState(row) === "working"));
  // The minute clock of the scope keeps the other times fresh while no card works.
  createEffect(
    () => [anyWorking(), clock()] as const,
    ([live]) => {
      setNow(Date.now());
      if (!live) return;
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    },
  );
  // ⌘⇧S settles the open chat, and ⌘Z undoes the last settle.
  onSettled(() => {
    const register = props.onShortcut;
    if (!register) return;
    const removals = [
      register("settleChat", () => {
        return settle(rows().filter((row) => row.current));
      }),
      register("undoSettle", undoLast),
    ];
    return () => {
      for (const remove of removals) remove();
    };
  });
  return {
    working: () => sections().working,
    settled: () => sections().settled,
    settledCount: () => sections().settledCount,
    now,
    /** Settle for one card, or undefined when the card cannot be settled now. */
    settle: (row: SectionRow) => (canSettle(row) ? () => void settle([row]) : undefined),
    restore: (row: SectionRow) =>
      applyPreferenceUpdates(model(), [
        {
          serverId: row.serverId,
          agentId: row.agentId,
          threadId: row.id,
          patch: sidebarThreadUnsettlePatch(Date.now()),
        },
      ]),
    stop: (row: SectionRow) => (props.onStopChat ? () => props.onStopChat?.(row.agentId, row.id) : undefined),
    settledOpen: () => props.collapsedSectionIds.includes(SETTLED_OPEN_ID),
    toggleSettled: () => props.onToggleSection(SETTLED_OPEN_ID),
    moreSettled: () => setSettledPages((pages) => pages + 1),
  };
}

type SidebarChatSectionsModel = ReturnType<typeof useSidebarChatSections>;

/** Working: the cards, newest change first. It hides while no chat is in it. */
export function SidebarWorkingSection(sectionProps: { sections: SidebarChatSectionsModel }) {
  const { t, format } = useText();
  const sections = () => sectionProps.sections;
  return (
    <Show when={sections().working().length > 0}>
      <section
        class="sidebar-work-section"
        aria-label={t("sidebar.working.label", { count: sections().working().length })}
      >
        <h2 class="sidebar-work-head ui-group-label">
          <span>{t("sidebar.lanes.working")}</span>
          <span class="ui-group-label-count" aria-hidden="true">
            {format.number(sections().working().length)}
          </span>
        </h2>
        <div class="sidebar-work-cards">
          <For each={sections().working()} keyed={(row) => row.key}>
            {(row) => (
              <SidebarWorkCard
                row={row()}
                state={chatState(row())}
                now={sections().now()}
                onSettle={sections().settle(row())}
                onStop={sections().stop(row())}
              />
            )}
          </For>
        </div>
      </section>
    </Show>
  );
}

/** Settled: a plain label at the end, closed by default, 25 more at a time. It hides while no chat is settled. */
export function SidebarSettledSection(sectionProps: { sections: SidebarChatSectionsModel }) {
  const { t } = useText();
  const sections = () => sectionProps.sections;
  const shown = () => sections().settled().length;
  return (
    <Show when={sections().settledCount() > 0}>
      <section class="sidebar-settled-section" aria-label={t("sidebar.dock.settled")}>
        <Button
          variant="ghost"
          type="button"
          class="sidebar-settled-head"
          aria-expanded={sections().settledOpen() ? "true" : "false"}
          aria-controls="sidebar-settled-body"
          onClick={() => sections().toggleSettled()}
        >
          <span class="sidebar-settled-name ui-group-label">{t("sidebar.dock.settled")}</span>
          <ChevronRight
            class={`sidebar-dock-chevron${sections().settledOpen() ? " sidebar-dock-chevron-open" : ""}`}
            aria-hidden="true"
          />
        </Button>
        <Show when={sections().settledOpen()}>
          <div id="sidebar-settled-body" class="sidebar-settled-body">
            <For each={sections().settled()} keyed={(row) => row.key}>
              {(row) => (
                <SidebarSettledRow row={row()} now={sections().now()} onRestore={() => sections().restore(row())} />
              )}
            </For>
            <Show when={sections().settledCount() > shown()}>
              <Button
                variant="ghost"
                type="button"
                class="sidebar-settled-more"
                onClick={() => sections().moreSettled()}
              >
                {t("sidebar.threads.more", { count: Math.min(SETTLED_PAGE_SIZE, sections().settledCount() - shown()) })}
              </Button>
            </Show>
          </div>
        </Show>
      </section>
    </Show>
  );
}
