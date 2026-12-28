import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { chatFailed, chatListText, SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
import {
  Archive,
  ArchiveRestore,
  Button,
  buttonVariants,
  ChevronRight,
  DropdownMenu,
  Ellipsis,
  Input,
  Link2,
  PanelRight,
  PencilLine,
  Plus,
  Search,
  Square,
  Trash2,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, createUniqueId, For, onCleanup, onSettled, Show } from "solid-js";
import { ChatActivityMark, chatActivityLabel } from "./ChatActivityMark";
import { chatAttentionLabel } from "./chat-groups";
import { chatSectionOpen, toggleChatSection } from "./chat-section-toggles";
import { type ChatListSection, type SessionChat, sessionChats } from "./session-chats";
import { sessionRowTime } from "./session-groups";
import { ThreadTitle } from "./ThreadTitle";
import { type ThreadHeaderProps, threadBusy } from "./thread-types";

export type AgentSessionsProps = Omit<ThreadHeaderProps, "phoneActions">;

export interface AgentSessionsListProps extends AgentSessionsProps {
  /**
   * The search text. Undefined: the search field is closed. A list with `onQueryChange` shows no field:
   * the caller puts `ChatSearchField` where it wants it.
   */
  query?: string | undefined;
  /** Changes the search text, or closes the search field with undefined. */
  onQueryChange?: ((query: string | undefined) => void) | undefined;
  /** `tab` has its own Search and New chat buttons above the sections. `embedded` gets them from the pane. */
  layout?: "tab" | "embedded" | undefined;
}

interface ChatRowProps extends AgentSessionsProps {
  chat: SessionChat;
}

/** The one action that changes the section of a chat: Settle, or Bring back for a settled chat. */
interface SectionAction {
  settle: boolean;
  disabled: boolean;
  run: () => void;
}

/**
 * The section action of a chat. A host that keeps the settle state changes it for all devices of the user,
 * also for the agent's own chat. On another host, Settle archives the thread, and Bring back opens it again.
 */
function sectionAction(props: ChatRowProps): SectionAction | undefined {
  const { session, state, phase, closed, section } = props.chat;
  const { settlement } = props;
  // Only a host that keeps the settle state can bring back a chat that is in Settled for its age.
  if (state === "settled" || (section === "settled" && settlement)) {
    if (settlement && (!closed || settlement.archivedSettled))
      return { settle: false, disabled: false, run: () => settlement.onUnsettle(session.id) };
    // On a host that keeps two states, an archived chat that the user also settled needs both undone.
    return {
      settle: false,
      disabled: false,
      run: () => {
        props.onRestore(session.id);
        if (settlement?.settledBy.has(session.id)) settlement.onUnsettle(session.id);
      },
    };
  }
  // A settle does not stop work: the chat would stay open, so the action waits for the end of the turn.
  const disabled = state === "working" || phase === "waiting";
  if (session.kind === "draft") return undefined;
  if (settlement) return { settle: true, disabled, run: () => settlement.onSettle(session.id) };
  return session.kind === "side" ? { settle: true, disabled, run: () => props.onArchive(session.id) } : undefined;
}

/** The actions of one chat row: copy the link, rename, stop, open beside the chat, settle or bring back, and delete. */
function ChatRowMenu(props: ChatRowProps & { onRename: () => void }) {
  const { t } = useText();
  const session = () => props.chat.session;
  const side = () => session().kind === "side";
  const archived = () => props.chat.closed === true;
  const working = () => threadBusy(session().status) || session().status.kind === "queued";
  const label = () => t("conversation.sessions.actions", { title: session().title });
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "agent-sessions-row-menu" })}
        aria-label={label()}
        title={label()}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="agent-sessions-menu">
          <Show when={props.onCopyLink}>
            {(copyLink) => (
              <DropdownMenu.Item onSelect={() => copyLink()(session().id)}>
                <Link2 aria-hidden="true" />
                {t("plugin.copyLink")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={side() && props.onRename}>
            <DropdownMenu.Item onSelectAfterClose={props.onRename}>
              <PencilLine aria-hidden="true" />
              {t("common.rename")}
            </DropdownMenu.Item>
          </Show>
          <Show when={side() && working() && props.onStop}>
            {(stop) => (
              <DropdownMenu.Item onSelect={() => stop()(session().id)}>
                <Square aria-hidden="true" />
                {t("conversation.threads.stop")}
              </DropdownMenu.Item>
            )}
          </Show>
          {/* An archived chat opens again when it opens, so it cannot move beside the chat first. */}
          <Show when={side() && !archived() && props.onMoveToSide}>
            {(toSide) => (
              <DropdownMenu.Item onSelectAfterClose={() => toSide()(session().id)}>
                <PanelRight aria-hidden="true" />
                {t("conversation.threads.toSide")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={sectionAction(props)}>
            {(action) => (
              <DropdownMenu.Item disabled={action().disabled} onSelect={() => action().run()}>
                <Show when={action().settle} fallback={<ArchiveRestore aria-hidden="true" />}>
                  <Archive aria-hidden="true" />
                </Show>
                {t(action().settle ? "conversation.threads.archive" : "conversation.chats.bringBack")}
              </DropdownMenu.Item>
            )}
          </Show>
          {/*
            A running chat stops first. The archive of a delete cancels the queued messages, and Undo
            cannot bring them back, so a queued chat has no delete.
          */}
          <Show when={side() && props.onDelete}>
            {(remove) => (
              <DropdownMenu.Item
                class="ui-action-menu-danger"
                disabled={working()}
                onSelect={() => remove()(session().id)}
              >
                <Trash2 aria-hidden="true" />
                {t("common.delete")}
              </DropdownMenu.Item>
            )}
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** One chat. A click opens it as the main session. */
function ChatRow(props: ChatRowProps & { now: number }) {
  const { t, format } = useText();
  const [renaming, setRenaming] = createSignal(false);
  const session = () => props.chat.session;
  const current = () => (session().id === props.activeId ? "true" : undefined);
  const activity = () => (props.chat.state === "working" ? (session().activity ?? "working") : undefined);
  const attention = () => {
    if (props.chat.section !== "settled" && chatFailed(props.chat, props.chat.state)) return t(chatListText.failed);
    if (props.chat.state !== "needsYou") return undefined;
    const status = session().status;
    return chatAttentionLabel(props.chat.phase, status.kind === "waiting" ? status.reason : undefined, t);
  };
  const time = () => sessionRowTime(props.chat, props.now, t, format);
  /** Side chats have full actions; the agent's own chat gets the menu when Copy link or Settle is available. */
  const actions = () =>
    session().kind === "side" ||
    (session().kind === "main" && (Boolean(props.onCopyLink) || props.settlement !== undefined));
  const finishRename = (value: string | null) => {
    if (!renaming()) return;
    setRenaming(false);
    const title = value?.trim();
    if (title && title !== session().title) props.onRename?.(session().id, title);
  };
  return (
    <div class="agent-sessions-row" aria-current={current()} data-kind={session().kind} data-state={props.chat.state}>
      <Show
        when={renaming()}
        fallback={
          <Button
            variant="ghost"
            type="button"
            class="agent-sessions-open"
            onClick={() => (props.chat.closed ? props.onRestore(session().id) : props.onOpen(session().id))}
          >
            <ThreadTitle class="agent-sessions-title" title={session().title} />
            <Show when={attention()}>{(label) => <span class="agent-sessions-attention">{label()}</span>}</Show>
            <Show when={activity()}>
              {(activity) => (
                <>
                  <span class="sr-only">
                    {session().reconnecting ? t("sidebar.thread.reconnecting") : chatActivityLabel(activity(), t)}
                  </span>
                  <ChatActivityMark
                    activity={activity()}
                    threadKey={props.activityKey?.(session().id) ?? session().id}
                    side="right"
                    reconnecting={session().reconnecting}
                  />
                </>
              )}
            </Show>
            {/* Unread is a bold title (`data-state="doneUnread"`), with no dot. */}
            <Show when={props.chat.state === "doneUnread"}>
              <span class="sr-only">{t("sidebar.chat.unread")}</span>
            </Show>
            <Show when={time() && !activity() && !attention()}>
              <span class="agent-sessions-time">{time()}</span>
            </Show>
          </Button>
        }
      >
        <Input
          ref={(field: HTMLInputElement) =>
            requestAnimationFrame(() => {
              field.focus();
              field.select();
            })
          }
          class="agent-sessions-rename"
          size="sm"
          dir="auto"
          aria-label={t("conversation.threads.name")}
          maxlength={INPUT_LIMITS.agentTaskTitle}
          defaultValue={session().title}
          onKeyDown={(event: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finishRename(event.currentTarget.value);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              finishRename(null);
            }
          }}
          onBlur={(event: FocusEvent & { currentTarget: HTMLInputElement }) => finishRename(event.currentTarget.value)}
        />
      </Show>
      <Show when={!renaming() && actions()}>
        <span class="agent-sessions-actions">
          <Show when={sectionAction(props)}>
            {(action) => {
              const name = () => t(action().settle ? "conversation.threads.archive" : "conversation.chats.bringBack");
              return (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  class="agent-sessions-settle"
                  aria-label={`${name()}: ${session().title}`}
                  title={name()}
                  disabled={action().disabled}
                  onClick={() => action().run()}
                >
                  <Show when={action().settle} fallback={<ArchiveRestore aria-hidden="true" />}>
                    <Archive aria-hidden="true" />
                  </Show>
                </Button>
              );
            }}
          </Show>
          <ChatRowMenu {...props} onRename={() => setRenaming(true)} />
        </span>
      </Show>
    </div>
  );
}

/** The chats whose title has the query text, in the same order. */
function matching(chats: readonly SessionChat[], query: string): readonly SessionChat[] {
  const text = query.trim().toLocaleLowerCase();
  return text ? chats.filter((chat) => chat.session.title.toLocaleLowerCase().includes(text)) : chats;
}

/** The nearest parent that scrolls. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}

/**
 * Adds the next page when the user scrolls to the end of a long section. It has no button. The bot pane
 * and the workspace sidebar use it for Settled.
 */
export function ChatListLoadMore(props: { onMore: () => void }) {
  let marker: HTMLDivElement | undefined;
  onSettled(() => {
    const target = marker;
    if (!target) return;
    let live = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!live || !entries.some((entry) => entry.isIntersecting)) return;
        props.onMore();
        // The marker is still in view when the new page is short: observe it again to get a new report.
        observer.unobserve(target);
        requestAnimationFrame(() => {
          if (live) observer.observe(target);
        });
      },
      { root: scrollParent(target), rootMargin: "0px 0px 240px 0px" },
    );
    observer.observe(target);
    return () => {
      live = false;
      observer.disconnect();
    };
  });
  return (
    <div ref={(element: HTMLDivElement) => (marker = element)} class="agent-sessions-load-more" aria-hidden="true" />
  );
}

/**
 * One section of the list. Its label opens and closes it. A search shows all sections open, and the
 * label is then only a label.
 */
function ChatSection(props: {
  section: ChatListSection;
  title: string;
  chats: readonly SessionChat[];
  /** The rows that show. Missing: all rows show. */
  limit?: number | undefined;
  /** Adds the next page of rows. */
  onMore?: (() => void) | undefined;
  searching: boolean;
  now: number;
  sessions: AgentSessionsListProps;
}) {
  const { format } = useText();
  const id = createUniqueId();
  const listId = createUniqueId();
  const open = () => props.searching || chatSectionOpen(props.section);
  const rows = () => (props.limit === undefined ? props.chats : props.chats.slice(0, props.limit));
  const label = () => (
    <>
      <span>{props.title}</span>
      <span class="agent-sessions-group-count">{format.number(props.chats.length)}</span>
    </>
  );
  return (
    <Show when={props.chats.length > 0}>
      <section class="agent-sessions-group" aria-labelledby={id}>
        <h3 class="agent-sessions-group-header">
          <Show
            when={!props.searching}
            fallback={
              <span id={id} class="agent-sessions-group-title">
                {label()}
              </span>
            }
          >
            <Button
              id={id}
              variant="ghost"
              size="sm"
              type="button"
              class="agent-sessions-group-title agent-sessions-group-toggle"
              aria-expanded={open() ? "true" : "false"}
              aria-controls={open() ? listId : undefined}
              onClick={() => toggleChatSection(props.section)}
            >
              {label()}
              <ChevronRight class="agent-sessions-chevron" aria-hidden="true" />
            </Button>
          </Show>
        </h3>
        <Show when={open()}>
          <div id={listId} class="agent-sessions-list">
            <For each={rows()} keyed={(chat) => chat.key}>
              {(chat) => <ChatRow {...props.sessions} chat={chat()} now={props.now} />}
            </For>
          </div>
          <Show when={props.onMore !== undefined && rows().length < props.chats.length}>
            <ChatListLoadMore onMore={() => props.onMore?.()} />
          </Show>
        </Show>
      </section>
    </Show>
  );
}

/** The search field of the chat list. Escape clears the text, and then closes the field. */
export function ChatSearchField(props: { value: string; onChange: (value: string | undefined) => void }) {
  const { t } = useText();
  return (
    <Input
      ref={(field: HTMLInputElement) => requestAnimationFrame(() => field.focus())}
      class="agent-sessions-search"
      size="sm"
      type="search"
      aria-label={t(chatListText.search)}
      placeholder={t(chatListText.search)}
      value={props.value}
      onValueChange={(value: string) => props.onChange(value)}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        props.onChange(props.value ? "" : undefined);
      }}
    />
  );
}

