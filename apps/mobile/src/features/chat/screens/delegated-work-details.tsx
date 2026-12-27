import type { MobileTextKey } from "@pokebots/i18n/mobile";
import type { DelegatedPhase } from "@pokebots/team-client/chat-lineage";
import { router, Stack, useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useText } from "@/shared/lib/text";
import { AwaitingRepliesSection, REPLY_STATE_KEYS } from "../components/awaiting-replies-section";
import { useChatDelegatedWork } from "../components/chat-delegated-work";
import { SubagentRow, useSubagentClock, useSubagentColors } from "../components/chat-subagents";

const PHASE_KEYS = {
  waiting: "common.chatActivity.needsYou",
  running: "mobile.chat.subagents.state.running",
  queued: REPLY_STATE_KEYS.asked,
  failed: "mobile.chat.subagents.state.failed",
  stopped: "mobile.chat.subagents.state.stopped",
  completed: "mobile.chat.subagents.state.completed",
} as const satisfies Record<DelegatedPhase, MobileTextKey>;

export function DelegatedWorkDetails({
  agentId,
  serverId,
  taskId,
  all,
}: {
  agentId: string;
  serverId: string;
  taskId?: string;
  /** All internal work of the chat, also the work that ended long ago. */
  all: boolean;
}) {
  const { t } = useText();
  const colors = useSubagentColors();
  const sheetStack = useNavigation().getParent();
  const work = useChatDelegatedWork({ agentId, serverId, taskId }, all);
  const { queue, replies, chat } = work;
  const now = useSubagentClock(work.subagents.some(({ subagent }) => subagent.status === "running"));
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
                if (!work.items.length && !work.subagents.length) router.back();
              }
            : undefined
        }
        onOpenReply={openReply}
        onOpenAgent={(recipientId) =>
          sheetStack?.dispatch(StackActions.replace("chat/[agentId]", { agentId: recipientId, serverId }))
        }
      />
      {work.items.length > 0 ? (
        <SettingsSection>
          {work.items.map(({ task, phase, depth, linked }) => {
            const worker = task.worker;
            const wait = phase === "waiting" ? work.waitOf(task) : undefined;
            const state = wait ? t(AGENT_WAIT_STATE[wait.reason]) : t(PHASE_KEYS[phase]);
            const step = worker?.total
              ? t("mobile.chat.subagents.progress", { finished: worker.step, total: worker.total })
              : null;
            const agent =
              task.agentId === agentId ? null : work.agents.find((entry) => entry.id === task.agentId)?.name;
            const value = [state, step].filter(Boolean).join(" · ");
            const note = [
              agent,
              linked ? t("common.delegated.linkedMark") : null,
              work.online ? null : t("common.delegated.stale"),
              phase === "failed" ? task.error : phase === "running" ? task.progress : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <SettingsRow
                key={task.id}
                value={value}
                supportingText={note || undefined}
                onPress={() =>
                  sheetStack?.dispatch(
                    StackActions.replace("task/[taskId]", { taskId: task.id, agentId: task.agentId, serverId }),
                  )
                }
              >
                <Typography numberOfLines={2} style={depth > 0 ? { marginStart: Math.min(depth, 3) * 14 } : undefined}>
                  {task.title}
                </Typography>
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
