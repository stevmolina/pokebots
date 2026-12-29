import { fileGroups } from "@pokebots/team-client/pull-request-model";
import type { PullReview } from "@pokebots/team-client/pull-request-types";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, type ViewInstance } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { UsageSegments } from "@/features/agents/components/usage-segments";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { LargeTitleBar, type LargeTitleScroll, useLargeTitleScroll } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { HostStatus } from "../components/host-status";
import { PullRequestCommentBar } from "../components/pull-request-comment-bar";
import { PullRequestHeader } from "../components/pull-request-header";
import { ActivityItem, ChangeItem, OverviewItem } from "../components/pull-request-rows";
import { PullRequestVerdict } from "../components/pull-request-verdict";
import { requestText } from "../model/pull-request-actions";
import {
  type ActivityRow,
  activityRows,
  type ChangeRow,
  type ChangeView,
  changeRows,
  FIRST_OPEN_GROUPS,
  lineQuestion,
  type OverviewRow,
  overviewRows,
  toggled,
} from "../model/pull-request-rows";
import {
  usePullRequest,
  usePullRequestState,
  usePullRequestStore,
  useWatchedPullRequests,
} from "../model/pull-request-stores";
import { useAskInChat } from "../model/use-ask-in-chat";

type Page = "overview" | "changes" | "activity";
type Row = OverviewRow | ChangeRow | ActivityRow;

/**
 * One pull request: the bot, one sentence and the next thing to do, then three pages. The page is one
 * virtualized list, so a long diff mounts only the lines on the screen.
 */
