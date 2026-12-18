import { useQueries, useQuery } from "@tanstack/react-query";
import { latestDoneConversation, latestDoneReply } from "@/features/agents/model/done-conversation";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useOpenAgentTasks } from "@/features/chat/components/use-open-agent-tasks";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useThreadStatus } from "@/features/workspace/model/thread-settlement";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

export function useDoneConversation(agent: MobileAgent, enabled: boolean) {
  const { id: agentId, serverId } = agent;
  const scope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const online = useMobileWorkspaceSelector(
    (current) => enabled && current.servers.some((server) => server.id === serverId && server.state === "online"),
  );
  const canLoadTasks = useMobileWorkspaceSelector((current) => online && current.canUseTasks(serverId));
  const openTasks = useOpenAgentTasks(serverId, agentId, enabled);
  const status = useThreadStatus();
  const tasks = enabled ? openTasks.filter((task) => status(serverId, agentId, task.id) !== "settled") : [];

  // The roster timestamp can also change when the bot's settings change. Compare replies using
  // their message timestamps. The roster preview still works before the history arrives.
  const main = useQuery({
    queryKey: ["done-main-reply", ...scope, serverId, agentId, agent.updatedAt],
    enabled: online,
    retry: false,
    queryFn: async () => latestDoneReply(await workspace().loadConversation(agentId, serverId)),
  }).data;
  const replies = useQueries({
    queries: tasks.map((task) => ({
      queryKey: queryKeys.agentTaskConversation(scope, serverId, task.id),
      enabled: canLoadTasks,
      retry: false,
      queryFn: () => workspace().loadAgentTaskConversation({ agentId, taskId: task.id }, serverId),
      select: latestDoneReply,
    })),
  });

  if (!enabled) return null;
  const mainReply =
    status(serverId, agentId, "main") === "settled"
      ? null
      : main === undefined && agent.updatedAt
        ? { text: agent.preview, createdAt: agent.updatedAt }
        : (main ?? null);
  const thread = latestDoneConversation(
    mainReply,
    tasks.map((task, index) => ({ task, reply: replies[index]?.data })),
  );

  return thread
    ? {
        reply: thread.reply,
        title: thread.title,
        href: { pathname: "/task/[taskId]", params: { agentId, serverId, taskId: thread.taskId } } as const,
      }
    : {
        reply: mainReply,
        title: undefined,
        href: { pathname: "/chat/[agentId]", params: { serverId, agentId, mainChat: "1" } } as const,
      };
}
