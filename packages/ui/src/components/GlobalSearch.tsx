import type { AppTextKey } from "@pokebots/i18n";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  Button,
  CalendarClock,
  Combobox,
  Command,
  CornerDownLeft,
  Dialog,
  File as FileIcon,
  Hash,
  Input,
  Kbd,
  Search,
  type Settings,
  Spinner,
  Tabs,
} from "@pokebots/ui";
import type { AgentProfile } from "@pokebots/ui/data";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { useText } from "@pokebots/ui/text";
import { Dynamic, type JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";
import { createScrollFades } from "./createScrollFades";
import { GlobalSearchPlush } from "./GlobalSearchPlush";
import {
  type ActionResult,
  type AgentResult,
  agentsByName,
  type ChannelResult,
  createRemoteSearch,
  type FileResult,
  type GlobalSearchAction,
  type GlobalSearchChannel,
  type GlobalSearchFile,
  type GlobalSearchResult,
  type GlobalSearchRoutine,
  indexed,
  indexSearchAgents,
  indexSessions,
  type MessageHit,
  type MessageResult,
  matching,
  matchingAgents,
  messagePreview,
  type Option,
  type PagedSearch,
  type RemoteSearch,
  type RoutineResult,
  type SessionResult,
} from "./global-search-model";
import { playDialogExit, trackResultHighlight, trackResultsHeight } from "./global-search-motion";
import { matchParts, normalizedSearchText, snippetAround } from "./global-search-text";
import {
  backspaceOnEmpty,
  cmdEnterTarget,
  createPointerMoveGuard,
  enterRow,
  matchingSessions,
  openSearchPalette,
  parsePaletteQuery,
  RECENT_SESSION_LIMIT,
  recentSessions,
  SEARCH_PALETTE_STATUSES,
  type SearchPaletteMode,
  type SearchPaletteRow,
  type SearchPaletteSession,
  type SearchPaletteState,
  type SearchPaletteStatus,
  scopeTarget,
  sessionsForScope,
} from "./search-palette-mode";
import { VirtualListbox, type VirtualRowProps } from "./VirtualListbox";

// Shown as the old new-session picker showed it. The key is handled in the input keydown.
const NEW_BOT_SHORTCUT = "⌥⌘N";

const SEARCH_TABS = ["all", "active", "agents", "sessions", "channels", "messages", "files", "routines"] as const;
type SearchTab = (typeof SEARCH_TABS)[number];

export type {
  GlobalSearchAction,
  GlobalSearchChannel,
  GlobalSearchFile,
  GlobalSearchPage,
  GlobalSearchRoutine,
} from "./global-search-model";

type SectionKey =
  | SearchPaletteStatus
  | "recentSessions"
  | "agents"
  | "sessions"
  | "channels"
  | "messages"
  | "files"
  | "routines"
  | "actions"
  | "settings";

/** A row of the palette: a result of global search, or a session of a bot. */
type PaletteResult = GlobalSearchResult | (SessionResult & Option);

interface GlobalSearchSection {
  key: SectionKey;
  total: number;
  /** More results exist than `total` counts: the source loads pages and does not count them. */
  more: boolean;
  items: PaletteResult[];
}

interface GlobalSearchProps {
  open: boolean;
  /** `global` searches everything. `scoped` lists the sessions of one bot. `newSession` lists bots to start a new session with. */
  mode?: SearchPaletteMode;
  /** The bot that `scoped` mode opens on. Without it, `scoped` opens as `global`. */
  scopeAgentId?: string | undefined;
  agents: AgentProfile[];
  /** The sessions of the bots: side threads, and each bot's own chat. Omit to hide sessions. */
  sessions?: SearchPaletteSession[] | undefined;
  /** The keys of the sessions that this window opened, the newest first. The empty palette lists them in this order. */
  visitedSessions?: readonly string[] | undefined;
  /** The key of the session on screen, which the empty palette leaves out. Undefined with no chat on screen. */
  openSession?: string | undefined;
  /** Omit to hide the Channels filter, for a client or server without channels. */
  channels?: GlobalSearchChannel[] | undefined;
  /** Omit to hide the Routines filter. */
  routines?: GlobalSearchRoutine[] | undefined;
  routinesLoading?: boolean;
  /** Commands and settings pages. They show in All when the query matches. */
  actions?: GlobalSearchAction[];
  /** Omit to hide the Messages filter. The Messages filter loads the next page as the user scrolls. */
  onSearchMessages?: PagedSearch<MessageHit>;
  /** Omit to hide the Files filter. An empty query lists the newest files. */
  onSearchFiles?: PagedSearch<GlobalSearchFile> | undefined;
  onOpenChange: (open: boolean) => void;
  onSelectAgent: (agentId: string) => void;
  onSelectChannel?: (channelId: string) => void;
  /** A message result, and a file result, which opens the message that carries the file. */
  onSelectMessage: (agentId: string, messageId: string) => void;
  onSelectRoutine?: (routine: GlobalSearchRoutine) => void;
  /** An explicit history result, including the agent's own chat. */
  onSelectSession?: (agentId: string, sessionId: string) => void;
  /** ⌘Enter on a row of a bot, and Enter in `newSession` mode. Omit to hide both. */
  onNewSession?: ((agentId: string) => void) | undefined;
  /** ⌥⌘N in `newSession` mode. Omit to hide the action. */
  onNewBot?: () => void;
  /** The palette opened. The host can read the side threads of these bots, so their sessions list. */
  onOpenSessions?: (agentIds: string[]) => void;
}

// All shows a preview of each kind; a filter shows the full list.
const ALL_SECTION_LIMIT = 5;
// First guesses for the virtual list, from the CSS: a row is 44 px high, and a section header
// is control-sm high, with space-1-5 above it when a row comes before it.
const RESULT_HEIGHT = 44;
const SECTION_HEIGHT = 28;
const SPACED_SECTION_HEIGHT = 34;

const TAB_LABEL = {
  all: "conversation.globalSearch.tab.all",
  active: "conversation.globalSearch.tab.active",
  agents: "conversation.globalSearch.tab.agents",
  sessions: "conversation.globalSearch.section.sessions",
  channels: "conversation.globalSearch.tab.channels",
  messages: "conversation.globalSearch.tab.messages",
  files: "conversation.globalSearch.tab.files",
  routines: "conversation.globalSearch.tab.routines",
} as const satisfies Record<SearchTab, AppTextKey>;

const STATUS_LABEL = {
  waiting: "conversation.tasks.section.needsYou",
  unread: "conversation.tasks.section.unread",
  working: "conversation.tasks.section.working",
} as const satisfies Record<SearchPaletteStatus, AppTextKey>;

const SECTION_LABEL = {
  ...STATUS_LABEL,
  recentSessions: "conversation.globalSearch.section.recentSessions",
  agents: "conversation.globalSearch.tab.agents",
  sessions: "conversation.globalSearch.section.sessions",
  channels: "conversation.globalSearch.tab.channels",
  messages: "conversation.globalSearch.tab.messages",
  files: "conversation.globalSearch.tab.files",
  routines: "conversation.globalSearch.tab.routines",
  actions: "conversation.globalSearch.section.actions",
  settings: "conversation.globalSearch.section.settings",
} as const satisfies Record<SectionKey, AppTextKey>;

function isSearchTab(value: string): value is SearchTab {
  return SEARCH_TABS.some((tab) => tab === value);
}

function section(
  key: SectionKey,
  results: PaletteResult[],
  options: { limit?: number | undefined; total?: number | undefined; more?: boolean } = {},
): GlobalSearchSection {
  return {
    key,
    total: Math.max(options.total ?? 0, results.length),
    more: options.more ?? false,
    items: options.limit === undefined ? results : results.slice(0, options.limit),
  };
}

// A Kobalte collection node holds a section or a result.
function sectionOf(value: PaletteResult | GlobalSearchSection): GlobalSearchSection | undefined {
  return "items" in value ? value : undefined;
}

function resultOf(value: PaletteResult | GlobalSearchSection): PaletteResult | undefined {
  return "kind" in value ? value : undefined;
}

/** What the keys need to know of a row. */
function rowOf(result: PaletteResult | undefined): SearchPaletteRow | undefined {
  if (!result) return undefined;
  switch (result.kind) {
    case "agent":
      return { kind: "agent", agentId: result.agent.id };
    case "session":
      return { kind: "session", agentId: result.session.agentId };
    case "message":
      return { kind: "message", agentId: result.agent.id };
    case "file":
      return { kind: "file", agentId: result.file.agentId };
    case "routine":
      return { kind: "routine", agentId: result.agent?.id };
    case "channel":
    case "action":
      return { kind: result.kind };
  }
}

function Highlighted(props: { text: string; query: string }) {
  return (
    <For each={matchParts(props.text, props.query)} keyed={false}>
      {(part) => (
        <Show when={part().match} fallback={part().text}>
          <mark class="global-search-match">{part().text}</mark>
        </Show>
      )}
    </For>
  );
}

/** The highlight that slides under the active row. It sits first in the results, behind the rows. */
function ResultHighlight(props: { onActiveRow: (row: HTMLElement | undefined) => void }) {
  let element: HTMLDivElement | undefined;
  let stop: (() => void) | undefined;
  onSettled(() => {
    const results = element?.parentElement;
    if (element && results) stop = trackResultHighlight(results, element, props.onActiveRow);
  });
  onCleanup(() => stop?.());
  return <div ref={element} class="global-search-highlight" aria-hidden="true" hidden />;
}

/** The content of the results. The results follow its height with a transition. */
function ResultsBody(props: { children: JSX.Element; onResize: () => void }) {
  let element: HTMLDivElement | undefined;
  let stop: (() => void) | undefined;
  onSettled(() => {
    const results = element?.parentElement;
    if (element && results) stop = trackResultsHeight(results, element, props.onResize);
  });
  onCleanup(() => stop?.());
  return (
    <div ref={element} class="global-search-results-body">
      {props.children}
    </div>
  );
}

/** Plays the exit of the dialog when the search closes. */
function DialogExitMotion(props: { dialog: () => HTMLElement | undefined }) {
  onCleanup(() => {
    const dialog = props.dialog();
    if (dialog) playDialogExit(dialog);
  });
  return undefined;
}

/** The pill behind the selected filter. It moves only after its first place, so it does not slide in on open. */
function FilterPill() {
  let element: HTMLDivElement | undefined;
  let frame: number | undefined;
  onSettled(() => {
    frame = requestAnimationFrame(() => element?.removeAttribute("data-initializing"));
  });
  onCleanup(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
  });
  return <Tabs.Indicator ref={element} class="global-search-filter-pill" data-initializing="" />;
}

