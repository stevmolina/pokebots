import { type AgentTask, chatQueueWait } from "@pokebots/contracts/ipc";
import {
  type ChatQueueStatus,
  chatRun,
  queueElapsed,
  queueStateText,
  queueWaitReasonText,
  taskQueueStatus,
} from "@pokebots/team-client/chat-state";
import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { useQueueWaits } from "@/features/workspace/components/use-queue-waits";
import { useText } from "@/shared/lib/text";

/** The time now, each second while the app is in front. */
function useSecondClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === "active") setNow(Date.now());
    }, 1_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "Queued · 1:12 · reason". */
export function useQueueStatusText(status: ChatQueueStatus): string {
  const { t } = useText();
  const now = useSecondClock();
  return [
    t(queueStateText[status.state]),
    status.since ? queueElapsed(status.since, now) : null,
    status.reason ? t(queueWaitReasonText[status.reason]) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Line({ status }: { status: ChatQueueStatus }) {
  const { t } = useText();
  const text = useQueueStatusText(status);
  return (
    // The label has no time, so a screen reader does not say each second.
    <View
      accessible
      accessibilityLabel={[
        t(queueStateText[status.state]),
        status.reason ? t(queueWaitReasonText[status.reason]) : null,
      ]
        .filter(Boolean)
        .join(". ")}
      className="px-4 py-1"
    >
      <Typography type="body-sm" color="muted">
        {text}
      </Typography>
    </View>
  );
}

/**
 * The line of a chat whose message waits for its turn or starts: the agent's own chat, or the side
 * thread of `task`.
 */
export function QueueWaitLine({
  serverId,
  agentId,
  task,
  working,
  hideReason,
}: {
  serverId: string;
  agentId: string;
  task?: AgentTask | undefined;
  /** A turn of this chat runs. */
  working?: boolean;
  /** The screen shows the reason already. */
  hideReason?: boolean;
}) {
  const wait = chatQueueWait(useQueueWaits()[serverId], agentId, task?.id ?? null);
  const status = working ? null : task ? taskQueueStatus(task, wait) : chatRun({ wait }).queue;
  return status ? <Line status={hideReason ? { ...status, reason: null } : status} /> : null;
}
