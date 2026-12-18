import type { AgentTask, AgentTaskReadState, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import Clock from "lucide-react-native/icons/clock";
import Hourglass from "lucide-react-native/icons/hourglass";
import { memo, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import Animated, { Easing, ReduceMotion, withTiming } from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { AGENT_WAIT_ACTION, AGENT_WAIT_STATE, WAIT_ICON } from "@/features/agents/components/agent-wait-badge";
import {
  type LiveThread,
  type LiveThreadState,
  liveThreadList,
  liveThreadState,
} from "@/features/agents/model/live-threads";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { usePreviewColors } from "@/features/design-preview/components/preview-parts";
import { previewType } from "@/features/design-preview/model/preview-tokens";
import { useThreadWaits } from "@/features/workspace/components/use-live-workspace";
import {
  type MobileAgent,
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useThreadStatus } from "@/features/workspace/model/thread-settlement";
import { inDone } from "@/features/workspace/model/thread-status";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { lineDirectionStyle } from "@/shared/lib/text-direction";

const NO_TASKS: AgentTask[] = [];
const NO_READS: AgentTaskReadState[] = [];

/** The words of each state that is not a wait, for the row's end and for VoiceOver. */
const STATE_TEXT = {
  working: "mobile.agent.list.threads.state.working",
  queued: "mobile.agent.list.threads.state.queued",
  awaiting: "mobile.agent.list.threads.state.awaiting",
  reopened: "mobile.agent.list.done.title",
  unread: "mobile.agent.list.threads.state.unread",
} as const satisfies Record<Exclude<LiveThreadState["kind"], "waiting">, MobileTextKey>;

/**
 * The expand and the collapse of the session list, as the activity rows animate: the fade carries
 * the state change, so it survives reduced motion; the small rise is decoration and stops with the
 * system setting.
 */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const THREADS_FADE_IN = { duration: 240, easing: EASE_OUT, reduceMotion: ReduceMotion.Never };
const THREADS_MOVE_IN = { duration: 240, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
const THREADS_FADE_OUT = { duration: 160, easing: EASE_OUT, reduceMotion: ReduceMotion.Never };
const THREADS_MOVE_OUT = { duration: 160, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

function threadsEntering() {
  "worklet";
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 4 }] },
    animations: {
      opacity: withTiming(1, THREADS_FADE_IN),
      transform: [{ translateY: withTiming(0, THREADS_MOVE_IN) }],
    },
  };
}

function threadsExiting() {
  "worklet";
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: {
      opacity: withTiming(0, THREADS_FADE_OUT),
      transform: [{ translateY: withTiming(-4, THREADS_MOVE_OUT) }],
    },
  };
}

/**
 * The live side threads of one agent under its row in the home list, as the desktop chat list shows
 * them after its sessions-collapse change: collapsed behind a compact count pill until the reader
 * taps it, then threads that wait for the user, work, wait for a turn or for other agents, or have
 * unread replies. Three show, the ones that wait for the user first, then a "Show N more" pill. A
 * tap opens a thread. Nothing shows while the agent has no live thread. The pill's color says what
 * the sessions do: a wait for the user, then work, else a quiet gray.
 *
 * The phone loads an agent's thread list only when a sign says that a thread is live: a wait on a
 * thread, an unread thread, or a running thread that the task events already put in the cache.
 */
