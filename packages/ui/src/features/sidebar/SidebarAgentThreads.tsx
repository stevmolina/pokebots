/**
 * The side threads of one agent in the sidebar. Threads that work, wait or have unread replies show
 * under the row by themselves, a few at a time with a "Show N more" pill. The chevron in the corner of
 * the row shows every thread: the threads that need a look first, then the latest others. A longer
 * hover on the row shows all of them in a card beside the sidebar, with a new thread item at the top.
 * The icon of each thread shows its state, as the tabs of the chat header do.
 */

import { Button, ChevronDown, ChevronRight, MessageCirclePlus, Popover } from "@pokebots/ui";
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { ThreadStatusText, ThreadTabIcon } from "../conversation/threads/ThreadStatusMark";
import { ThreadTitle } from "../conversation/threads/ThreadTitle";
import type { ThreadItem } from "../conversation/threads/thread-types";
import { sidebarElapsedTime, sidebarMessageTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";
import {
  type SidebarThreadListMode,
  sidebarThreadList,
  sidebarThreadListMode,
  THREAD_CARD_OPEN_DELAY,
  threadIsLive,
} from "./sidebar-thread-list";
import type { SidebarAgentThreads as SidebarAgentThreadsModel } from "./sidebar-types";

/** Time to move the pointer from the row into the card before it closes. */
const CARD_CLOSE_DELAY = 220;

/** One thread under the agent row: state icon, title, time. */
function ThreadRow(props: { thread: ThreadItem; current: boolean; index: number; onOpen: () => void }) {
  const { format } = useText();
  return (
    <li class="sidebar-thread-item" style={{ "--sidebar-thread-index": props.index }}>
      <Button
        variant="ghost"
        class="sidebar-thread-row"
        aria-current={props.current ? "page" : undefined}
        onClick={props.onOpen}
      >
        <span class="sidebar-thread-icon" aria-hidden="true">
          <ThreadTabIcon status={props.thread.status} unread={props.thread.unread} title={props.thread.title} />
        </span>
        <ThreadTitle class="sidebar-thread-title" title={props.thread.title} />
        <ThreadStatusText status={props.thread.status} unread={props.thread.unread} />
        <span class="sidebar-thread-time">{sidebarMessageTime(props.thread.updatedAt, format)}</span>
      </Button>
    </li>
  );
}

/**
 * The threads under the agent row. They open and close in place: by themselves while a thread is live,
 * or with the chevron for every thread. Each part shows a few rows, then a "Show N more" pill.
 */
function InlineThreads(props: {
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  threads: readonly ThreadItem[];
  mode: SidebarThreadListMode;
}) {
  const { t } = useText();
  const [all, setAll] = createSignal(false);
  const open = () => props.mode !== "closed";
  const list = createMemo(() =>
    sidebarThreadList({
      threads: props.threads,
      mode: props.mode,
      openId: props.model.openId(props.agentId),
      showAll: all(),
    }),
  );
  const shown = () => list().shown;
  return (
    <div class="sidebar-threads" data-open={open() ? "" : undefined} data-mode={props.mode} inert={!open()}>
      <div class="sidebar-threads-clip">
        <ul class="sidebar-threads-list" aria-label={t("sidebar.threads.label", { name: props.agentName })}>
          <For each={shown()} keyed={(thread) => thread.id}>
            {(thread, index) => (
              <ThreadRow
                thread={thread()}
                current={props.model.openId(props.agentId) === thread().id}
                index={index()}
                onOpen={() => props.model.onOpen(props.agentId, thread().id)}
              />
            )}
          </For>
          <Show when={list().pill}>
            <li
              class="sidebar-thread-item sidebar-thread-more-item"
              style={{ "--sidebar-thread-index": shown().length }}
            >
              <Button
                variant="ghost"
                class="sidebar-thread-more"
                aria-expanded={all() ? "true" : "false"}
                onClick={() => setAll(!all())}
              >
                <ChevronDown class="sidebar-thread-more-icon" aria-hidden="true" />
                <span>{all() ? t("sidebar.threads.less") : t("sidebar.threads.more", { count: list().hidden })}</span>
              </Button>
            </li>
          </Show>
        </ul>
      </div>
    </div>
  );
}

type TreeGroup = { key: "today" | "yesterday" | "earlier"; threads: ThreadItem[] };

function treeGroups(threads: readonly ThreadItem[]): TreeGroup[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: TreeGroup[] = [
    { key: "today", threads: [] },
    { key: "yesterday", threads: [] },
    { key: "earlier", threads: [] },
  ];
  for (const thread of threads) {
    const at = Date.parse(thread.updatedAt);
    const group = groups[at >= startOfToday ? 0 : at >= startOfToday - 86_400_000 ? 1 : 2];
    group?.threads.push(thread);
  }
  return groups.filter((group) => group.threads.length > 0);
}

/**
 * Story-only prototype (`fullTree`): recent sessions as a quiet grouped tree under the bot row.
 * Collapsed, it shows the newest 3 sessions; the chevron shows all of them. A dot marks only a
 * live or unread session. The hover card and the chevron keep the normal behavior.
 */
function TreeThreads(props: {
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  threads: readonly ThreadItem[];
  expanded: boolean;
}) {
  const { format, t } = useText();
  const shown = () => (props.expanded ? props.threads : props.threads.slice(0, 3));
  const labels = {
    today: t("sidebar.tree.today"),
    yesterday: t("sidebar.tree.yesterday"),
    earlier: t("sidebar.tree.earlier"),
  };
  return (
    <div class="sidebar-threads sidebar-tree" data-open="">
      <div class="sidebar-threads-clip">
        <div class="sidebar-tree-groups">
          <For each={treeGroups(shown())}>
            {(group) => (
              <div class="sidebar-tree-group">
                <p class="sidebar-tree-heading">{labels[group.key]}</p>
                <ul class="sidebar-tree-list">
                  <For each={group.threads}>
                    {(thread) => (
                      <li>
                        <Button
                          variant="ghost"
                          class="sidebar-tree-row"
                          aria-current={props.model.openId(props.agentId) === thread.id ? "page" : undefined}
                          onClick={() => props.model.onOpen(props.agentId, thread.id)}
                        >
                          <span class="sidebar-tree-dot-col" aria-hidden="true">
                            <Show when={threadIsLive(thread)}>
                              <span class="sidebar-tree-dot" />
                            </Show>
                          </span>
                          <ThreadTitle class="sidebar-tree-title" title={thread.title} />
                          <span class="sidebar-tree-time">{sidebarMessageTime(thread.updatedAt, format)}</span>
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

/**
 * Story-only prototype (`fullTreeStyle: "minimal"`): a flat list of sessions, newest first, with no
 * headings. Titles start where the bot name starts. The age and the unread dot sit in the same two
 * columns as the machine mark and the unread dot of the bot row.
 */
function MinimalTreeThreads(props: {
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  threads: readonly ThreadItem[];
  expanded: boolean;
}) {
  const { format, t } = useText();
  const { snoozeClock } = useSidebarScope();
  const sorted = createMemo(() => props.threads.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)));
  const shown = () => (props.expanded ? sorted() : sorted().slice(0, 3));
  return (
    <div class="sidebar-tree-min">
      <ul class="sidebar-tree-min-list" aria-label={t("sidebar.threads.label", { name: props.agentName })}>
        <For each={shown()} keyed={(thread) => thread.id}>
          {(thread) => {
            const unread = () => (thread().unread ?? 0) > 0;
            return (
              <li>
                <Button
                  variant="ghost"
                  class="sidebar-tree-min-row"
                  data-unread={unread() ? "" : undefined}
                  aria-current={props.model.openId(props.agentId) === thread().id ? "page" : undefined}
                  onClick={() => props.model.onOpen(props.agentId, thread().id)}
                >
                  <ThreadTitle class="sidebar-tree-min-title" title={thread().title} />
                  <Show when={unread()}>
                    <span class="sidebar-tree-min-dot" role="img" aria-label={t("sidebar.chat.unread")} />
                  </Show>
                  <time class="sidebar-tree-min-time" datetime={thread().updatedAt}>
                    {sidebarElapsedTime(thread().updatedAt, snoozeClock(), t, format)}
                  </time>
                </Button>
              </li>
            );
          }}
        </For>
      </ul>
    </div>
  );
}

/** The card beside the sidebar: a new thread, then every thread of the agent. */
function ThreadCard(props: {
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  threads: readonly ThreadItem[];
  open: boolean;
  anchor: HTMLElement | undefined;
  onKeep: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const { format, t } = useText();
  const pick = (action: () => void) => {
    props.onClose();
    action();
  };
  return (
    <Popover.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      anchorRef={() => props.anchor}
      placement="right-start"
      gutter={14}
      modal={false}
    >
      <Popover.Portal>
        <Popover.Content
          class="ui-action-menu sidebar-threads-card"
          aria-label={t("sidebar.threads.label", { name: props.agentName })}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={props.onKeep}
          onPointerLeave={props.onLeave}
        >
          <Show when={props.model.onNew}>
            {(onNew) => (
              <Button
                variant="ghost"
                class="sidebar-threads-card-row sidebar-threads-card-new"
                onClick={() => pick(() => onNew()(props.agentId))}
              >
                <span class="sidebar-threads-card-icon" aria-hidden="true">
                  <MessageCirclePlus />
                </span>
                <span class="sidebar-threads-card-title">{t("sidebar.agentMenu.newThread")}</span>
              </Button>
            )}
          </Show>
          <ul class="sidebar-threads-card-list">
            <For each={props.threads} keyed={(thread) => thread.id}>
              {(thread) => (
                <li>
                  <Button
                    variant="ghost"
                    class="sidebar-threads-card-row"
                    aria-current={props.model.openId(props.agentId) === thread().id ? "page" : undefined}
                    onClick={() => pick(() => props.model.onOpen(props.agentId, thread().id))}
                  >
                    <span class="sidebar-threads-card-icon" aria-hidden="true">
                      <ThreadTabIcon status={thread().status} unread={thread().unread} title={thread().title} />
                    </span>
                    <ThreadTitle class="sidebar-threads-card-title" title={thread().title} />
                    <ThreadStatusText status={thread().status} unread={thread().unread} />
                    <span class="sidebar-threads-card-time">{sidebarMessageTime(thread().updatedAt, format)}</span>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The thread part of an agent's sidebar item: the chevron, the threads under the row, and the card.
 * `row` is the agent row button. It shows nothing for an agent without side threads.
 */
export function SidebarAgentThreads(threadProps: {
  /** Story-only prototype: render the grouped session tree under the row. Off in the app. */
  fullTree?: boolean | undefined;
  /** Story-only prototype: the look of the `fullTree`. Unset is the grouped tree. */
  fullTreeStyle?: "minimal" | undefined;
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  row: HTMLElement | undefined;
  /** The row's context menu is open. The card does not open over it. */
  menuOpen: boolean;
  /** Tells the row that the card opens or closes, so that the row's own tooltip does not show under it. */
  onCardChange?: ((open: boolean) => void) | undefined;
}) {
  const { t } = useText();
  const { agentThreadsOpen, toggleAgentThreads } = useSidebarScope();
  // The list is read once for each change, not again by each part that shows it.
  const threads = createMemo(() => threadProps.model.threads(threadProps.agentId));
  const expanded = () => agentThreadsOpen(threadProps.agentId);
  // Live threads open the list by themselves; the chevron opens it for every thread.
  const mode = createMemo(() => sidebarThreadListMode(threads(), expanded()));
  const [card, setCard] = createSignal(false);
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
  };
  const close = () => {
    clear();
    setCard(false);
  };
  // The list under the row already shows the threads, so the card does not open over it.
  const arm = () => {
    clear();
    threadProps.model.load(threadProps.agentId);
    if (expanded()) return;
    openTimer = setTimeout(() => {
      if (!expanded() && !threadProps.menuOpen && threads().length > 0) setCard(true);
    }, THREAD_CARD_OPEN_DELAY);
  };
  const leave = () => {
    clear();
    closeTimer = setTimeout(() => setCard(false), CARD_CLOSE_DELAY);
  };

  // An open list reads its threads when they are not read yet.
  createEffect(expanded, (open) => {
    if (open) threadProps.model.load(threadProps.agentId);
  });
  createEffect(card, (open) => {
    threadProps.onCardChange?.(open);
  });
  // The card goes with the last thread, and it does not open again by itself when a thread comes back.
  createEffect(
    () => threads().length === 0,
    (empty) => {
      if (empty) close();
    },
  );
  // The row stops hiding its tooltip when this part goes, such as in a compact sidebar.
  onCleanup(() => {
    clear();
    threadProps.onCardChange?.(false);
  });
  createEffect(
    () => threadProps.menuOpen,
    (menuOpen) => {
      if (menuOpen) close();
    },
  );
  createEffect(
    () => threadProps.row,
    (row) => {
      if (!row) return;
      // A keyboard user gets the chevron too: focus reads the threads, as a hover does.
      const load = () => threadProps.model.load(threadProps.agentId);
      row.addEventListener("pointerenter", arm);
      row.addEventListener("pointerleave", leave);
      row.addEventListener("focus", load);
      // A click on the row opens the agent's chat; the card is not needed then.
      row.addEventListener("pointerdown", close);
      return () => {
        clear();
        row.removeEventListener("pointerenter", arm);
        row.removeEventListener("pointerleave", leave);
        row.removeEventListener("focus", load);
        row.removeEventListener("pointerdown", close);
      };
    },
  );

  return (
    <>
      <Show when={threadProps.fullTree && threads().length === 0}>
        <span class="sidebar-tree-gutter" aria-hidden="true" />
      </Show>
      <Show when={threads().length > 0}>
        <Button
          variant="ghost"
          class={threadProps.fullTree ? "sidebar-threads-toggle sidebar-tree-toggle" : "sidebar-threads-toggle"}
          data-open={expanded() ? "" : undefined}
          data-live={threads().some(threadIsLive) ? "" : undefined}
          data-thread-count={threadProps.fullTree ? undefined : threads().length}
          aria-expanded={expanded() ? "true" : "false"}
          aria-label={t("sidebar.threads.label", { name: threadProps.agentName })}
          title={expanded() ? t("sidebar.threads.hide") : t("sidebar.threads.show")}
          onClick={(event: MouseEvent) => {
            event.stopPropagation();
            close();
            toggleAgentThreads(threadProps.agentId);
          }}
        >
          <ChevronRight class="sidebar-threads-toggle-icon" aria-hidden="true" />
          <Show when={!threadProps.fullTree}>
            <span class="sidebar-threads-toggle-count" aria-hidden="true">
              {threads().length}
            </span>
          </Show>
        </Button>
        <Switch
          fallback={
            <InlineThreads
              model={threadProps.model}
              agentId={threadProps.agentId}
              agentName={threadProps.agentName}
              threads={threads()}
              mode={mode()}
            />
          }
        >
          <Match when={threadProps.fullTree && threadProps.fullTreeStyle === "minimal"}>
            <MinimalTreeThreads
              model={threadProps.model}
              agentId={threadProps.agentId}
              agentName={threadProps.agentName}
              threads={threads()}
              expanded={expanded()}
            />
          </Match>
          <Match when={threadProps.fullTree}>
            <TreeThreads
              model={threadProps.model}
              agentId={threadProps.agentId}
              agentName={threadProps.agentName}
              threads={threads()}
              expanded={expanded()}
            />
          </Match>
        </Switch>
        <ThreadCard
          model={threadProps.model}
          agentId={threadProps.agentId}
          agentName={threadProps.agentName}
          threads={threads()}
          open={card()}
          anchor={threadProps.row}
          onKeep={clear}
          onLeave={leave}
          onClose={close}
        />
      </Show>
    </>
  );
}