function SectionRow(props: { section: GlobalSearchSection; spaced: boolean; row: VirtualRowProps }) {
  const { t } = useText();
  return (
    <Combobox.Section class="global-search-section" data-spaced={props.spaced ? "" : undefined} {...props.row}>
      <span>{t(SECTION_LABEL[props.section.key])}</span>
      <span class="global-search-section-count">
        {props.section.more
          ? t("conversation.globalSearch.countMore", { shown: props.section.total })
          : props.section.total}
      </span>
    </Combobox.Section>
  );
}

function ResultIcon(props: { icon: typeof Settings }) {
  return (
    <span class="global-search-icon" aria-hidden="true">
      <Dynamic component={props.icon} />
    </span>
  );
}

/** A row with a name that matches the query and one line of detail. */
function NamedRow(props: {
  name: string;
  detail?: string | undefined;
  time?: string | undefined;
  status?: SearchPaletteStatus | undefined;
  query: string;
}) {
  const { t } = useText();
  return (
    <>
      <Combobox.ItemLabel class="global-search-result-title" dir="auto">
        <Highlighted text={props.name} query={props.query} />
      </Combobox.ItemLabel>
      <Show when={props.detail}>
        {(detail) => (
          <span class="global-search-result-detail" dir="auto">
            <Highlighted text={detail()} query={props.query} />
          </span>
        )}
      </Show>
      <Show when={props.status}>
        {(status) => (
          <span class="global-search-result-status" data-status={status()}>
            {t(STATUS_LABEL[status()])}
          </span>
        )}
      </Show>
      <Show when={props.time}>
        <span class="global-search-result-time">{props.time}</span>
      </Show>
    </>
  );
}

