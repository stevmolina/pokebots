import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { chatListText, SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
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
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { ChatActivityMark, chatActivityLabel } from "./ChatActivityMark";
import { chatAttentionLabel } from "./chat-groups";
import { type SessionChat, sessionChats } from "./session-chats";
import { sessionRowTime } from "./session-groups";
import { ThreadTitle } from "./ThreadTitle";
import { type ThreadHeaderProps, threadBusy } from "./thread-types";

export type AgentSessionsProps = Omit<ThreadHeaderProps, "phoneActions"> & {
  /** Opens the page that can search all chats of the agent. */
  onAllChats?: (() => void) | undefined;
};

export interface AgentSessionsListProps extends AgentSessionsProps {
  /** Shows only the chats whose title has this text. Empty shows all chats. */
  query?: string | undefined;
  /** `page` is the list of the All chats page: it has no New chat or Search button. */
  layout?: "tab" | "page" | "embedded" | undefined;
}

interface ChatRowProps extends AgentSessionsProps {
  chat: SessionChat;
  snoozed?: boolean | undefined;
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
  const { session, state, phase, closed } = props.chat;
  const { settlement } = props;
  if (props.snoozed && props.snoozes) {
    return { settle: false, disabled: false, run: () => props.snoozes?.wake(session.id) };
  }
  if (state === "settled") {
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
    if (props.chat.state !== "needsYou") return undefined;
    const status = session().status;
    return chatAttentionLabel(props.chat.phase, status.kind === "waiting" ? status.reason : undefined, t);
  };
  const time = () => sessionRowTime(props.chat, props.now, false, t, format);
  /** Side chats have full actions; the agent's own chat gets the menu when Copy link or Settle is available. */
  const actions = () =>
    session().kind === "side" ||
    (session().kind === "main" &&
      (Boolean(props.onCopyLink) || props.settlement !== undefined || Boolean(props.snoozed)));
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
            <Show when={props.chat.state === "doneUnread"}>
              <span class="agent-sessions-unread" aria-hidden="true" />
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

/** Adds the next page of a long list. */
function ShowMore(props: { rest: number; onMore: () => void }) {
  const { t } = useText();
  return (
    <Show when={props.rest > 0}>
      <Button variant="ghost" size="sm" type="button" class="agent-sessions-footer-link" onClick={() => props.onMore()}>
        {t("conversation.chats.more", { count: Math.min(props.rest, SETTLED_PAGE_SIZE) })}
      </Button>
    </Show>
  );
}

/** The chats whose title has the query text, in the same order. */
function matching(chats: readonly SessionChat[], query: string): readonly SessionChat[] {
  const text = query.trim().toLocaleLowerCase();
  return text ? chats.filter((chat) => chat.session.title.toLocaleLowerCase().includes(text)) : chats;
}

/** A group has its own pages, so opening another group does not hide any of its chats. */
function ChatGroup(props: {
  title: string;
  chats: readonly SessionChat[];
  now: number;
  sessions: AgentSessionsListProps;
  snoozed?: boolean;
}) {
  const { format } = useText();
  const id = createUniqueId();
  const [pages, setPages] = createSignal(1);
  const visible = () => pages() * SETTLED_PAGE_SIZE;
  return (
    <Show when={props.chats.length > 0}>
      <section class="agent-sessions-group" aria-labelledby={id}>
        <div class="agent-sessions-group-header">
          <h3 id={id} class="agent-sessions-group-title">
            <span>{props.title}</span>
            <span class="agent-sessions-group-count">{format.number(props.chats.length)}</span>
          </h3>
        </div>
        <div class="agent-sessions-list">
          <For each={props.chats.slice(0, visible())} keyed={(chat) => chat.key}>
            {(chat) => <ChatRow {...props.sessions} chat={chat()} snoozed={props.snoozed} now={props.now} />}
          </For>
        </div>
        <ShowMore rest={props.chats.length - visible()} onMore={() => setPages((value) => value + 1)} />
      </section>
    </Show>
  );
}

/** The sheet puts these actions beside the avatar. A standalone list puts them above its groups. */
export function AgentSessionsToolbar(
  props: Pick<AgentSessionsProps, "canStartNew" | "onNew"> & { onSearch: () => void },
) {
  const { t } = useText();
  return (
    <div class="agent-sessions-top">
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        class="agent-sessions-all"
        aria-label={t(chatListText.search)}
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

/** The Chats tab and the All chats page show the same groups and row actions. */
export function AgentSessions(props: AgentSessionsListProps) {
  const { t, format } = useText();
  const moreId = createUniqueId();
  const [moreChoice, setMoreChoice] = createSignal<boolean | undefined>(undefined);
  const [inlineSearch, setInlineSearch] = createSignal<string | undefined>(undefined);
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(clock));

  const query = () => props.query ?? inlineSearch() ?? "";
  const searching = () => query().trim().length > 0;
  const all = createMemo(() => sessionChats(props));
  const groups = createMemo(() => {
    const open = matching(all().open, query());
    const time = now();
    const needs: SessionChat[] = [];
    const working: SessionChat[] = [];
    const done: SessionChat[] = [];
    const recent: SessionChat[] = [];
    const snoozed: SessionChat[] = [];
    for (const chat of open) {
      if ((props.snoozes?.until(chat.session.id) ?? 0) > time) snoozed.push(chat);
      else if (chat.state === "needsYou") needs.push(chat);
      else if (chat.state === "working") working.push(chat);
      else if (chat.state === "doneUnread") done.push(chat);
      else recent.push(chat);
    }
    const settled = matching(all().settled, query());
    return { needs, working, done, recent, snoozed, settled, total: open.length + settled.length };
  });
  const moreCount = () => groups().recent.length + groups().snoozed.length + groups().settled.length;
  const moreOpen = () => moreChoice() ?? (props.layout === "page" || moreCount() === groups().total);
  const moreShownOpen = () => searching() || moreOpen();
  const openSearch = () => {
    if (props.onAllChats) props.onAllChats();
    else setInlineSearch(inlineSearch() === undefined ? "" : undefined);
  };

  return (
    <section class="agent-sessions" data-layout={props.layout ?? "tab"} aria-label={t("conversation.chats.title")}>
      <Show when={!props.layout || props.layout === "tab"}>
        <AgentSessionsToolbar canStartNew={props.canStartNew} onNew={props.onNew} onSearch={openSearch} />
        <Show when={inlineSearch() !== undefined}>
          <Input
            ref={(field: HTMLInputElement) => requestAnimationFrame(() => field.focus())}
            class="agent-sessions-search"
            size="sm"
            type="search"
            aria-label={t(chatListText.search)}
            placeholder={t(chatListText.search)}
            value={inlineSearch() ?? ""}
            onValueChange={setInlineSearch}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setInlineSearch(inlineSearch() ? "" : undefined);
            }}
          />
        </Show>
      </Show>
      <ChatGroup title={t(chatListText.needsYou)} chats={groups().needs} now={now()} sessions={props} />
      <ChatGroup title={t(chatListText.working)} chats={groups().working} now={now()} sessions={props} />
      <ChatGroup title={t(chatListText.done)} chats={groups().done} now={now()} sessions={props} />
      <Show when={moreCount() > 0}>
        <section class="agent-sessions-more" aria-labelledby={moreId}>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            id={moreId}
            class="agent-sessions-more-toggle"
            aria-expanded={moreShownOpen() ? "true" : "false"}
            aria-disabled={searching() ? "true" : undefined}
            onClick={() => {
              if (!searching()) setMoreChoice(!moreOpen());
            }}
          >
            <span>{t(chatListText.moreChats)}</span>
            <span class="agent-sessions-group-count">{format.number(moreCount())}</span>
            <ChevronRight class="agent-sessions-chevron" aria-hidden="true" />
          </Button>
          <Show when={moreShownOpen()}>
            <div class="agent-sessions-more-groups">
              <ChatGroup title={t(chatListText.recent)} chats={groups().recent} now={now()} sessions={props} />
              <ChatGroup
                title={t(chatListText.snoozed)}
                snoozed
                chats={groups().snoozed}
                now={now()}
                sessions={props}
              />
              <ChatGroup title={t(chatListText.settled)} chats={groups().settled} now={now()} sessions={props} />
            </div>
          </Show>
        </section>
      </Show>
      <Show when={searching() && groups().total === 0}>
        <p class="agent-sessions-empty" role="status">
          {t("conversation.chats.noMatch")}
        </p>
      </Show>
    </section>
  );
}
