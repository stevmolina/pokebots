import { router } from "expo-router";
import { Typography } from "heroui-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import GitFork from "lucide-react-native/icons/git-fork";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { useServerTasks } from "@/features/servers/model/use-server-tasks";
import { useAgentWaits } from "@/features/workspace/components/use-agent-activity";
import { useThreadWaits } from "@/features/workspace/components/use-live-workspace";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useQueuedChat } from "../context/queued-messages-context";
import { delegatedRecipients, delegatedWork, taskReplies } from "../model/delegated-work";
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

export function useChatDelegatedWork({ agentId, serverId, taskId }: DelegatingChat) {
  const conversation = useDelegatingConversation(agentId, serverId, taskId);
  const messages = conversation?.messages ?? [];
  const { agents, online, tasks } = useServerTasks(serverId, { enabled: !!agentId && !!conversation });
  const task = taskId ? tasks.find((candidate) => candidate.id === taskId && candidate.agentId === agentId) : undefined;
  const waits = useAgentWaits(taskId ? serverId : "", !!taskId && online);
  const chat = `${serverId}:${agentId}`;
  const { queue } = useQueuedChat(taskId ? undefined : chat);
  const work = delegatedWork(messages, tasks, {
    agentId,
    taskId: taskId ?? null,
    threadId: conversation?.threadId ?? null,
  });
  const replies = taskId ? taskReplies(messages, task, waits) : (queue?.waiting ?? []);
  const threadWaits = useThreadWaits(serverId);
  const taskWaits = new Map(
    work.activeTasks.flatMap((item) => {
      const wait = threadWaits.find((entry) => entry.agentId === item.agentId && entry.threadId === item.threadId);
      return wait ? [[item.id, wait] as const] : [];
    }),
  );
  return { ...work, agents, replies, queue, chat, online, taskWaits };
}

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

export function ChatDelegatedWork({ agentId, serverId, taskId }: DelegatingChat) {
  const work = useChatDelegatedWork({ agentId, serverId, taskId });
  const text = useText();
  const { t } = text;
  const colors = useActivityColors();
  const insets = useSafeAreaInsets();
  const activeSubagents = work.subagents.filter(({ subagent }) => subagent.status === "running");
  const recipients = delegatedRecipients(work, work.replies);
  const count = activeSubagents.length + recipients.length;
  const only = count === 1 ? recipients[0] : undefined;
  const onlySubagent = count === 1 ? activeSubagents[0]?.subagent : undefined;
  const reply = only?.[1].reply;
  const task = only?.[1].task;
  const taskWait = task ? work.taskWaits.get(task.id) : undefined;
  const wait = reply?.wait ?? taskWait;
  const start = Date.parse(
    onlySubagent?.startedAt ?? (task?.state === "running" ? task.createdAt : reply?.requestedAt) ?? "",
  );
  const taskState =
    task?.outcome === "failed" && task.state !== "running" ? "failed" : task?.state === "queued" ? "asked" : "working";
  const moving =
    work.online &&
    (activeSubagents.length > 0 ||
      recipients.some(
        ([, item]) =>
          (item.task?.state === "running" && !work.taskWaits.has(item.task.id)) ||
          (item.reply?.state === "working" && !item.reply.wait),
      ));
  const now = useSubagentClock(work.online && Number.isFinite(start));
  if (!count) return null;
  const owner = work.agents.find((agent) => agent.id === agentId);
  const recipient = only ? work.agents.find((agent) => agent.id === only[0]) : undefined;
  const avatars = work.agents.filter(
    (agent) => recipients.some(([id]) => agent.id === id) || (activeSubagents.length > 0 && agent.id === agentId),
  );
  const label =
    count > 1
      ? t("mobile.chat.exchange.agentCount", { count })
      : onlySubagent
        ? (owner?.name ?? onlySubagent.title)
        : (recipient?.name ?? t("mobile.chat.queue.replyAgentFallback"));
  const action =
    count > 1
      ? null
      : wait
        ? t(AGENT_WAIT_STATE[wait.reason])
        : onlySubagent
          ? (subagentShownStep(onlySubagent)?.text ?? onlySubagent.title)
          : (task?.progress ?? t(REPLY_STATE_KEYS[reply?.state ?? taskState]));
  const elapsed = Number.isFinite(start) ? subagentDuration(now - start, text) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, action, elapsed].filter(Boolean).join(", ")}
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
      {elapsed ? (
        <Typography.Paragraph type="body-xs" style={{ color: colors.dim, fontVariant: ["tabular-nums"] }}>
          {elapsed}
        </Typography.Paragraph>
      ) : null}
      <ChevronRight size={12} color={colors.dim} style={MIRROR_IN_RTL} />
    </Pressable>
  );
}