function MessageResultRow(props: { result: MessageResult; query: string }) {
  const { t } = useText();
  return (
    <>
      <span class="global-search-result-head">
        <span class="global-search-result-title" dir="auto">
          {props.result.agent.name}
        </span>
        <Show when={props.result.message.author === "you"}>
          <span class="global-search-result-author">{t("conversation.globalSearch.you")}</span>
        </Show>
      </span>
      <Combobox.ItemLabel class="global-search-result-detail" dir="auto">
        <Highlighted text={snippetAround(messagePreview(props.result.message), props.query)} query={props.query} />
      </Combobox.ItemLabel>
      <span class="global-search-result-time">{props.result.message.time}</span>
    </>
  );
}

/** The time of a session: the clock for today, the day for an earlier date. Empty when the date is unknown. */
function sessionTime(updatedAt: string, format: ReturnType<typeof useText>["format"]): string | undefined {
  const time = Date.parse(updatedAt);
  if (!time) return undefined;
  const sameDay = new Date(time).toDateString() === new Date().toDateString();
  return format.date(time, sameDay ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
}

/** The bot of a side thread and its last message, moved to the match. Inside a bot, only the message. */
function sessionDetail(result: SessionResult, query: string, scoped: boolean): string {
  const { main, lastMessage } = result.session;
  const message = lastMessage ? snippetAround(lastMessage, query) : "";
  return [main || scoped ? "" : result.agent.name, message].filter(Boolean).join(" · ");
}

/** The last message of a bot, or its title when the title is why the bot matches. */
function agentDetail(agent: AgentProfile, query: string): string {
  const needle = normalizedSearchText(query);
  const has = (text: string) => normalizedSearchText(text).includes(needle);
  if (!agent.preview || (needle && !has(agent.name) && has(agent.title))) return agent.title;
  return snippetAround(agent.preview, query);
}

function ResultRow(props: {
  result: PaletteResult;
  query: string;
  /** The list holds the sessions of one bot, so the rows do not name it. */
  scoped: boolean;
  /** The bot's own chat, for its state and time on the row of the bot. */
  ownChat: (agentId: string) => SearchPaletteSession | undefined;
}) {
  const { format } = useText();
  // The row is keyed by its result, so the kind and the parts to show do not change.
  const result = untrack(() => props.result);
  // The state, the time and the last message of a chat change while the palette is open.
  const session = (first: SessionResult) => (props.result.kind === "session" ? props.result : first);
  const agent = (first: AgentResult) => (props.result.kind === "agent" ? props.result : first).agent;
  switch (result.kind) {
    case "session":
      return (
        <>
          <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          <NamedRow
            name={session(result).session.main && !props.scoped ? result.agent.name : session(result).session.title}
            detail={sessionDetail(session(result), props.query, props.scoped)}
            status={session(result).session.status}
            time={sessionTime(session(result).session.updatedAt, format)}
            query={props.query}
          />
        </>
      );
    case "agent":
      return (
        <>
          <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          <NamedRow
            name={result.agent.name}
            detail={agentDetail(agent(result), props.query)}
            status={props.ownChat(result.agent.id)?.status}
            time={sessionTime(props.ownChat(result.agent.id)?.updatedAt ?? "", format)}
            query={props.query}
          />
        </>
      );
    case "channel":
      return (
        <>
          <ResultIcon icon={Hash} />
          <NamedRow name={result.channel.name} detail={result.channel.detail} query={props.query} />
        </>
      );
    case "message":
      return (
        <>
          <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          <MessageResultRow result={result} query={props.query} />
        </>
      );
    case "file":
      return (
        <>
          <ResultIcon icon={FileIcon} />
          <NamedRow name={result.file.name} detail={result.agent.name} time={result.file.time} query={props.query} />
        </>
      );
    case "routine":
      return (
        <>
          {result.agent ? (
            <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          ) : (
            <ResultIcon icon={CalendarClock} />
          )}
          <NamedRow name={result.routine.name} detail={result.routine.detail} query={props.query} />
        </>
      );
    case "action":
      return (
        <>
          <ResultIcon icon={result.action.icon} />
          <NamedRow name={result.action.label} detail={result.action.detail} query={props.query} />
        </>
      );
  }
}

export function GlobalSearch(props: GlobalSearchProps) {
  const { t } = useText();
  const [tab, setTab] = createSignal<SearchTab>("all");
  const [query, setQuery] = createSignal("");
  // The mode and the scope of the palette. The query lives in its own signal: the input owns it.
  // A scope that is not among the bots opens the palette in global mode.
  const listedScope = () =>
    props.scopeAgentId !== undefined && props.agents.some((agent) => agent.id === props.scopeAgentId)
      ? props.scopeAgentId
      : undefined;
  const [frame, setFrame] = createSignal<Omit<SearchPaletteState, "query">>(
    untrack(() => openSearchPalette(props.mode ?? "global", listedScope())),
  );
  const mode = () => frame().mode;
  const scopeAgentId = () => frame().scopeAgentId;
  /** The key of the row that the keyboard is on. Undefined: Enter opens the first row. */
  const [activeKey, setActiveKey] = createSignal<string | undefined>();
  let input: HTMLInputElement | undefined;
  let retryButton: HTMLButtonElement | undefined;
  let dialog: HTMLDivElement | undefined;
  let results: HTMLElement | undefined;
  let scrollToKey: ((key: string) => void) | undefined;
  // The overlay mounts the search when it opens and removes it when it closes, so the dialog gets no
  // close event. A dismissed search gives focus back to the element that had it before; an opened
  // result leaves focus to the view it opens.
  const focused = document.activeElement;
  const opener = focused instanceof HTMLElement && focused !== document.body ? focused : undefined;
  let resultOpened = false;
  onCleanup(() => {
    if (resultOpened || !opener) return;
    requestAnimationFrame(() => {
      const current = document.activeElement;
      if (opener.isConnected && (!current || current === document.body)) opener.focus({ preventScroll: true });
    });
  });
  const scrollFades = createScrollFades();
  onCleanup(scrollFades.stop);
  onCleanup(() => input?.removeEventListener("keydown", onInputKeyDownCapture, true));
  // Only a real pointer move may move the highlight; typing keeps it on the top match. A row reacts
  // to pointermove, so the results stop an unmoved one in the capture phase, before it reaches the row.
  const pointerMoved = createPointerMoveGuard();
  function onResultsPointerMoveCapture(event: PointerEvent): void {
    if (!pointerMoved(event.clientX, event.clientY)) event.stopPropagation();
  }
  onCleanup(() => results?.removeEventListener("pointermove", onResultsPointerMoveCapture, true));

  const visibleTabs = createMemo(() =>
    SEARCH_TABS.filter(
      (candidate) =>
        ((candidate !== "sessions" && candidate !== "active") || props.sessions !== undefined) &&
        (candidate !== "channels" || props.channels !== undefined) &&
        (candidate !== "messages" || props.onSearchMessages !== undefined) &&
        (candidate !== "files" || props.onSearchFiles !== undefined) &&
        (candidate !== "routines" || props.routines !== undefined),
    ),
  );
  const agentsById = createMemo(() => new Map(props.agents.map((agent) => [agent.id, agent])));
  // The signs and `is:` words are filters of the global palette only.
  const typed = createMemo(() => (mode() === "global" ? parsePaletteQuery(query()) : { text: query() }));
  const normalizedQuery = createMemo(() => normalizedSearchText(typed().text));
  /** A typed filter chooses the list, so the remote searches rest. */
  const typedFilter = () => typed().only !== undefined || typed().status !== undefined;

  const messageSearch = createRemoteSearch(
    () => {
      const search = props.onSearchMessages;
      const value = normalizedQuery();
      const category = tab();
      if (typedFilter()) return null;
      if (!props.open || mode() !== "global" || !search || !value || (category !== "all" && category !== "messages"))
        return null;
      return { search, query: value };
    },
    (hit) => `${hit.agentId}:${hit.message.id}`,
  );
  const fileSearch = createRemoteSearch(
    () => {
      const search = props.onSearchFiles;
      const value = normalizedQuery();
      const category = tab();
      if (typedFilter()) return null;
      // The Files filter lists the newest files before the user types.
      if (!props.open || mode() !== "global" || !search || (category === "all" ? !value : category !== "files"))
        return null;
      return { search, query: value };
    },
    (file) => `${file.agentId}:${file.messageId}:${file.id}`,
  );

  // Search text memoized per list change; the filter runs on every input.
  const agentItems = createMemo(() => indexSearchAgents(props.agents));
  // New session mode keeps the order of the sidebar, so ⌘1–9 opens the bots that the user put at the top.
  const orderedAgentItems = createMemo(() =>
    indexed(props.agents.map((agent): AgentResult => ({ kind: "agent", agent }))),
  );
  const sessionItems = createMemo(() => {
    const items = indexSessions(props.sessions ?? [], agentsById());
    return new Map(items.map((item) => [item.session, item]));
  });
  /** The rows of sessions, in the order of `list`. A session of a bot that is not listed has no row. */
  const sessionRows = (list: readonly SearchPaletteSession[]) =>
    list.flatMap((session) => {
      const row = sessionItems().get(session);
      return row ? [row] : [];
    });
  const knownSessions = createMemo(() => [...sessionItems().keys()]);
  const ownChats = createMemo(
    () => new Map(knownSessions().flatMap((session) => (session.main ? [[session.agentId, session] as const] : []))),
  );
  const activeCount = createMemo(() => knownSessions().filter((session) => session.status !== undefined).length);
  const botName = (agentId: string) => agentsById().get(agentId)?.name;
  /** The sessions in each of the states, each state in its own section. */
  const activeSections = (statuses: readonly SearchPaletteStatus[], value: string) => {
    const found = matchingSessions(knownSessions(), value, botName);
    return statuses.map((status) => section(status, sessionRows(found.filter((session) => session.status === status))));
  };
  const channelItems = createMemo(() =>
    indexed((props.channels ?? []).map((channel): ChannelResult => ({ kind: "channel", channel }))),
  );
  const routineItems = createMemo(() =>
    indexed(
      (props.routines ?? []).map(
        (routine): RoutineResult => ({
          kind: "routine",
          routine,
          agent: routine.agentId ? agentsById().get(routine.agentId) : undefined,
        }),
      ),
    ),
  );
  const actionItems = createMemo(() =>
    indexed((props.actions ?? []).map((action): ActionResult => ({ kind: "action", action }))),
  );
  const messageItems = createMemo(() =>
    indexed(
      messageSearch.items().flatMap(({ agentId, message }): MessageResult[] => {
        const agent = agentsById().get(agentId);
        return agent && message.kind !== "thinking" && messagePreview(message)
          ? [{ kind: "message", agent, message }]
          : [];
      }),
    ),
  );
  const fileItems = createMemo(() =>
    indexed(
      fileSearch.items().flatMap((file): FileResult[] => {
        const agent = agentsById().get(file.agentId);
        return agent ? [{ kind: "file", agent, file }] : [];
      }),
    ),
  );

  const actionSections = (value: string) => {
    const actions = matching(actionItems(), value);
    return (["actions", "settings"] as const).map((group) =>
      section(
        group,
        actions.filter((result) => result.action.group === group),
      ),
    );
  };

  const sections = createMemo<GlobalSearchSection[]>(() => {
    const value = normalizedQuery();
    const category = tab();
    const list = (key: SectionKey, items: PaletteResult[]) => [section(key, items)];
    // A remote section counts the results that are not loaded yet.
    const remote = (search: RemoteSearch<unknown>, limit?: number) => ({
      limit,
      total: search.total(),
      more: search.hasMore() && search.total() === undefined,
    });
    let groups: GlobalSearchSection[];
    if (mode() === "newSession") groups = list("agents", matchingAgents(orderedAgentItems(), value));
    else if (mode() === "scoped") {
      const agentId = scopeAgentId();
      groups = list("sessions", agentId ? sessionRows(sessionsForScope(knownSessions(), agentId, value)) : []);
    } else if (typed().status) groups = activeSections([typed().status ?? "waiting"], value);
    else if (typed().only === "agents") groups = list("agents", matchingAgents(agentItems(), value));
    else if (typed().only === "channels") groups = list("channels", matching(channelItems(), value));
    else if (typed().only === "actions") groups = actionSections(value);
    else if (category === "active") groups = activeSections(SEARCH_PALETTE_STATUSES, value);
    else if (category === "sessions")
      groups = list("sessions", sessionRows(matchingSessions(knownSessions(), value, botName)));
    else if (category === "agents") groups = list("agents", matchingAgents(agentItems(), value));
    else if (category === "channels") groups = list("channels", matching(channelItems(), value));
    else if (category === "messages")
      groups = [section("messages", value ? matching(messageItems(), value) : [], remote(messageSearch))];
    else if (category === "files") groups = [section("files", matching(fileItems(), value), remote(fileSearch))];
    else if (category === "routines") groups = list("routines", matching(routineItems(), value));
    else if (!value) {
      const recent = recentSessions(knownSessions(), RECENT_SESSION_LIMIT, props.visitedSessions, props.openSession);
      // A bot whose own chat is among the recent ones has its row there.
      const shown = new Set(recent.flatMap((session) => (session.main ? [session.agentId] : [])));
      groups = [
        ...list("recentSessions", sessionRows(recent)),
        ...list(
          "agents",
          agentItems().filter((item) => !shown.has(item.agent.id)),
        ),
        ...list("channels", channelItems()),
      ];
    } else {
      const preview = { limit: ALL_SECTION_LIMIT };
      groups = [
        section("agents", agentsByName(agentItems(), value), preview),
        // The row of a bot opens its own chat, so that chat does not show twice.
        section(
          "sessions",
          sessionRows(
            matchingSessions(
              knownSessions().filter((session) => !session.main),
              value,
              botName,
            ),
          ),
          preview,
        ),
        section("channels", matching(channelItems(), value), preview),
        section("messages", matching(messageItems(), value), remote(messageSearch, ALL_SECTION_LIMIT)),
        section("files", matching(fileItems(), value), remote(fileSearch, ALL_SECTION_LIMIT)),
        section("routines", matching(routineItems(), value), preview),
        // Actions and settings have no filter tab, so they show every match.
        ...actionSections(value),
      ];
    }
    return groups.filter((group) => group.items.length > 0);
  });
  // Visible order, for Enter on the first result and ⌘1–9.
  const flatResults = createMemo(() => sections().flatMap((group) => group.items));
  const firstKey = createMemo(() => flatResults()[0]?.key);
  /** The number that ⌘ opens each of the first nine rows with. */
  const numbers = createMemo(
    () =>
      new Map(
        flatResults()
          .slice(0, 9)
          .map((result, index) => [result.key, index + 1]),
      ),
  );
  // Holding ⌘ (Ctrl) shows the numbers on the rows.
  const [numbersShown, setNumbersShown] = createSignal(false);
  const onModifier = (event: KeyboardEvent) => setNumbersShown(event.metaKey || event.ctrlKey);
  const hideNumbers = () => setNumbersShown(false);
  window.addEventListener("keydown", onModifier, true);
  window.addEventListener("keyup", onModifier, true);
  window.addEventListener("blur", hideNumbers);
  onCleanup(() => {
    window.removeEventListener("keydown", onModifier, true);
    window.removeEventListener("keyup", onModifier, true);
    window.removeEventListener("blur", hideNumbers);
  });
  const routinesPending = () =>
    props.routinesLoading === true && (tab() === "routines" || (tab() === "all" && normalizedQuery() !== ""));
  const pending = () => messageSearch.pending() || fileSearch.pending() || routinesPending();
  // A failed search is not an empty one: the user can retry it instead of reading "No results".
  const failed = () => messageSearch.failed() || fileSearch.failed();
  const retry = () => {
    messageSearch.retry();
    fileSearch.retry();
  };
  // A search that finds nothing shows "No results". The next search keeps it until it finds a result,
  // so the state does not mount again for each letter. The first search shows the spinner.
  const nothingFound = createMemo<boolean>((previous) => {
    if (flatResults().length > 0 || failed()) return false;
    return pending() ? previous === true : true;
  });
  // A source that is still loading and has nothing to show yet gets a spinner under the list.
  const searching = () => {
    const shown = new Set(sections().map((group) => group.key));
    return (
      (messageSearch.pending() && !shown.has("messages")) ||
      (fileSearch.pending() && !shown.has("files")) ||
      (routinesPending() && !shown.has("routines"))
    );
  };

  createEffect(
    () => ({
      open: props.open,
      mode: props.mode ?? "global",
      scopeAgentId: untrack(listedScope),
      onOpenSessions: props.onOpenSessions,
      agentIds: untrack(() => props.agents.map((agent) => agent.id)),
    }),
    ({ open, mode: next, scopeAgentId: scope, onOpenSessions, agentIds }) => {
      if (!open) return;
      setTab("all");
      setQuery("");
      setFrame(openSearchPalette(next, scope));
      requestAnimationFrame(() => input?.focus());
      // The side threads of a bot load when the palette first needs them.
      onOpenSessions?.(agentIds);
    },
  );
  /** Names the list that shows, so that a new one starts at its top and places the highlight at once. */
  function listName(): string {
    return [scopeAgentId() ?? "", tab(), typed().text, typedFilter() ? query() : ""].join(" ");
  }
  /** Search, and the signs that filter it. */
  function searchPlaceholder(): string {
    return [
      t("common.search"),
      `@ ${t(TAB_LABEL.agents)}`,
      ...(props.channels ? [`# ${t(TAB_LABEL.channels)}`] : []),
      ...(props.actions?.length ? [`> ${t(SECTION_LABEL.actions)}`] : []),
    ].join("   ");
  }
  // A new list starts at its top. The scroll of the old list can hide the new first rows.
  createEffect(listName, () => {
    if (results) results.scrollTop = 0;
  });

  /** Starts a new session with the bot of a row. Rows with no bot do nothing. */
  function startNewSession(result: PaletteResult | undefined): void {
    const agentId = cmdEnterTarget(rowOf(result));
    if (agentId === undefined || !props.onNewSession) return;
    resultOpened = true;
    props.onOpenChange(false);
    props.onNewSession(agentId);
  }

  function activate(result: PaletteResult | null | undefined): void {
    if (!result) return;
    if (mode() === "newSession") {
      // In this mode every row is a bot, and a pick starts a session with it.
      if (result.kind === "agent") startNewSession(result);
      return;
    }
    resultOpened = true;
    props.onOpenChange(false);
    switch (result.kind) {
      case "session":
        if (props.onSelectSession) props.onSelectSession(result.session.agentId, result.session.id);
        else if (result.session.main) props.onSelectAgent(result.session.agentId);
        return;
      case "agent":
        (props.onNewSession ?? props.onSelectAgent)(result.agent.id);
        return;
      case "channel":
        props.onSelectChannel?.(result.channel.id);
        return;
      case "message":
        props.onSelectMessage(result.agent.id, result.message.id);
        return;
      case "file":
        props.onSelectMessage(result.file.agentId, result.file.messageId);
        return;
      case "routine":
        props.onSelectRoutine?.(result.routine);
        return;
      case "action":
        result.action.run();
        return;
    }
  }

  // Only a filter shows the full list; All shows a preview of each source.
  const loadMore = () => {
    if (tab() === "messages") return messageSearch.loadMore;
    if (tab() === "files") return fileSearch.loadMore;
    return undefined;
  };

  // Kobalte looks for the active row only when the active key changes. In the virtual list that row
  // can render later, as after a wrap from the first row to the last, so the input follows the row.
  function followActiveRow(row: HTMLElement | undefined): void {
    if (row?.id) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
    setActiveKey(row?.dataset.resultKey);
  }

  /** The row that Enter opens: the active row, or the first one when the keyboard is on none. */
  const currentResult = () => {
    const key = activeKey();
    const results = flatResults();
    return (key === undefined ? undefined : results.find((result) => result.key === key)) ?? results[0];
  };

  /** Takes a new mode and scope, and clears the input when the query changes. */
  function movePalette(next: SearchPaletteState): void {
    // A bot opens from any filter, and leaving it goes back to that filter.
    if (next.mode === "scoped") returnTab = tab();
    setTab(next.mode === "scoped" ? "all" : returnTab);
    setFrame({ mode: next.mode, scopeAgentId: next.scopeAgentId, returnQuery: next.returnQuery });
    if (next.query !== query() && input) {
      input.value = next.query;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
  }
  const paletteState = (): SearchPaletteState => ({ ...frame(), query: query() });
  let returnTab: SearchTab = "all";
  // The forward arrow opens the bot of the row, when the row has one.
  const rowOpensBot = () => mode() === "global" && scopeTarget(rowOf(currentResult())) !== undefined;

  function cycleTab(step: 1 | -1): void {
    const tabs = visibleTabs();
    const index = tabs.indexOf(tab());
    setTab(tabs[(index + step + tabs.length) % tabs.length] ?? "all");
  }

  /**
   * ⌘Enter (Ctrl+Enter) starts a new session with the bot of the row. It runs in the capture phase on
   * the input, before Kobalte reads Enter and opens the row.
   */
  function onInputKeyDownCapture(event: KeyboardEvent): void {
    if (event.isComposing || event.key !== "Enter") return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    startNewSession(currentResult());
  }

  function onInputKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (mode() !== "global") return;
      // A typed filter replaces the filters, which are then hidden.
      if (typedFilter()) return;
      // Tab cycles the filters, so a failed search's Retry is reached here and not in the tab order.
      if (!event.shiftKey && retryButton?.isConnected) {
        retryButton.focus();
        return;
      }
      cycleTab(event.shiftKey ? -1 : 1);
      return;
    }
    if (
      (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
      !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
    ) {
      const forward = (event.key === "ArrowRight") !== (document.documentElement.dir === "rtl");
      const state = paletteState();
      // With text after the caret, the arrow moves the caret.
      const atEnd = input?.selectionStart === input?.value.length && input?.selectionEnd === input?.value.length;
      const next = forward ? (atEnd ? enterRow(state, rowOf(currentResult())) : undefined) : backspaceOnEmpty(state);
      if (next && next !== state) {
        event.preventDefault();
        movePalette(next);
      }
      return;
    }
    if (event.key === "Backspace" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      const state = paletteState();
      const next = backspaceOnEmpty(state);
      if (next !== state) {
        event.preventDefault();
        movePalette(next);
      }
      return;
    }
    // ⌥⌘N (Alt+Ctrl+N) starts a new bot from the new session palette.
    if (
      mode() === "newSession" &&
      props.onNewBot &&
      (event.metaKey || event.ctrlKey) &&
      event.altKey &&
      (event.code === "KeyN" || event.key.toLowerCase() === "n")
    ) {
      event.preventDefault();
      resultOpened = true;
      props.onOpenChange(false);
      props.onNewBot();
      return;
    }
    if (event.key === "Enter" && !input?.getAttribute("aria-activedescendant")) {
      const firstResult = flatResults()[0];
      if (!firstResult) return;
      event.preventDefault();
      activate(firstResult);
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    const index = Number(event.key) - 1;
    if (!Number.isInteger(index) || index < 0 || index > 8) return;
    // With no such result, the key still stops here: the server rail uses the same shortcut.
    event.preventDefault();
    activate(flatResults()[index]);
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay class="global-search-overlay" />
        <Dialog.Content
          ref={(element) => (dialog = element)}
          class="global-search-dialog"
          data-numbers={numbersShown() ? "" : undefined}
          aria-describedby={undefined}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.isComposing) props.onOpenChange(false);
          }}
        >
          <DialogExitMotion dialog={() => dialog} />
          <Dialog.Title class="sr-only">
            {mode() === "newSession" ? t("conversation.sessions.new") : t("conversation.globalSearch.title")}
          </Dialog.Title>
          <Combobox.Root<PaletteResult, GlobalSearchSection>
            options={sections()}
            optionGroupChildren="items"
            open={true}
            modal={false}
            triggerMode="input"
            closeOnSelection={false}
            shouldFocusWrap={true}
            allowsEmptyCollection={true}
            noResetInputOnBlur={true}
            onInputChange={setQuery}
            defaultFilter={() => true}
            optionValue={(result) => result.key}
            optionTextValue={(result) => result.text}
            optionLabel={(result) => result.label}
            onChange={activate}
            virtualized={true}
          >
            <Combobox.Control class="global-search-control">
              <Search aria-hidden="true" />
              <Show when={mode() === "scoped" && scopeAgentId() !== undefined}>
                <span class="global-search-scope" dir="auto">
                  {t("conversation.globalSearch.scope", { name: agentsById().get(scopeAgentId() ?? "")?.name ?? "" })}
                </span>
              </Show>
              <Combobox.Input
                as={Input}
                ref={(element) => {
                  input = element;
                  // Solid allows no onCleanup in a ref, so the component body removes the listener.
                  element.addEventListener("keydown", onInputKeyDownCapture, true);
                }}
                class="global-search-input"
                aria-label={
                  mode() === "newSession" ? t("conversation.sessions.new") : t("conversation.globalSearch.title")
                }
                placeholder={
                  mode() === "newSession"
                    ? t("conversation.globalSearch.placeholder.newSession")
                    : mode() === "scoped"
                      ? t("conversation.globalSearch.placeholder.scoped")
                      : searchPlaceholder()
                }
                autocomplete="off"
                autocapitalize="none"
                spellcheck={false}
                onKeyDown={onInputKeyDown}
              />
              {/* A typed filter chooses the list, so the filters leave. */}
              <Show when={mode() === "global" && !typedFilter()}>
                <Tabs.Root
                  value={tab()}
                  onChange={(value) => {
                    if (isSearchTab(value)) setTab(value);
                  }}
                  class="global-search-filters"
                >
                  <Tabs.List aria-label={t("conversation.globalSearch.filter")}>
                    <FilterPill />
                    <For each={visibleTabs()}>
                      {(value) => (
                        <Tabs.Trigger value={value}>
                          {t(TAB_LABEL[value])}
                          <Show when={value === "active" && activeCount() > 0}>
                            <span class="global-search-filter-count">{activeCount()}</span>
                          </Show>
                        </Tabs.Trigger>
                      )}
                    </For>
                  </Tabs.List>
                </Tabs.Root>
              </Show>
            </Combobox.Control>

            {/* The always-open results are the top Kobalte layer, so they get outside presses, not the dialog.
                Close as the modal Dialog does: not for a context menu, a press inside, or a toast. */}
            <Combobox.Content
              ref={(element) => {
                results = element;
                scrollFades.bind(element);
                element.addEventListener("pointermove", onResultsPointerMoveCapture, true);
              }}
              class={["global-search-results", scrollFades.classes()]}
              onScroll={scrollFades.measure}
              onPointerDownOutside={(event) => {
                const target = event.detail.originalEvent.target;
                if (event.detail.isContextMenu || !(target instanceof Element)) return;
                if (dialog?.contains(target) || target.closest("[data-kb-top-layer]")) return;
                props.onOpenChange(false);
              }}
            >
              <ResultHighlight onActiveRow={followActiveRow} />
              <ResultsBody onResize={scrollFades.measure}>
                <Combobox.Listbox
                  aria-label={t("conversation.globalSearch.results")}
                  scrollToItem={(key) => scrollToKey?.(key)}
                  data-list={listName()}
                >
                  {(collection) => (
                    <VirtualListbox
                      collection={collection()}
                      nodeKey={(node) => {
                        // Kobalte gives every section the key "".
                        const group = sectionOf(node.rawValue);
                        return group ? `section:${group.key}` : node.key;
                      }}
                      scrollElement={() => results}
                      estimateSize={(node, index) =>
                        node.type === "item" ? RESULT_HEIGHT : index === 0 ? SECTION_HEIGHT : SPACED_SECTION_HEIGHT
                      }
                      registerScrollToItem={(scroll) => {
                        scrollToKey = scroll;
                      }}
                      onEndReached={loadMore()}
                      renderRow={(node, index, row) => (
                        <>
                          <Show when={sectionOf(node().rawValue)}>
                            {(group) => <SectionRow section={group()} spaced={index() > 0} row={row} />}
                          </Show>
                          <Show when={resultOf(node().rawValue)}>
                            {(result) => (
                              <Combobox.Item
                                item={node()}
                                class="global-search-result"
                                data-first={node().key === firstKey() ? "" : undefined}
                                data-result-key={result().key}
                                {...row}
                              >
                                <ResultRow
                                  result={result()}
                                  query={typed().text}
                                  scoped={mode() === "scoped"}
                                  ownChat={(agentId) => ownChats().get(agentId)}
                                />
                                <Kbd class="global-search-result-enter" aria-hidden="true">
                                  <CornerDownLeft />
                                </Kbd>
                                <Show when={numbers().get(result().key)}>
                                  {(number) => (
                                    <Kbd class="global-search-result-number" aria-hidden="true">
                                      {number()}
                                    </Kbd>
                                  )}
                                </Show>
                              </Combobox.Item>
                            )}
                          </Show>
                        </>
                      )}
                    />
                  )}
                </Combobox.Listbox>
                <Show when={searching() && !nothingFound()}>
                  <div class="global-search-status">
                    <Spinner size="sm" />
                    <span>{t("conversation.globalSearch.searching")}</span>
                  </div>
                </Show>
                <Show when={failed() && !pending()}>
                  <div class="global-search-status global-search-failed" role="alert">
                    <span>{t("conversation.globalSearch.failed")}</span>
                    <Button
                      ref={(element: HTMLButtonElement) => {
                        retryButton = element;
                      }}
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={retry}
                    >
                      {t("common.retry")}
                    </Button>
                  </div>
                </Show>
                <Show when={nothingFound()}>
                  <div class="global-search-empty">
                    <GlobalSearchPlush input={() => input} searching={pending()} />
                    {t("conversation.globalSearch.empty")}
                  </div>
                </Show>
              </ResultsBody>
            </Combobox.Content>
          </Combobox.Root>
          <div class="global-search-footer" aria-hidden="true">
            <span class="global-search-hint">
              <Kbd>
                <CornerDownLeft />
              </Kbd>
              {mode() === "newSession" ? t("conversation.sessions.new") : t("conversation.globalSearch.hint.open")}
            </span>
            <Show when={rowOpensBot()}>
              <span class="global-search-hint">
                <Kbd>
                  <ArrowRight class="global-search-arrow" />
                </Kbd>
                {t("conversation.globalSearch.section.sessions")}
              </span>
            </Show>
            <Show when={mode() === "scoped"}>
              <span class="global-search-hint">
                <Kbd>
                  <ArrowLeft class="global-search-arrow" />
                </Kbd>
                {t("common.back")}
              </span>
            </Show>
            <Show when={mode() !== "newSession" && props.onNewSession}>
              <span class="global-search-hint">
                <Kbd>
                  <Command />
                </Kbd>
                <Kbd>
                  <CornerDownLeft />
                </Kbd>
                {t("conversation.sessions.new")}
              </span>
            </Show>
            <Show when={mode() === "global" && !typedFilter()}>
              <span class="global-search-hint">
                <Kbd>
                  <ArrowRightToLine class="global-search-arrow" />
                </Kbd>
                {t("conversation.globalSearch.hint.filter")}
              </span>
            </Show>
            <span class="global-search-hint">
              <Kbd>
                <Command />
              </Kbd>
              <Kbd>1–9</Kbd>
              {t("conversation.globalSearch.hint.jump")}
            </span>
            <span class="global-search-hint">
              <Kbd>{t("conversation.globalSearch.hint.escapeKey")}</Kbd>
              {t("conversation.globalSearch.hint.close")}
            </span>
            <Show when={mode() === "newSession" && props.onNewBot}>
              <span class="global-search-hint global-search-hint-end">
                {t("sidebar.new.agent")}
                <Kbd>{NEW_BOT_SHORTCUT}</Kbd>
              </span>
            </Show>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
