import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button, Typography } from "heroui-native";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { useMobileSession, useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useChannels } from "@/features/channels/components/use-channels";
import { PreviewChips } from "@/features/design-preview/components/preview-page";
import { MobileSearchResultRow } from "@/features/search/components/search-result-row";
import {
  MOBILE_SEARCH_FILTERS,
  type MobileSearchFilter,
  type MobileSearchSetting,
  mobileSearchSources,
  mobileSearchView,
  normalizeMobileSearchQuery,
} from "@/features/search/model/mobile-search";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { BlurEnter, BlurSwap, swapItemMotion } from "@/shared/components/blur-swap";
import { useTransitionMode } from "@/shared/lib/motion";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

const FILTER_LABEL = {
  all: "mobile.search.filter.all",
  agents: "mobile.search.filter.agents",
  channels: "mobile.search.filter.channels",
  messages: "mobile.search.filter.messages",
  files: "mobile.search.filter.files",
  routines: "mobile.search.filter.routines",
  settings: "mobile.search.filter.settings",
} as const satisfies Record<MobileSearchFilter, MobileTextKey>;

/** The new design names the kind of each result in gray, in the singular. */
const KIND_LABEL = {
  agents: "mobile.search.kind.agent",
  channels: "mobile.search.kind.channel",
  messages: "mobile.search.kind.message",
  files: "mobile.search.kind.file",
  routines: "mobile.search.kind.routine",
  settings: "mobile.search.kind.setting",
} as const satisfies Record<Exclude<MobileSearchFilter, "all">, MobileTextKey>;

// "Searching…" waits this long, so an answer that comes sooner never shows it.
const SEARCHING_DELAY = 200;

/**
 * Keeps the results of the previous host search while the next one loads, when the user is still
 * typing the same words on the same server. A new word starts with no results, not with old ones.
 */
function continuesSearch(previous: readonly unknown[] | undefined, next: readonly unknown[]): boolean {
  if (!previous || previous.length !== next.length || previous.slice(0, -1).some((part, index) => part !== next[index]))
    return false;
  const before = String(previous.at(-1));
  const now = String(next.at(-1));
  return now.startsWith(before) || before.startsWith(now);
}

/** The pages of the Settings sheet and of the server sheets and screens. They are not the desktop settings. */
function useSearchSettings(channelsSupported: boolean): MobileSearchSetting[] {
  const { t } = useText();
  const { activeServer, servers, canUseTasks } = useMobileWorkspace();
  const serverName = activeServer.name;
  const hasServer = servers.some((server) => server.id === activeServer.id);
  const hasChats = servers.some((server) => canUseTasks(server.id));
  return useMemo(() => {
    const app = t("mobile.app.route.settings");
    const pages: MobileSearchSetting[] = [
      { id: "profile", title: t("mobile.app.route.profile"), detail: app },
      { id: "sessions", title: t("mobile.app.route.accountSessions"), detail: app },
      { id: "appearance", title: t("mobile.settings.appearance.title"), detail: app },
      { id: "animations", title: t("mobile.settings.animations.title"), detail: app },
      { id: "language", title: t("mobile.settings.language.title"), detail: app },
      { id: "haptics", title: t("mobile.settings.feedback.haptics"), detail: app },
    ];
    if (isIOS)
      pages.push(
        { id: "notifications", title: t("mobile.settings.notifications.title"), detail: app },
        { id: "liveActivities", title: t("mobile.settings.liveActivities.title"), detail: app },
      );
    // "Go to" is under the agents, so its places are also results of what the user types.
    pages.push({ id: "settingsHome", title: app, detail: "", goTo: true });
    if (hasChats) pages.push({ id: "chats", title: t("mobile.app.route.threads"), detail: "", goTo: true });
    if (hasServer) pages.push({ id: "addAgent", title: t("mobile.agent.home.addAgent"), detail: "", goTo: true });
    pages.push(
      { id: "privacy", title: t("mobile.settings.privacy.title"), detail: app },
      { id: "conversations", title: t("mobile.settings.conversations.title"), detail: app },
      { id: "hiddenChats", title: t("mobile.settings.conversations.hiddenChats"), detail: app },
      ...(channelsSupported
        ? [{ id: "deletedChannels" as const, title: t("mobile.app.route.deletedChannels"), detail: serverName }]
        : []),
      { id: "support", title: t("mobile.settings.home.support"), detail: app },
      { id: "about", title: t("mobile.settings.home.about"), detail: app },
      { id: "serverOptions", title: t("mobile.server.drawer.serverSettings"), detail: serverName },
      { id: "serverMembers", title: t("mobile.app.route.members"), detail: serverName },
      { id: "serverRoutines", title: t("mobile.app.route.schedule"), detail: serverName },
      { id: "serverUsage", title: t("mobile.server.drawer.usage"), detail: serverName },
    );
    return pages;
  }, [t, serverName, channelsSupported, hasServer, hasChats]);
}

