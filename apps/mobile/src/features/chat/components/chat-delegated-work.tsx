import type { AgentTask } from "@pokebots/contracts/ipc";
import type { DelegatedPhase } from "@pokebots/team-client/chat-lineage";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import GitFork from "lucide-react-native/icons/git-fork";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { useServerTasks } from "@/features/servers/model/use-server-tasks";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useAgentWaits } from "@/features/workspace/components/use-agent-activity";
import { useThreadWaits } from "@/features/workspace/components/use-live-workspace";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useQueuedChat } from "../context/queued-messages-context";
import {
  chatDelegation,
  type DelegatedEntry,
  delegatedEntries,
  isActiveItem,
  taskReplies,
} from "../model/delegated-work";
import { subagentDuration, subagentShownStep } from "../model/subagents";
import { REPLY_STATE_KEYS } from "./awaiting-replies-section";
import { useActivityColors } from "./chat-activity-line";
import { Spinner, useSubagentClock } from "./chat-subagents";
import { useDelegatingConversation } from "./use-conversation-message";

interface DelegatingChat {
  agentId: string;
  serverId: string;
  taskId?: string;
}

/** `all` gives each piece of internal work of the chat, also the work that ended long ago. */
export function useChatDelegatedWork({ agentId, serverId, taskId }: DelegatingChat, all = false) {
  const conversation = useDelegatingConversation(agentId, serverId, taskId);
  const messages = conversation?.messages ?? [];
  const { agents, online, tasks } = useServerTasks(serverId, { enabled: !!agentId && !!conversation });
  const task = taskId ? tasks.find((candidate) => candidate.id === taskId && candidate.agentId === agentId) : undefined;
  const waits = useAgentWaits(taskId ? serverId : "", !!taskId && online);
  const chat = `${serverId}:${agentId}`;
  const { queue } = useQueuedChat(taskId ? undefined : chat);
  const threadWaits = useThreadWaits(serverId);
  const waitOf = (item: AgentTask) =>
    threadWaits.find((entry) => entry.agentId === item.agentId && entry.threadId === item.threadId);
  const work = chatDelegation(
    messages,
    tasks,
    { agentId, taskId: taskId ?? null, threadId: conversation?.threadId ?? null },
    (item) => waitOf(item) !== undefined,
    all,
  );
  const replies = taskId ? taskReplies(messages, task, waits) : (queue?.waiting ?? []);
  return { ...work, agents, replies, queue, chat, online, waitOf };
}

/** The counts of the work, in the order of the shared rule. */
const COUNT_LABEL = [
  ["waiting", "common.delegated.waiting"],
  ["running", "common.delegated.running"],
  ["queued", "common.delegated.queued"],
  ["failed", "common.delegated.failed"],
  ["stopped", "common.delegated.stopped"],
  ["completed", "common.delegated.completed"],
] as const satisfies readonly (readonly [DelegatedPhase, string])[];

function AvatarStack({ agents }: { agents: readonly MobileAgent[] }) {
  const shown = agents.slice(0, 3);
  return (
    <View className="flex-row" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {shown.map((agent, index) => (
        <View key={agent.id} style={index ? { marginStart: -6 } : undefined}>
          <BloubAvatarThumbnail
            agentId={agent.id}
            serverId={agent.serverId}
            hue={agent.avatarHue}
            color={agent.avatarColor}
            seed={agent.avatarSeed}
            size={18}
          />
        </View>
      ))}
    </View>
  );
}

/**
 * The way to all internal work of a chat, in its chat list. The line above the message box goes when the work
 * ends, and this row stays, so the person can still read the work or make it a chat.
 */