export function PullRequestScreen() {
  const { t } = useText();
  const params = useLocalSearchParams<{ serverId: string; agentId: string; taskId?: string; pull: string }>();
  const { serverId, agentId, pull: key } = params;
  const store = usePullRequestStore(serverId);
  const watched = useMemo(() => [key], [key]);
  useWatchedPullRequests(store, watched);
  const pull = usePullRequest(store, key);
  const write = usePullRequestState(store, (state) => state.write);
  const status = usePullRequestState(store, (state) => state.status);
  const agent = useMobileWorkspaceSelector((workspace) =>
    workspace.agents.find((item) => item.id === agentId && item.serverId === serverId),
  );
  const ask = useAskInChat(params);
  const [page, setPage] = useState<Page>("overview");
  const [open, setOpen] = useState<ReadonlySet<"checks" | "description">>(new Set());
  const [view, setView] = useState<ChangeView>({
    groups: FIRST_OPEN_GROUPS,
    files: new Set(),
    seen: new Set(),
    line: null,
    query: "",
    unresolved: false,
    note: null,
  });
  // A list row can unmount during a write or while the person scrolls.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const draftKey = (row: ChangeRow) => JSON.stringify([serverId, key, pull?.sha, row.key]);
  const [reviewEvent, setReviewEvent] = useState<"APPROVE" | "REQUEST_CHANGES" | "COMMENT">("COMMENT");

  // The patches are large, so the phone asks for them only on the Changes page, and again for a new commit.
  const sha = pull?.sha;
  useEffect(() => {
    if (store && sha && page === "changes") void store.files(key);
  }, [store, key, sha, page]);

  const rows = useMemo((): Row[] => {
    if (!pull) return [];
    if (page === "overview") return overviewRows(pull, open);
    const review = page === "changes" && write && pull.threads !== undefined && pull.state === "open" && !pull.draft;
    return page === "changes" ? changeRows(pull, { ...view, review }) : activityRows(pull);
  }, [pull, page, open, view, write]);

  const askAbout = useRef<(row: Extract<ChangeRow, { kind: "ask" }>) => void>(() => undefined);
  askAbout.current = (row) => {
    if (pull) ask(lineQuestion(pull, row.file, row.line, t("pulls.ask")));
  };
  const handlers = useMemo(
    () => ({
      toggleGroup: (id: string) => setView((now) => ({ ...now, groups: toggled(now.groups, id) })),
      toggleFile: (path: string) => setView((now) => ({ ...now, files: toggled(now.files, path) })),
      toggleSeen: (path: string) => {
        void haptics.selection();
        setView((now) => {
          const files = new Set(now.files);
          // A file that is seen closes, so the next one comes up.
          if (!now.seen.has(path)) files.delete(path);
          return { ...now, files, seen: toggled(now.seen, path) };
        });
      },
      selectLine: (line: string) => setView((now) => ({ ...now, line: now.line === line ? null : line })),
      ask: (row: Extract<ChangeRow, { kind: "ask" }>) => askAbout.current(row),
      setQuery: (query: string) => setView((now) => ({ ...now, query })),
      toggleUnresolved: () => setView((now) => ({ ...now, unresolved: !now.unresolved })),
      openNote: (line: string) => setView((now) => ({ ...now, note: now.note === line ? null : line })),
      setDraft: (id: string, value: string, sent?: string) =>
        setDrafts((previous) => {
          if (sent !== undefined && previous.get(id) !== sent) return previous;
          const next = new Map(previous);
          if (value) next.set(id, value);
          else next.delete(id);
          return next;
        }),
      review: (action: PullReview) => store?.review(key, action) ?? Promise.resolve(false),
    }),
    [store, key],
  );
  const toggleOverview = useCallback((id: "checks" | "description") => setOpen((now) => toggled(now, id)), []);

  const scroll = useLargeTitleScroll();
  const insets = useSafeAreaInsets();
  const blurTarget = useRef<ViewInstance>(null);
  const { titleHeight } = scroll;
  const onTitleLayout = useCallback((height: number) => titleHeight.set(height), [titleHeight]);

  const renderItem = ({ item }: { item: Row }) => {
    if (!pull) return null;
    switch (item.kind) {
      case "people":
      case "text":
      case "media":
      case "disclosure":
      case "check":
        return (
          <OverviewItem
            row={item}
            pull={pull}
            onToggle={toggleOverview}
            onRerun={
              write && pull.threads !== undefined && pull.state === "open"
                ? (run) => void store?.review(key, { action: "rerun", run })
                : undefined
            }
          />
        );
      case "event":
        return (
          <ActivityItem
            row={item}
            base={pull.base}
            onOpen={(id) => {
              const thread = pull.threads?.find((item) => item.id === id);
              setPage("changes");
              if (!thread) return;
              const group = fileGroups(pull.files).find((item) => item.items.some((file) => file.path === thread.path));
              setView((now) => ({
                ...now,
                groups: group ? new Set([...now.groups, group.id]) : now.groups,
                files: new Set(now.files).add(thread.path),
              }));
            }}
          />
        );
      default:
        return (
          <ChangeItem
            row={item}
            pull={pull}
            seen={view.seen.size}
            query={view.query ?? ""}
            unresolved={view.unresolved ?? false}
            draftId={draftKey(item)}
            draft={drafts.get(draftKey(item)) ?? ""}
            reviewEvent={reviewEvent}
            onReviewEvent={setReviewEvent}
            canReview={write && pull.threads !== undefined}
            handlers={handlers}
          />
        );
    }
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      // The comment field has the bottom inset, which the keyboard covers.
      keyboardVerticalOffset={-insets.bottom}
      style={{ flex: 1 }}
      className="bg-sheet"
    >
      {pull && store ? (
        <PullRequestHeader
          pull={pull}
          write={write}
          params={{ serverId, pull: key }}
          onMerge={async (method) => void haptics.notification((await store.merge(key, method)) ? "success" : "error")}
          onAction={(id) => {
            if (id === "approve" || id === "changes" || id === "note") {
              setReviewEvent(id === "approve" ? "APPROVE" : id === "changes" ? "REQUEST_CHANGES" : "COMMENT");
              setPage("changes");
            } else if (id === "review") ask(requestText(pull, "review", t("pulls.review")));
            else if (id === "seeFailure") {
              setPage("overview");
              setOpen((now) => new Set([...now, "checks"]));
            } else if (id === "cancel") void store.setAutoMerge(key, false);
            else if (id === "rerun") {
              const run = pull.checks.find((check) => check.state === "failed" && check.run)?.run;
              if (run) void store.review(key, { action: "rerun", run });
            } else if (id.startsWith("rerun:")) {
              const run = Number(id.slice("rerun:".length));
              if (run > 0) void store.review(key, { action: "rerun", run });
            } else if (id === "draft" || id === "ready" || id === "close" || id === "reopen" || id === "update")
              void store.review(key, { action: id });
          }}
        />
      ) : null}
      <View className="flex-1 bg-sheet">
        <AndroidBlurTarget target={blurTarget} surface="sheet">
          <Animated.FlatList
            className="flex-1"
            style={{ marginLeft: insets.left, marginRight: insets.right }}
            contentContainerClassName={page === "activity" && write ? "pb-4" : "pb-safe-offset-5"}
            contentContainerStyle={scroll.ownsInset ? { paddingTop: scroll.headerHeight } : undefined}
            contentInsetAdjustmentBehavior={scroll.ownsInset ? "never" : "always"}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={scroll.onScroll}
            // With Fabric, a clipped row that mounts again can crash on Android.
            removeClippedSubviews={false}
            data={rows}
            keyExtractor={(row) => row.key}
            renderItem={renderItem}
            initialNumToRender={20}
            // A line of code is short, so the default window mounts hundreds of rows.
            windowSize={7}
            ListHeaderComponent={
              pull && store ? (
                <>
                  <PullRequestVerdict
                    store={store}
                    pull={pull}
                    agent={agent}
                    onAsk={ask}
                    onShowChecks={() => {
                      setPage("overview");
                      setOpen((now) => new Set([...now, "checks"]));
                    }}
                    onTitleLayout={onTitleLayout}
                  />
                  <View className="pb-2">
                    <UsageSegments
                      compact
                      accessibilityLabel={t("pulls.name")}
                      value={page}
                      onChange={setPage}
                      options={[
                        { value: "overview", label: t("pulls.overview") },
                        { value: "changes", label: t("pulls.changes") },
                        { value: "activity", label: t("pulls.activity") },
                      ]}
                    />
                  </View>
                </>
              ) : (
                <HostStatus
                  status={store ? (status ?? "access") : "unsupported"}
                  onRetry={() => void store?.refresh(key)}
                />
              )
            }
          />
        </AndroidBlurTarget>
        <LargeTitleBar scroll={scroll} title={pull?.title ?? ""} surface="sheet" blurTarget={blurTarget}>
          {isIOS ? <CodeBarSurface scroll={scroll} /> : null}
        </LargeTitleBar>
      </View>
      {pull && store && page === "activity" && write ? (
        <PullRequestCommentBar onSend={(body) => store.comment(key, body)} />
      ) : null}
    </KeyboardAvoidingView>
  );
}

/** The iOS bar has only a soft blur. Code under it would mix with the small title, so the surface comes in with it. */
function CodeBarSurface({ scroll }: { scroll: LargeTitleScroll }) {
  const { scrolled, titleHeight, headerHeight } = scroll;
  const style = useAnimatedStyle(() => {
    const height = titleHeight.get();
    return {
      opacity: height > 0 ? interpolate(scrolled.get(), [height - 32, height], [0, 1], Extrapolation.CLAMP) : 0,
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute inset-x-0 top-0 bg-sheet"
      style={[{ height: headerHeight }, style]}
    />
  );
}
