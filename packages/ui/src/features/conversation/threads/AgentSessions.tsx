import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AppTextKey } from "@pokebots/i18n";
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
import { sidebarMessageTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { groupSessionsByDay, type SessionGroupId, sessionRowTime } from "./session-groups";
import { ThreadStatusMark } from "./ThreadStatusMark";
import { ThreadTitle } from "./ThreadTitle";
import { type ThreadHeaderProps, type ThreadItem, threadBusy } from "./thread-types";

export type AgentSessionsProps = Omit<ThreadHeaderProps, "phoneActions">;

/**
 * The actions of one session row: rename, stop, open beside the chat, settle or unsettle, and delete. On a
 * host that keeps the settle state, Settle and Unsettle change it for all devices of the user, as the
 * sidebar does; on another host, Settle archives the thread.
 */
function SessionRowMenu(props: SessionRowProps & { onRename: () => void }) {
  const { t } = useText();
  const side = () => props.session.kind === "side";
  const busy = () => threadBusy(props.session.status);
  /** A host that keeps the settle state settles the agent's own chat too. */
  const settleable = () => side() || (props.session.kind === "main" && props.settlement !== undefined);
  const settle = () =>
    props.settlement ? props.settlement.onSettle(props.session.id) : props.onArchive(props.session.id);
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "agent-sessions-row-menu" })}
        aria-label={t("conversation.sessions.actions", { title: props.session.title })}
        title={t("conversation.sessions.actions", { title: props.session.title })}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="agent-sessions-menu">
          <Show when={props.session.kind !== "draft" && props.onCopyLink}>
            {(copyLink) => (
              <DropdownMenu.Item onSelect={() => copyLink()(props.session.id)}>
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
          <Show when={side() && busy() && props.onStop}>
            {(stop) => (
              <DropdownMenu.Item onSelect={() => stop()(props.session.id)}>
                <Square aria-hidden="true" />
                {t("conversation.threads.stop")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={side() && props.onMoveToSide}>
            {(toSide) => (
              <DropdownMenu.Item onSelectAfterClose={() => toSide()(props.session.id)}>
                <PanelRight aria-hidden="true" />
                {t("conversation.threads.toSide")}
              </DropdownMenu.Item>
            )}
          </Show>
          {/*
            A running thread stops first. The archive of a delete cancels the queued messages, and Undo
            cannot bring them back, so a queued thread has no delete.
          */}
          <Show
            when={props.settled && props.settlement}
            fallback={
              <Show when={settleable()}>
                <DropdownMenu.Item disabled={busy()} onSelect={settle}>
                  <Archive aria-hidden="true" />
                  {t("conversation.threads.archive")}
                </DropdownMenu.Item>
              </Show>
            }
          >
            {(settlement) => (
              <DropdownMenu.Item onSelect={() => settlement().onUnsettle(props.session.id)}>
                <ArchiveRestore aria-hidden="true" />
                {t("sidebar.thread.unsettle")}
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={side() && props.onDelete}>
            {(remove) => (
              <DropdownMenu.Item
                class="ui-action-menu-danger"
                disabled={busy() || props.session.status.kind === "queued"}
                onSelect={() => remove()(props.session.id)}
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

interface SessionRowProps extends AgentSessionsProps {
  session: ThreadItem;
  /** The host settled the session: it shows in the Settled section, and its menu unsettles it. */
  settled?: boolean | undefined;
}

/** One open session. A click opens it and makes it the main session. */
function SessionRow(props: SessionRowProps & { now: number }) {
  const { t, format } = useText();
  const [renaming, setRenaming] = createSignal(false);
  const current = () => (props.session.id === props.activeId ? "true" : undefined);
  /** Side threads have full actions; the agent's own chat gets the menu when Copy link or Settle is available. */
  const actions = () =>
    props.session.kind === "side" ||
    (props.session.kind === "main" && (Boolean(props.onCopyLink) || props.settlement !== undefined));
  const finishRename = (value: string | null) => {
    if (!renaming()) return;
    setRenaming(false);
    const title = value?.trim();
    if (title && title !== props.session.title) props.onRename?.(props.session.id, title);
  };
  return (
    <div class="agent-sessions-row" aria-current={current()} data-kind={props.session.kind}>
      <Show
        when={renaming()}
        fallback={
          <Button
            variant="ghost"
            type="button"
            class="agent-sessions-open"
            onClick={() => props.onOpen(props.session.id)}
          >
            <Show when={props.session.stem}>
              <span class="agent-sessions-stem" aria-hidden="true" />
            </Show>
            <ThreadTitle class="agent-sessions-title" title={props.session.title} />
            <ThreadStatusMark status={props.session.status} unread={props.session.unread} />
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
          defaultValue={props.session.title}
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
        {/* On a pointer device the menu takes the place of the time while the row is hovered or focused. */}
        <span class="agent-sessions-trail">
          <span class="agent-sessions-time">{sessionRowTime(props.session, props.now, t, format)}</span>
          <Show when={actions()}>
            <SessionRowMenu {...props} onRename={() => setRenaming(true)} />
          </Show>
        </span>
      </Show>
    </div>
  );
}

/** The sessions shown before "All N sessions". */
const SESSIONS_SHOWN = 8;

const GROUP_TEXT = {
  today: "conversation.sessions.group.today",
  yesterday: "conversation.sessions.group.yesterday",
  earlier: "conversation.sessions.group.earlier",
} as const satisfies Record<SessionGroupId, AppTextKey>;

/**
 * The sessions of an agent as a timeline: Today, Yesterday and Earlier, newest first. A click on a row
 * opens that session. "+" starts one. "All N sessions" shows the rest; "Settled" expands the sessions that
 * the host settled and the archived ones.
 */
export function AgentSessions(props: AgentSessionsProps) {
  const { t, format } = useText();
  const titleId = createUniqueId();
  const [all, setAll] = createSignal(false);
  const [archivedOpen, setArchivedOpen] = createSignal(false);
  // The times of the rows change while the panel stays open, so the clock moves once a minute.
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(clock));
  /** The sessions that are not settled. They show by day. */
  const open = createMemo(() => {
    const settled = props.settlement?.settledIds;
    return settled ? props.sessions.filter((session) => !settled.has(session.id)) : props.sessions;
  });
  /**
   * The settled sessions, newest first. On a host where archived and settled are one state, the archived
   * sessions are settled sessions too, in the same list; on another host they show after the settled ones.
   */
  const settledSessions = createMemo(() => {
    const settled = props.settlement?.settledIds;
    if (!settled) return [];
    const rows = props.sessions
      .filter((session) => settled.has(session.id))
      .map((session) => ({ session, archived: false }));
    if (props.settlement?.archivedSettled) rows.push(...props.archived.map((session) => ({ session, archived: true })));
    return rows.toSorted((left, right) => Date.parse(right.session.updatedAt) - Date.parse(left.session.updatedAt));
  });
  /** The archived sessions that show apart, with the archive mark: only on a host that keeps two states. */
  const archivedApart = () => (props.settlement?.archivedSettled ? [] : props.archived);
  const groups = createMemo(() => {
    const shown = groupSessionsByDay(open(), now());
    if (all()) return shown;
    let room = SESSIONS_SHOWN;
    return shown
      .map((group) => {
        const items = group.items.slice(0, room);
        room -= items.length;
        return { ...group, items };
      })
      .filter((group) => group.items.length > 0);
  });
  const hasMoreActive = () => open().length > SESSIONS_SHOWN;
  const hasArchived = () => settledSessions().length > 0 || props.archived.length > 0;
  const showFooter = () => hasMoreActive() || hasArchived();
  const newSession = (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      class="agent-sessions-new"
      aria-label={t("conversation.sessions.new")}
      title={t("conversation.sessions.new")}
      disabled={!props.canStartNew}
      onClick={() => props.onNew()}
    >
      <Plus aria-hidden="true" />
    </Button>
  );
  return (
    <section class="agent-sessions" aria-label={t("conversation.sessions.title")}>
      <Show when={groups().length === 0}>
        <div class="agent-sessions-group-header">{newSession}</div>
      </Show>
      <For each={groups()} keyed={(group) => group.id}>
        {(group, index) => (
          <section class="agent-sessions-group" aria-labelledby={`${titleId}-${group().id}`}>
            <div class="agent-sessions-group-header">
              <h3 id={`${titleId}-${group().id}`} class="agent-sessions-group-title">
                {t(GROUP_TEXT[group().id])}
                <span class="agent-sessions-group-count">{format.number(group().items.length)}</span>
              </h3>
              <Show when={index() === 0}>{newSession}</Show>
            </div>
            <div class="agent-sessions-list">
              <For each={group().items} keyed={(session) => session.id}>
                {(session) => <SessionRow {...props} session={session()} now={now()} />}
              </For>
            </div>
          </section>
        )}
      </For>
      <Show when={showFooter()}>
        <div class="agent-sessions-footer">
          <Show when={hasMoreActive()} fallback={<span />}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="agent-sessions-footer-link agent-sessions-all"
              aria-expanded={all() ? "true" : "false"}
              onClick={() => setAll((open) => !open)}
            >
              <span>
                {t("conversation.sessions.allCount", { count: props.sessions.length + props.archived.length })}
              </span>
            </Button>
          </Show>
          <Show when={hasArchived()}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="agent-sessions-footer-link agent-sessions-archived-toggle"
              aria-expanded={archivedOpen() ? "true" : "false"}
              onClick={() => setArchivedOpen((open) => !open)}
            >
              <span>{t("conversation.threads.archived")}</span>
              <ChevronRight class="agent-sessions-chevron" aria-hidden="true" />
            </Button>
          </Show>
        </div>
      </Show>
      <Show when={archivedOpen() && hasArchived()}>
        <div class="agent-sessions-list agent-sessions-archived-list">
          <For each={settledSessions()} keyed={(row) => row.session.id}>
            {(row) => (
              <Show
                when={row().archived}
                fallback={<SessionRow {...props} session={row().session} settled now={now()} />}
              >
                {/* An archived session opens again when it opens, so it cannot move beside the chat first. */}
                <SessionRow
                  {...props}
                  session={row().session}
                  settled
                  now={now()}
                  onOpen={props.onRestore}
                  onMoveToSide={undefined}
                />
              </Show>
            )}
          </For>
          <For each={archivedApart()} keyed={(session) => session.id}>
            {(session) => (
              <div class="agent-sessions-row" data-archived="">
                <Button
                  variant="ghost"
                  type="button"
                  class="agent-sessions-open"
                  title={t("conversation.threads.restore")}
                  onClick={() => props.onRestore(session().id)}
                >
                  <Archive class="agent-sessions-archived-icon" aria-hidden="true" />
                  <ThreadTitle class="agent-sessions-title" title={session().title} />
                  <span class="agent-sessions-time">{sidebarMessageTime(session().updatedAt, format)}</span>
                </Button>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