export const AgentLiveThreads = memo(function AgentLiveThreads({
  agent,
  indent,
  trailingInset,
  background,
}: {
  agent: MobileAgent;
  /** The start of the agent's name in the row, so a thread lines up under it. */
  indent: number;
  trailingInset: number;
  /** The row's own background, so the threads read as part of the row. */
  background: string;
}) {
  const { t, format } = useText();
  const colors = usePreviewColors();
  const [warning] = useCSSVariable(["--openbot-warning"]);
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const { serverId, id: agentId } = agent;
  const tasksEnabled = useMobileWorkspaceSelector(
    (current) =>
      current.servers.some((server) => server.id === serverId && server.state === "online") &&
      current.canUseTasks(serverId),
  );
  const serverWaits = useThreadWaits(serverId);
  const waits = useMemo(() => {
    const byThread = new Map<string, MobileAgentWaitReason>();
    for (const wait of serverWaits) if (wait.agentId === agentId && wait.task) byThread.set(wait.threadId, wait.reason);
    return byThread;
  }, [serverWaits, agentId]);
  // The home list already reads the marks of each agent's threads. This reads them from the cache.
  const reads =
    useQuery({
      queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId),
      enabled: false,
      retry: false,
      queryFn: () => workspace().loadAgentThreadReads(agentId, serverId),
    }).data ?? NO_READS;
  const status = useThreadStatus();
  const unreadThreads = reads.some((read) => inDone(status(serverId, agentId, read.taskId), read.unreadCount > 0));
  const tasks =
    useQuery({
      queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
      // A wait or an unread mark names a thread that the cache may not have yet: load the list.
      enabled: tasksEnabled && (waits.size > 0 || unreadThreads),
      retry: false,
      staleTime: 30_000,
      queryFn: () => workspace().loadAgentTasks(agentId, serverId),
      select: (snapshot: AgentTasksSnapshot) => snapshot.tasks,
    }).data ?? NO_TASKS;
  const live = useMemo(() => {
    if (!tasksEnabled) return [];
    const unread = new Map(reads.map((read) => [read.taskId, read.unreadCount]));
    return tasks.flatMap((task): LiveThread[] => {
      const state = liveThreadState(
        task,
        waits.get(task.threadId),
        unread.get(task.id) ?? 0,
        status(serverId, agentId, task.id),
      );
      return state ? [{ task, state }] : [];
    });
  }, [tasksEnabled, tasks, waits, reads, status, serverId, agentId]);
  const [showAll, setShowAll] = useState(false);
  // Live sessions stay collapsed until the reader opens them, as the desktop list does.
  const [expanded, setExpanded] = useState(false);
  const list = liveThreadList(live, showAll);
  if (live.length === 0) return null;

  // The pill leads with what the sessions do: a wait for the user, then work, else a quiet gray.
  const waiting = live.some((thread) => thread.state.kind === "waiting");
  const working = live.some((thread) => thread.state.kind === "working");
  const accent = waiting ? String(warning) : working ? colors.accent : colors.preview;

  const stateText = (state: LiveThreadState) =>
    state.kind === "waiting" ? t(AGENT_WAIT_STATE[state.reason]) : t(STATE_TEXT[state.kind]);

  const threadsLabel = t("mobile.agent.list.threads.label", { name: agent.name });

  return (
    <View
      style={{
        paddingLeft: indent,
        paddingRight: trailingInset,
        paddingTop: 4,
        paddingBottom: 6,
        backgroundColor: background,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={threadsLabel}
        accessibilityState={{ expanded }}
        hitSlop={{ top: 2, bottom: 2 }}
        onPress={() => {
          void haptics.selection();
          setExpanded((current) => !current);
        }}
        className="flex-row items-center gap-1.5 self-start rounded-full bg-control"
        style={({ pressed }) => ({ minHeight: 26, paddingHorizontal: 10, opacity: pressed ? 0.6 : expanded ? 1 : 0.9 })}
      >
        <ChevronDown
          color={accent}
          size={13}
          strokeWidth={2.2}
          style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
        />
        <Typography
          style={[
            previewType.rowTime,
            { color: accent, fontWeight: "600", fontSize: 12, fontVariant: ["tabular-nums"] },
          ]}
        >
          {format.number(live.length)}
        </Typography>
      </Pressable>
      {expanded ? (
        <Animated.View
          entering={threadsEntering}
          exiting={threadsExiting}
          accessibilityRole="list"
          accessibilityLabel={threadsLabel}
        >
          {list.shown.map(({ task, state }) => {
            const title = task.title.trim() || t("mobile.agent.list.threads.untitled");
            return (
              <Pressable
                key={task.id}
                accessibilityRole="button"
                accessibilityLabel={t("mobile.agent.list.withState", {
                  label: t("mobile.agent.list.threads.open", { title }),
                  state: stateText(state),
                })}
                hitSlop={{ top: 2, bottom: 2 }}
                onPress={() => {
                  void haptics.selection();
                  router.push({ pathname: "/task/[taskId]", params: { serverId, agentId, taskId: task.id } });
                }}
                style={({ pressed }) => ({
                  minHeight: 34,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  opacity: pressed ? 0.55 : 1,
                })}
              >
                <View style={{ width: 16, alignItems: "center" }}>
                  <LiveThreadIcon
                    state={state}
                    accent={colors.accent}
                    warning={String(warning)}
                    muted={colors.preview}
                  />
                </View>
                <Typography
                  numberOfLines={1}
                  style={[
                    previewType.rowTime,
                    { flex: 1, fontSize: 15, color: colors.title },
                    lineDirectionStyle(title),
                  ]}
                >
                  {title}
                </Typography>
                <Typography
                  numberOfLines={1}
                  style={[
                    previewType.rowTime,
                    { color: state.kind === "waiting" ? String(warning) : colors.preview, fontWeight: "500" },
                  ]}
                >
                  {state.kind === "waiting" ? t(AGENT_WAIT_ACTION[state.reason]) : t(STATE_TEXT[state.kind])}
                </Typography>
              </Pressable>
            );
          })}
          {list.expandable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showAll }}
              hitSlop={{ top: 2, bottom: 2 }}
              onPress={() => {
                void haptics.selection();
                setShowAll((current) => !current);
              }}
              style={({ pressed }) => ({
                minHeight: 30,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                opacity: pressed ? 0.55 : 1,
              })}
            >
              <View style={{ width: 16, alignItems: "center" }}>
                <ChevronDown
                  color={colors.preview}
                  size={14}
                  strokeWidth={2.2}
                  style={{ transform: [{ rotate: showAll ? "180deg" : "0deg" }] }}
                />
              </View>
              <Typography style={[previewType.rowTime, { color: colors.preview }]}>
                {showAll
                  ? t("mobile.agent.list.threads.less")
                  : t("mobile.agent.list.threads.more", { count: list.hidden })}
              </Typography>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
});

function LiveThreadIcon({
  state,
  accent,
  warning,
  muted,
}: {
  state: LiveThreadState;
  accent: string;
  warning: string;
  muted: string;
}) {
  switch (state.kind) {
    case "waiting": {
      const Icon = WAIT_ICON[state.reason];
      return <Icon color={warning} size={15} strokeWidth={2.4} />;
    }
    case "working":
      return <ActivityIndicator size="small" color={accent} style={{ transform: [{ scale: 0.75 }] }} />;
    case "queued":
      return <Clock color={muted} size={14} strokeWidth={2.2} />;
    case "awaiting":
      return <Hourglass color={muted} size={14} strokeWidth={2.2} />;
    case "reopened":
      return null;
    case "unread":
      return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accent }} />;
  }
}
