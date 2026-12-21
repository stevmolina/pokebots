import { router, Stack, useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useText } from "@/shared/lib/text";
import { AwaitingRepliesSection, REPLY_STATE_KEYS } from "../components/awaiting-replies-section";
import { useChatDelegatedWork } from "../components/chat-delegated-work";
import { SubagentRow, useSubagentClock, useSubagentColors } from "../components/chat-subagents";

export function DelegatedWorkDetails({
  agentId,
  serverId,
  taskId,
}: {
  agentId: string;
  serverId: string;
  taskId?: string;
}) {
  const { t } = useText();
  const colors = useSubagentColors();
  const sheetStack = useNavigation().getParent();
  const work = useChatDelegatedWork({ agentId, serverId, taskId });
  const { queue, replies, chat } = work;
  const now = useSubagentClock(work.subagents.some(({ subagent }) => subagent.status === "running"));
  const tasks = [...work.activeTasks, ...work.finishedTasks];
  const openReply =
    queue?.activeTurnId && queue.steers
      ? (deliveryId: string) => router.push({ pathname: "/queued-messages/actions", params: { chat, deliveryId } })
      : undefined;
  return (
    <SettingsContent>
      <Stack.Screen options={{ title: t("mobile.app.route.subagents") }} />
      <AwaitingRepliesSection
        rows={replies}
        agents={work.agents}
        self={work.agents.find((agent) => agent.id === agentId)}
        onHide={
          queue
            ? () => {
                queue.hideWaiting();
                if (!tasks.length && !work.subagents.length) router.back();
              }
            : undefined
        }
        onOpenReply={openReply}
        onOpenAgent={(recipientId) =>
          sheetStack?.dispatch(StackActions.replace("chat/[agentId]", { agentId: recipientId, serverId }))
        }
      />
      {tasks.length > 0 ? (
        <SettingsSection>
          {tasks.map((task) => {
            const worker = task.worker;
            const wait = work.taskWaits.get(task.id);
            const state = wait
              ? t(AGENT_WAIT_STATE[wait.reason])
              : task.state === "running"
                ? t(REPLY_STATE_KEYS.working)
                : task.state === "queued"
                  ? t(REPLY_STATE_KEYS.asked)
                  : task.outcome === "failed"
                    ? t("mobile.chat.subagents.state.failed")
                    : task.outcome === "completed"
                      ? t("mobile.chat.subagents.state.completed")
                      : t("mobile.chat.subagents.state.stopped");
            const step = worker?.total
              ? t("mobile.chat.subagents.progress", { finished: worker.step, total: worker.total })
              : null;
            const sameStatus =
              !wait &&
              task.state === "running" &&
              replies.some((reply) => reply.agentId === task.agentId && reply.state === "working" && !reply.wait);
            const value = [sameStatus ? null : state, step].filter(Boolean).join(" · ");
            return (
              <SettingsRow
                key={task.id}
                value={value || undefined}
                supportingText={task.error ?? task.progress ?? undefined}
                onPress={() =>
                  sheetStack?.dispatch(
                    StackActions.replace("task/[taskId]", { taskId: task.id, agentId: task.agentId, serverId }),
                  )
                }
              >
                <Typography numberOfLines={2}>{task.title}</Typography>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      ) : null}
      {work.subagents.length > 0 ? (
        <SettingsSection>
          {work.subagents.map(({ messageId, subagent }, index) => (
            <SubagentRow
              key={subagent.id}
              subagent={subagent}
              now={now}
              colors={colors}
              first={index === 0}
              lines={2}
              onOpen={() =>
                router.push({
                  pathname: "/queued-messages/subagent",
                  params: { agentId, serverId, ...(taskId ? { taskId } : {}), messageId, subagentId: subagent.id },
                })
              }
            />
          ))}
        </SettingsSection>
      ) : null}
    </SettingsContent>
  );
}