/** Search and New chat. The pane puts them beside the avatar; the `tab` layout puts them above the sections. */
export function AgentSessionsToolbar(
  props: Pick<AgentSessionsProps, "canStartNew" | "onNew"> & { searchOpen: boolean; onSearch: () => void },
) {
  const { t } = useText();
  return (
    <div class="agent-sessions-top">
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        class="agent-sessions-search-toggle"
        aria-label={t(chatListText.search)}
        aria-pressed={props.searchOpen ? "true" : "false"}
        title={t(chatListText.search)}
        onClick={() => props.onSearch()}
      >
        <Search aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        class="agent-sessions-new"
        aria-label={t(chatListText.newChat)}
        title={t(chatListText.newChat)}
        disabled={!props.canStartNew}
        onClick={() => props.onNew()}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * The chats of a bot as one flat list: Working, Done and Settled, from the shared rule. Settled
 * adds a page of chats when the user scrolls to its end.
 */
export function AgentSessions(props: AgentSessionsListProps) {
  const { t } = useText();
  const [ownQuery, setOwnQuery] = createSignal<string | undefined>(undefined);
  const [settledPages, setSettledPages] = createSignal(1);
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(clock));

  const query = () => (props.onQueryChange ? props.query : ownQuery());
  const setQuery = (value: string | undefined) => {
    if (props.onQueryChange) props.onQueryChange(value);
    else setOwnQuery(value);
  };
  const searching = () => (query() ?? "").trim().length > 0;
  const sections = createMemo(() => {
    const all = sessionChats(props, now());
    const text = query() ?? "";
    return {
      working: matching(all.working, text),
      done: matching(all.done, text),
      settled: matching(all.settled, text),
    };
  });
  const total = () => sections().working.length + sections().done.length + sections().settled.length;
  const section = (name: ChatListSection, title: string, paged = false) => (
    <ChatSection
      section={name}
      title={title}
      chats={sections()[name]}
      limit={paged ? settledPages() * SETTLED_PAGE_SIZE : undefined}
      onMore={paged ? () => setSettledPages((pages) => pages + 1) : undefined}
      searching={searching()}
      now={now()}
      sessions={props}
    />
  );

  return (
    <section class="agent-sessions" data-layout={props.layout ?? "tab"} aria-label={t("conversation.chats.title")}>
      <Show when={props.layout !== "embedded"}>
        <AgentSessionsToolbar
          canStartNew={props.canStartNew}
          onNew={props.onNew}
          searchOpen={query() !== undefined}
          onSearch={() => setQuery(query() === undefined ? "" : undefined)}
        />
        <Show when={!props.onQueryChange && query() !== undefined}>
          <ChatSearchField value={query() ?? ""} onChange={setQuery} />
        </Show>
      </Show>
      {section("working", t(chatListText.working))}
      {section("done", t(chatListText.done))}
      {section("settled", t(chatListText.settled), true)}
      <Show when={searching() && total() === 0}>
        <p class="agent-sessions-empty" role="status">
          {t("conversation.chats.noMatch")}
        </p>
      </Show>
    </section>
  );
}
