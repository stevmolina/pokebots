/**
 * The side threads of one agent in the sidebar, which the interface also calls sessions. Bot trees
 * start collapsed and expand only when the user clicks the bot row or its toggle. A longer hover on
 * a row shows a preview in a card beside the sidebar, with a new thread item at the top.
 */

import { Button, ChevronDown, ChevronRight, Input, MessageCirclePlus, Popover, Search } from "@pokebots/ui";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { useText } from "../../text";
import { ThreadStatusText, ThreadTabIcon } from "../conversation/threads/ThreadStatusMark";
import { ThreadTitle } from "../conversation/threads/ThreadTitle";
import type { ThreadItem } from "../conversation/threads/thread-types";
import { sidebarMessageTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";
import {
  type SidebarThreadListMode,
  sidebarThreadList,
  sidebarThreadListMode,
  sidebarTreeSessions,
  THREAD_CARD_OPEN_DELAY,
  THREAD_PREVIEW_SIZE,
  threadCardRows,
  threadIsLive,
} from "./sidebar-thread-list";
import type { SidebarAgentThreads as SidebarAgentThreadsModel } from "./sidebar-types";
import { ThreadPreviewCard } from "./ThreadPreviewCard";

/** Time to move the pointer from the row into the card before it closes. */
const CARD_CLOSE_DELAY = 220;

/** One thread under the agent row: state icon, title, time. */
function ThreadRow(props: {
  agentId: string;
  model: SidebarAgentThreadsModel;
  thread: ThreadItem;
  current: boolean;
  index: number;
  onOpen: () => void;
}) {
  const { format } = useText();
  return (
    <ThreadPreviewCard
      agentId={props.agentId}
      model={props.model}
      taskId={props.thread.id}
      title={props.thread.title}
      updatedAt={props.thread.updatedAt}
      onOpen={props.onOpen}
      class="sidebar-thread-item"
      style={{ "--sidebar-thread-index": props.index }}
    >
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
    </ThreadPreviewCard>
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
                agentId={props.agentId}
                model={props.model}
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

/** Only a selected session can show a progress line. A worker keeps its own state. */
function SessionContent(props: { thread: ThreadItem; current: boolean; parent: boolean }) {
  const { t } = useText();
  const kind = () => props.thread.status.kind;
  const label = () => {
    switch (kind()) {
      case "waiting":
        return t("sidebar.waiting.title");
      case "working":
        return t("sidebar.lanes.working");
      case "idle":
        return t("sidebar.thread.idle");
      case "queued":
        return t("conversation.threads.state.queued");
      case "failed":
        return t("conversation.threads.state.failed");
      case "awaiting":
        return t("chat.awaiting.title");
    }
  };
  const quiet = () => (kind() === "working" && !props.thread.stem) || (kind() === "idle" && !props.parent);
  return (
    <>
      <span class="sidebar-session-mark" aria-hidden="true" />
      <span class="sidebar-session-copy">
        <ThreadTitle class="sidebar-tree-title" title={props.thread.title} />
        <Show when={props.current && props.thread.progress}>
          {(progress) => (
            <span class="sidebar-session-progress" dir="auto">
              {progress()}
            </span>
          )}
        </Show>
      </span>
      <span class={quiet() ? "sr-only" : "sidebar-session-label"}>{label()}</span>
      <Show when={kind() === "waiting"}>
        <ThreadStatusText status={props.thread.status} />
      </Show>
      <Show when={(props.thread.unread ?? 0) > 0}>
        <span class="sr-only">{t("sidebar.state.unread", { count: props.thread.unread ?? 0 })}</span>
      </Show>
    </>
  );
}

function SessionTree(props: {
  model: SidebarAgentThreadsModel;
  agentId: string;
  agentName: string;
  threads: readonly ThreadItem[];
  open: boolean;
}) {
  const { t } = useText();
  const [all, setAll] = createSignal(false);
  const list = createMemo(() =>
    sidebarTreeSessions({
      threads: props.threads,
      open: props.open,
      showAll: all(),
      openId: props.model.openId(props.agentId),
    }),
  );
  const shown = () => list().shown;
  const parents = createMemo(
    () =>
      new Set(
        shown()
          .filter((item) => item.stem)
          .map((item) => item.parentId),
      ),
  );
  return (
    <Show when={props.open}>
      <ul
        class="sidebar-tree-list sidebar-session-list"
        aria-label={t("sidebar.threads.label", { name: props.agentName })}
      >
        <For each={shown()} keyed={(thread) => thread.id}>
          {(thread) => {
            const current = () => props.model.openId(props.agentId) === thread().id;
            return (
              <ThreadPreviewCard
                agentId={props.agentId}
                model={props.model}
                taskId={thread().id}
                title={thread().title}
                updatedAt={thread().updatedAt}
                child={!!thread().stem}
                onOpen={() => props.model.onOpen(props.agentId, thread().id)}
              >
                <Button
                  variant="ghost"
                  class="sidebar-tree-session"
                  data-state={thread().status.kind}
                  data-unread={(thread().unread ?? 0) > 0 ? "" : undefined}
                  aria-current={current() ? "page" : undefined}
                  onClick={() => props.model.onOpen(props.agentId, thread().id)}
                >
                  <SessionContent thread={thread()} current={current()} parent={parents().has(thread().id)} />
                </Button>
              </ThreadPreviewCard>
            );
          }}
        </For>
        <Show when={list().pill}>
          <li>
            <Button
              variant="ghost"
              class="sidebar-thread-more sidebar-tree-more"
              aria-expanded={all() ? "true" : "false"}
              onClick={() => setAll(!all())}
            >
              <span>{all() ? t("sidebar.threads.less") : t("conversation.threads.all")}</span>
              <Show when={!all()}>
                <span class="sr-only">{t("sidebar.threads.more", { count: list().hidden })}</span>
              </Show>
              <ChevronRight class="sidebar-thread-more-icon" aria-hidden="true" />
            </Button>
          </li>
        </Show>
      </ul>
    </Show>
  );
}

/** Preview the newest threads or search the full list in place. */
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
  const [query, setQuery] = createSignal<string | null>(null);
  createEffect(
    () => props.open,
    (open) => {
      if (!open) setQuery(null);
    },
  );
  const shown = createMemo(() => threadCardRows(props.threads, query()));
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
      // Slide up as the list grows. Flipping the alignment can move the card away from the pointer.
      flip={false}
      overlap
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
          <Show when={query() !== null}>
            <div class="ui-search-select-search sidebar-threads-card-search">
              <Search aria-hidden="true" />
              <Input
                type="search"
                ref={(field: HTMLInputElement) => queueMicrotask(() => field.focus())}
                class="ui-search-select-input"
                aria-label={t("sidebar.threads.search", { count: props.threads.length })}
                placeholder={t("sidebar.threads.search", { count: props.threads.length })}
                value={query() ?? ""}
                onValueChange={setQuery}
              />
            </div>
          </Show>
          <ul class="sidebar-threads-card-list">
            <Show when={shown().length === 0}>
              <li class="sidebar-threads-card-row">
                <span role="status">{t("conversation.globalSearch.empty")}</span>
              </li>
            </Show>
            <For each={shown()} keyed={(thread) => thread.id}>
              {(thread) => (
                <ThreadPreviewCard
                  agentId={props.agentId}
                  model={props.model}
                  taskId={thread().id}
                  title={thread().title}
                  updatedAt={thread().updatedAt}
                  onKeep={props.onKeep}
                  onLeave={props.onLeave}
                  onOpen={() => pick(() => props.model.onOpen(props.agentId, thread().id))}
                >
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
                </ThreadPreviewCard>
              )}
            </For>
          </ul>
          <Show when={query() === null && props.threads.length > THREAD_PREVIEW_SIZE}>
            <Button
              variant="ghost"
              class="sidebar-threads-card-row sidebar-threads-card-all"
              onClick={() => setQuery("")}
            >
              <Search aria-hidden="true" />
              <span class="sidebar-threads-card-title">
                {t("sidebar.threads.viewAll", { count: props.threads.length })}
              </span>
              <ChevronRight aria-hidden="true" />
            </Button>
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The thread part of an agent's sidebar item: the pill that opens the list, the threads under the row,
 * and the card. `row` is the agent row button. It shows nothing for an agent without side threads.
 */
export function SidebarAgentThreads(threadProps: {
  /** The row is in the bot list: its latest sessions show under it, and a click on the row shows them all. */
  tree?: boolean | undefined;
  /** Only the hover card: no toggle and no list under the row. A shelf row of one session uses this. */
  cardOnly?: boolean | undefined;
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
  const { agentThreadsOpen, agentTreeThreadsOpen, toggleAgentThreads } = useSidebarScope();
  // The list is read once for each change, not again by each part that shows it.
  const threads = createMemo(() => threadProps.model.threads(threadProps.agentId));
  const expanded = () =>
    threadProps.tree === true ? agentTreeThreadsOpen(threadProps.agentId) : agentThreadsOpen(threadProps.agentId);
  // Live threads open the list by themselves; a click on the bot row opens it for every thread.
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
  createEffect(() => threadProps.agentId, close);
  const arm = () => {
    clear();
    threadProps.model.load(threadProps.agentId);
    openTimer = setTimeout(() => {
      if (!threadProps.menuOpen && threads().length > 0) setCard(true);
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
      // A keyboard user gets the card too: focus reads the threads, as a hover does.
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
    <Show when={threads().length > 0}>
      {/* The bot list has no toggle: a click on the bot row opens and closes its sessions. */}
      <Show when={!threadProps.cardOnly && !threadProps.tree}>
        <Button
          variant="ghost"
          class="sidebar-threads-toggle"
          data-open={expanded() ? "" : undefined}
          data-live={threads().some(threadIsLive) ? "" : undefined}
          data-thread-count={threads().length}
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
          <span class="sidebar-threads-toggle-count" aria-hidden="true">
            {threads().length}
          </span>
        </Button>
      </Show>
      <Show
        when={!threadProps.cardOnly && threadProps.tree}
        fallback={
          <Show when={!threadProps.cardOnly}>
            <InlineThreads
              model={threadProps.model}
              agentId={threadProps.agentId}
              agentName={threadProps.agentName}
              threads={threads()}
              mode={mode()}
            />
          </Show>
        }
      >
        <SessionTree
          model={threadProps.model}
          agentId={threadProps.agentId}
          agentName={threadProps.agentName}
          threads={threads()}
          open={expanded()}
        />
      </Show>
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
  );
}