/**
 * The filter chips. They stay at the top while the results scroll under them. As on desktop, a server
 * without channels or without file search shows no filter for them.
 */
export function MobileSearchFilters({
  value,
  onChange,
}: {
  value: MobileSearchFilter;
  onChange: (filter: MobileSearchFilter) => void;
}) {
  const { t } = useText();
  const { activeServer, canSearchFiles } = useMobileWorkspace();
  const channelsSupported = useChannels(activeServer.id).supported;
  const filesSupported = canSearchFiles(activeServer.id);
  const filters = MOBILE_SEARCH_FILTERS.filter(
    (candidate) => (candidate !== "channels" || channelsSupported) && (candidate !== "files" || filesSupported),
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <PreviewChips
        options={filters.map((id) => ({ id, label: t(FILTER_LABEL[id]) }))}
        value={value}
        // The chips give their own tap feedback, so the choice adds none.
        onChange={onChange}
        paddingX={14}
      />
    </ScrollView>
  );
}

/**
 * The results of the home search for `query`: agents of every server and settings on this phone, and
 * the messages, files and routines that the open server's host finds. With no query and no filter, every
 * agent and channel shows. The host searches run only while `active`.
 */
export function MobileSearchResults({
  query,
  filter,
  active,
  after,
  hasOtherResults = false,
  onLeave,
}: {
  query: string;
  filter: MobileSearchFilter;
  active: boolean;
  /** Shows under the results of All, such as the open chats and "Go to". */
  after?: ReactNode;
  /** `after` holds matches of the query, so no other match is not "No matching results". */
  hasOtherResults?: boolean;
  /** Runs before a result opens what it names. */
  onLeave: () => void;
}) {
  const { t } = useText();
  const {
    activeAgents,
    searchAgents,
    servers,
    activeServer,
    hiddenChannelIds,
    searchMessages,
    canSearchFiles,
    searchFiles,
    loadRoutineCalendar,
  } = useMobileWorkspace();
  const { session } = useMobileSession();
  const queryScope = useQueryScope();
  const serverId = activeServer.id;
  // Each result names its kind on its row.
  const motion = useTransitionMode("searchTransitions");
  const filesSupported = canSearchFiles(serverId);
  const channelState = useChannels(serverId);
  const channels = useMemo(
    () =>
      channelState.supported
        ? channelState.channels.filter((channel) => !channel.archived && !hiddenChannelIds.includes(channel.id))
        : [],
    [channelState.supported, channelState.channels, hiddenChannelIds],
  );
  const agentsById = useMemo(() => new Map(activeAgents.map((agent) => [agent.id, agent])), [activeAgents]);
  // With more than one server, each agent result names its server, and opens on it.
  const serverNames = useMemo(
    () => (servers.length > 1 ? new Map(servers.map((server) => [server.id, server.name])) : null),
    [servers],
  );
  const settings = useSearchSettings(channelState.supported);

  // Search the host after typing stops, as the desktop search does, not on each character.
  const [hostQuery, setHostQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setHostQuery(normalizeMobileSearchQuery(query)), 150);
    return () => clearTimeout(timer);
  }, [query]);
  // The host searches run for the query that typing stopped at. The typed query tells what will run.
  const sources = mobileSearchSources(filter, hostQuery);
  const wanted = mobileSearchSources(filter, query);
  const typing = normalizeMobileSearchQuery(query) !== hostQuery;
  const messageKey = queryKeys.messageSearch(queryScope, serverId, hostQuery);
  const messages = useInfiniteQuery({
    queryKey: messageKey,
    queryFn: ({ pageParam }) => searchMessages(hostQuery, serverId, pageParam),
    // An empty cursor asks for the newest matches.
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: (previous, previousQuery) =>
      continuesSearch(previousQuery?.queryKey, messageKey) ? previous : undefined,
    enabled: active && sources.messages,
    retry: false,
  });
  const fileKey = queryKeys.fileSearch(queryScope, serverId, hostQuery);
  const files = useInfiniteQuery({
    queryKey: fileKey,
    queryFn: ({ pageParam }) => searchFiles(hostQuery, serverId, pageParam),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: (previous, previousQuery) =>
      continuesSearch(previousQuery?.queryKey, fileKey) ? previous : undefined,
    enabled: active && filesSupported && sources.files,
    retry: false,
  });
  // The phone already has the agents and channels it shows, so it asks the host only for their routines.
  const routineOwners = useMemo(
    () => [
      ...activeAgents.map((agent) => ({ kind: "agent" as const, agentId: agent.id })),
      ...channels.map((channel) => ({ kind: "channel" as const, channelId: channel.id })),
    ],
    [activeAgents, channels],
  );
  const routineOwnerKey = routineOwners
    .map((owner) => (owner.kind === "agent" ? `a:${owner.agentId}` : `c:${owner.channelId}`))
    .join(",");
  const routines = useQuery({
    // The routine calendar key, so the events that change routines refresh this list too.
    queryKey: queryKeys.serverRoutineSearch(queryScope, serverId, routineOwnerKey),
    queryFn: async () => {
      // A range that starts after now reads no run history, and an empty one places no runs.
      const at = new Date(Date.now() + 60_000).toISOString();
      return (await loadRoutineCalendar({ from: at, to: at }, serverId, routineOwners)).routines;
    },
    // The list does not depend on the query, so it loads at once.
    enabled: active && wanted.routines,
    retry: false,
    staleTime: 60_000,
  });

  const membershipId = activeServer.membershipId;
  const accountUserId = session?.user.id ?? null;
  const messageItems = useMemo(
    () => messages.data?.pages.flatMap((page) => page.results) ?? [],
    [messages.data?.pages],
  );
  const fileItems = useMemo(() => files.data?.pages.flatMap((page) => page.results) ?? [], [files.data?.pages]);
  const messagePageCount = messages.data?.pages.length ?? 0;
  const filePageCount = files.data?.pages.length ?? 0;
  const view = useMemo(
    () =>
      mobileSearchView({
        // Local matches follow each character. The host searches wait for the typing to stop, and the
        // results shown stay until the next ones come.
        query,
        filter,
        reader: { memberId: membershipId || null, accountUserId },
        agents: activeAgents,
        searchAgents,
        channels,
        settings,
        routines: !wanted.routines
          ? { status: "idle", items: [] }
          : {
              status: routines.data ? "ready" : routines.isError ? "error" : "loading",
              items: routines.data ?? [],
            },
        messages: !wanted.messages
          ? { status: "idle" }
          : {
              status: typing || messages.isFetching ? "loading" : messages.isError ? "error" : "ready",
              items: sources.messages ? messageItems : [],
              hasMore: !typing && messages.hasNextPage,
              pages: messagePageCount,
            },
        files:
          !filesSupported || !wanted.files
            ? { status: "idle" }
            : {
                status: typing || files.isFetching ? "loading" : files.isError ? "error" : "ready",
                items: sources.files ? fileItems : [],
                hasMore: !typing && files.hasNextPage,
                pages: filePageCount,
              },
      }),
    [
      query,
      filter,
      membershipId,
      accountUserId,
      activeAgents,
      searchAgents,
      channels,
      settings,
      wanted.routines,
      wanted.messages,
      wanted.files,
      typing,
      sources.messages,
      sources.files,
      filesSupported,
      routines.data,
      routines.isError,
      messages.isError,
      messages.isFetching,
      messages.hasNextPage,
      messageItems,
      messagePageCount,
      files.isError,
      files.isFetching,
      files.hasNextPage,
      fileItems,
      filePageCount,
    ],
  );
  const { fetchNextPage: fetchMoreMessages, refetch: refetchMessages } = messages;
  const { fetchNextPage: fetchMoreFiles, refetch: refetchFiles } = files;
  useEffect(() => {
    if (active && view.readOn.messages) void fetchMoreMessages();
  }, [active, view.readOn.messages, fetchMoreMessages]);
  useEffect(() => {
    if (active && view.readOn.files) void fetchMoreFiles();
  }, [active, view.readOn.files, fetchMoreFiles]);
  const retry = () => {
    if (messages.isError) void (messages.isFetchNextPageError ? fetchMoreMessages() : refetchMessages());
    if (files.isError) void (files.isFetchNextPageError ? fetchMoreFiles() : refetchFiles());
    if (routines.isError) void routines.refetch();
  };
  const loadMore = () => void (filter === "files" ? fetchMoreFiles() : fetchMoreMessages());
  const resultCount = view.sections.reduce((count, section) => count + section.results.length, 0);
  const item = swapItemMotion(motion);
  // All with no query lists what the phone has, so an empty server shows no "No matching results".
  const quietEmpty = filter === "all" && (hasOtherResults || !normalizeMobileSearchQuery(query));
  // Under the results: a host search that still loads, a failed one, or its next page.
  const footer =
    view.state !== "results"
      ? "none"
      : view.loading
        ? "loading"
        : view.failed
          ? "failed"
          : view.canLoadMore
            ? "more"
            : "none";

  const searchSummary = useRef({ used: false, count: 0 });
  if (query.trim()) searchSummary.current = { used: true, count: resultCount };
  useEffect(() => {
    const scope = mobileAnalytics.scope();
    return () => {
      if (searchSummary.current.used)
        scope.track("search_action", {
          scope: "global",
          result: "succeeded",
          result_count: searchSummary.current.count,
        });
    };
  }, []);

  return (
    <>
      <BlurSwap
        swapKey={`${filter}:${view.state}`}
        mode={motion}
        enterDelay={view.state === "loading" ? SEARCHING_DELAY : 0}
      >
        {view.state === "results" ? (
          <>
            {view.sections.map((section) => {
              return (
                <Animated.View key={section.key} entering={item.entering} exiting={item.exiting} layout={item.layout}>
                  {/* The rows of a section that comes in come in with it. */}
                  <BlurEnter mode={motion}>
                    <LayoutAnimationConfig skipEntering>
                      {section.results.map((result) => (
                        <Animated.View
                          key={result.id}
                          entering={item.entering}
                          exiting={item.exiting}
                          layout={item.layout}
                        >
                          <MobileSearchResultRow
                            result={result}
                            query={query}
                            serverId={serverId}
                            agents={agentsById}
                            serverNames={serverNames}
                            onLeave={onLeave}
                            kindLabel={t(KIND_LABEL[section.key])}
                          />
                        </Animated.View>
                      ))}
                    </LayoutAnimationConfig>
                  </BlurEnter>
                </Animated.View>
              );
            })}
            {/* The footer moves with the sections above it. */}
            <Animated.View layout={item.layout}>
              <BlurSwap swapKey={footer} mode={motion} enterDelay={footer === "loading" ? SEARCHING_DELAY : 0}>
                {footer === "loading" ? (
                  <SearchNotice title={t("mobile.search.loading")} />
                ) : footer === "failed" ? (
                  <SearchNotice title={t("mobile.search.failedTitle")} onRetry={retry} />
                ) : footer === "more" ? (
                  <View className="items-center px-8 py-6">
                    <Button size="sm" variant="secondary" onPress={loadMore}>
                      <Button.Label>
                        {filter === "files" ? t("mobile.search.showMoreFiles") : t("mobile.search.showMore")}
                      </Button.Label>
                    </Button>
                  </View>
                ) : null}
              </BlurSwap>
            </Animated.View>
          </>
        ) : view.state === "loading" ? (
          <SearchNotice title={t("mobile.search.loading")} />
        ) : view.state === "error" ? (
          <SearchNotice title={t("mobile.search.failedTitle")} body={t("mobile.search.errorBody")} onRetry={retry} />
        ) : view.state === "hint" ? (
          <SearchNotice title={t("mobile.search.hintTitle")} body={t("mobile.search.hintBody")} />
        ) : quietEmpty ? null : (
          <SearchNotice title={t("mobile.search.emptyTitle")} body={t("mobile.search.emptyBody")} />
        )}
      </BlurSwap>
      {filter === "all" ? after : null}
    </>
  );
}

/** The heading of a group of results, as the home list names its sections. */
export function SearchCaption({ label }: { label: string }) {
  return (
    // 24 pt above each heading, so the sections read as groups and do not run into each other.
    <View className="flex-row items-center justify-between gap-3 pt-6 pr-3 pb-1.5 pl-5">
      <Typography.Paragraph accessibilityRole="header" className="font-medium text-muted" style={typeScale.caption}>
        {label}
      </Typography.Paragraph>
    </View>
  );
}

function SearchNotice({ title, body, onRetry }: { title: string; body?: string; onRetry?: () => void }) {
  const { t } = useText();
  return (
    <View className="items-center gap-3 px-8 py-12">
      <View className="items-center gap-1">
        <Typography.Paragraph className="font-semibold" align="center">
          {title}
        </Typography.Paragraph>
        {body ? (
          <Typography.Paragraph align="center" className="text-text-secondary" style={typeScale.preview}>
            {body}
          </Typography.Paragraph>
        ) : null}
      </View>
      {onRetry ? (
        <Button size="sm" variant="secondary" onPress={onRetry}>
          <Button.Label>{t("mobile.search.retry")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