export function DelegatedWorkRow({ onOpen, ...chat }: DelegatingChat & { onOpen: () => void }) {
  const { items } = useChatDelegatedWork(chat, true);
  const { t } = useText();
  if (items.length === 0) return null;
  const counts = COUNT_LABEL.flatMap(([phase, key]) => {
    const count = items.filter((item) => item.phase === phase).length;
    return count > 0 ? [t(key, { count })] : [];
  });
  return (
    <SettingsSection>
      <SettingsRow leading={<RowIcon icon={GitFork} />} supportingText={counts.join(" · ")} onPress={onOpen}>
        <Typography.Paragraph>{t("mobile.app.route.subagents")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

export function ChatDelegatedWork({ agentId, serverId, taskId }: DelegatingChat) {
  const work = useChatDelegatedWork({ agentId, serverId, taskId });
  const text = useText();
  const { t } = text;
  const colors = useActivityColors();
  const insets = useSafeAreaInsets();
  const entries = delegatedEntries(work, work.replies);
  const linked = work.items.filter((item) => item.linked && (isActiveItem(item) || item.phase === "failed"));
  const active = entries.some(({ phase }) => phase === "waiting" || phase === "running" || phase === "queued");
  const now = useSubagentClock(work.online && active);
  const [first] = entries;
  if (!first && linked.length === 0) return null;
  const nameOf = (id: string) =>
    work.agents.find((agent) => agent.id === id)?.name ?? t("mobile.chat.queue.replyAgentFallback");
  const nameEntry = (entry: DelegatedEntry) =>
    entry.kind === "subagent"
      ? entry.subagent.title
      : entry.kind === "task" && entry.agentId === agentId
        ? entry.task.title
        : nameOf(entry.agentId);
  const stepOf = (entry: DelegatedEntry) => {
    if (entry.kind === "subagent") return subagentShownStep(entry.subagent)?.text ?? null;
    const wait = entry.kind === "task" ? work.waitOf(entry.task) : entry.reply.wait;
    if (wait) return t(AGENT_WAIT_STATE[wait.reason]);
    if (entry.kind === "reply") return t(REPLY_STATE_KEYS[entry.reply.state]);
    if (entry.phase === "failed") return t(REPLY_STATE_KEYS.failed);
    return entry.phase === "queued" ? t(REPLY_STATE_KEYS.asked) : (entry.task.progress ?? t(REPLY_STATE_KEYS.working));
  };
  const step = first ? stepOf(first) : null;
  const label = !first
    ? t("common.delegated.linked", { count: linked.length })
    : entries.length === 1
      ? nameEntry(first)
      : COUNT_LABEL.flatMap(([phase, key]) => {
          const count = entries.filter((entry) => entry.phase === phase).length;
          return count > 0 ? [t(key, { count })] : [];
        }).join(" · ");
  const action = !first || entries.length === 1 ? step : [nameEntry(first), step].filter(Boolean).join(": ");
  const start = !first
    ? Number.NaN
    : Date.parse(
        (first.kind === "subagent"
          ? first.subagent.startedAt
          : first.kind === "task"
            ? first.task.createdAt
            : first.reply.requestedAt) ?? "",
      );
  const time = !active
    ? null
    : !work.online
      ? t("common.delegated.stale")
      : entries.length > 1 && work.updatedAt > 0
        ? t("common.delegated.updated", { time: subagentDuration(now - work.updatedAt, text) })
        : Number.isFinite(start)
          ? subagentDuration(now - start, text)
          : null;
  const moving = work.online && entries.some(({ phase }) => phase === "running");
  const recipients = new Set([
    ...entries.map((entry) => (entry.kind === "subagent" ? agentId : entry.agentId)),
    ...(first ? [] : linked.map(({ task }) => task.agentId)),
  ]);
  const avatars = work.agents.filter((agent) => recipients.has(agent.id));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, action, time].filter(Boolean).join(", ")}
      className="min-h-11 flex-row items-center gap-1.5 self-start"
      style={({ pressed }) => ({
        marginLeft: insets.left + 16,
        marginRight: insets.right + 16,
        opacity: pressed ? 0.6 : 1,
      })}
      onPress={() => {
        void haptics.selection();
        router.push({
          pathname: "/queued-messages",
          params: { chat: work.chat, agentId, serverId, ...(taskId ? { taskId } : {}) },
        });
      }}
    >
      {avatars.length > 0 ? <AvatarStack agents={avatars} /> : <GitFork size={14} color={colors.muted} />}
      {moving ? <Spinner size={12} color={colors.muted} /> : null}
      <Typography.Paragraph
        type="body-xs"
        numberOfLines={1}
        className="shrink font-medium"
        style={{ color: colors.name }}
      >
        {label}
      </Typography.Paragraph>
      {action && action !== label ? (
        <Typography.Paragraph type="body-xs" numberOfLines={1} className="shrink" style={{ color: colors.muted }}>
          {action}
        </Typography.Paragraph>
      ) : null}
      {time ? (
        <Typography.Paragraph type="body-xs" style={{ color: colors.dim, fontVariant: ["tabular-nums"] }}>
          {time}
        </Typography.Paragraph>
      ) : null}
      <ChevronRight size={12} color={colors.dim} style={MIRROR_IN_RTL} />
    </Pressable>
  );
}
