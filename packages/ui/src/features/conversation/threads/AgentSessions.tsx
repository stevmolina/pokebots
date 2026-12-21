import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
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
  Square,
  Trash2,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { type SessionChat, sessionChats } from "./session-chats";
import { groupSessionsByDay, sessionDayLabel, sessionRowTime } from "./session-groups";
import { ChatStateMark } from "./ThreadStatusMark";
import { ThreadTitle } from "./ThreadTitle";
import { type ThreadHeaderProps, threadBusy } from "./thread-types";

export type AgentSessionsProps = Omit<ThreadHeaderProps, "phoneActions"> & {
  /** Opens the page with all chats of the bot. Absent hides the link. */
  onAllChats?: (() => void) | undefined;
};

export interface AgentSessionsListProps extends AgentSessionsProps {
  /** Shows only the chats whose title has this text. Empty shows all chats. */
  query?: string | undefined;
  /** `page` is the list of the All chats page: it has no New chat and no All chats link. */
  layout?: "tab" | "page" | undefined;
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
  const { session, state, phase, closed } = props.chat;
  const { settlement } = props;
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
function ChatRow(props: ChatRowProps & { now: number; underDay: boolean }) {
  const { t, format } = useText();
  const [renaming, setRenaming] = createSignal(false);
  const session = () => props.chat.session;
  const current = () => (session().id === props.activeId ? "true" : undefined);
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
            <ChatStateMark chat={props.chat} />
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
      <Show when={!renaming()}>
        {/* On a pointer device the actions take the place of the time while the row is hovered or focused. */}
        <span class="agent-sessions-trail">
          <span class="agent-sessions-time">{sessionRowTime(props.chat, props.now, props.underDay, t, format)}</span>
          <Show when={actions()}>
            <span class="agent-sessions-actions">
              <Show when={sectionAction(props)}>
                {(action) => {
                  const name = () =>
                    t(action().settle ? "conversation.threads.archive" : "conversation.chats.bringBack");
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

/**
 * The chats of a bot: the open ones by day, the newest first, and then the Settled group. The Settled group
 * starts open on the All chats page, and in the Chats tab when no open chat shows above it. Otherwise it
 * starts closed. Each list shows a page of chats at a time. `chatState` gives the state and the group of each chat.
 * The Chats tab of the bot sheet and the All chats page use this one list.
 */
export function AgentSessions(props: AgentSessionsListProps) {
  const { t, format } = useText();
  const titleId = createUniqueId();
  const [pages, setPages] = createSignal(1);
  // Undefined until the user opens or closes the Settled group: it then keeps that choice.
  const [settledChoice, setSettledChoice] = createSignal<boolean | undefined>(undefined);
  const [settledPages, setSettledPages] = createSignal(1);
  // The times of the rows change while the panel stays open, so the clock moves once a minute.
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(clock));
  const all = createMemo(() => sessionChats(props));
  const searching = () => (props.query ?? "").trim().length > 0;
  const chats = createMemo(() => ({
    open: matching(all().open, props.query ?? ""),
    settled: matching(all().settled, props.query ?? ""),
  }));
  // An empty page with only a closed group label reads as broken, so the group starts open when it is alone.
  const settledOpen = () => settledChoice() ?? (props.layout === "page" || all().open.length === 0);
  // A search looks in the settled chats too, so the group opens while there is a search text.
  const settledShownOpen = () => settledOpen() || searching();
  const openShown = () => pages() * SETTLED_PAGE_SIZE;
  const settledShown = () => settledPages() * SETTLED_PAGE_SIZE;
  const groups = createMemo(() => groupSessionsByDay(chats().open.slice(0, openShown()), now()));
  return (
    <section class="agent-sessions" data-layout={props.layout ?? "tab"} aria-label={t("conversation.chats.title")}>
      <Show when={props.layout !== "page"}>
        <div class="agent-sessions-top">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            class="agent-sessions-new"
            disabled={!props.canStartNew}
            onClick={() => props.onNew()}
          >
            <Plus aria-hidden="true" />
            {t("conversation.chats.new")}
          </Button>
          <Show when={props.onAllChats}>
            {(open) => (
              <Button variant="ghost" size="sm" type="button" class="agent-sessions-all" onClick={() => open()()}>
                {t("conversation.chats.all")}
              </Button>
            )}
          </Show>
        </div>
      </Show>
      <For each={groups()} keyed={(group) => group.day}>
        {(group) => (
          <section class="agent-sessions-group" aria-labelledby={`${titleId}-${group().day}`}>
            <div class="agent-sessions-group-header">
              <h3 id={`${titleId}-${group().day}`} class="agent-sessions-group-title">
                <span>{sessionDayLabel(group().day, now(), t, format)}</span>
                <span class="agent-sessions-group-count">{format.number(group().chats.length)}</span>
              </h3>
            </div>
            <div class="agent-sessions-list">
              <For each={group().chats} keyed={(chat) => chat.key}>
                {(chat) => <ChatRow {...props} chat={chat()} now={now()} underDay />}
              </For>
            </div>
          </section>
        )}
      </For>
      <ShowMore rest={chats().open.length - openShown()} onMore={() => setPages((value) => value + 1)} />
      <Show when={chats().settled.length > 0}>
        <section class="agent-sessions-group agent-sessions-settled" aria-labelledby={`${titleId}-settled`}>
          <div class="agent-sessions-group-header">
            <h3 class="agent-sessions-group-title">
              <Button
                variant="ghost"
                size="sm"
                type="button"
                id={`${titleId}-settled`}
                class="agent-sessions-settled-toggle"
                aria-expanded={settledShownOpen() ? "true" : "false"}
                onClick={() => setSettledChoice(!settledOpen())}
              >
                <span>{t("conversation.threads.archived")}</span>
                <span class="agent-sessions-group-count">{format.number(chats().settled.length)}</span>
                <ChevronRight class="agent-sessions-chevron" aria-hidden="true" />
              </Button>
            </h3>
          </div>
          <Show when={settledShownOpen()}>
            <div class="agent-sessions-list">
              <For each={chats().settled.slice(0, settledShown())} keyed={(chat) => chat.key}>
                {(chat) => <ChatRow {...props} chat={chat()} now={now()} underDay={false} />}
              </For>
            </div>
            <ShowMore
              rest={chats().settled.length - settledShown()}
              onMore={() => setSettledPages((value) => value + 1)}
            />
          </Show>
        </section>
      </Show>
      <Show when={searching() && chats().open.length === 0 && chats().settled.length === 0}>
        <p class="agent-sessions-empty" role="status">
          {t("conversation.chats.noMatch")}
        </p>
      </Show>
    </section>
  );
}
