import { providerDisplayName } from "@pokebots/contracts/agent-providers";
import type { AgentTask } from "@pokebots/contracts/ipc";
import { router } from "expo-router";
import { createElement, type ReactNode, useMemo } from "react";
import { useDraftThreadRuntime } from "@/features/chat/model/draft-thread-runtime";
import { isUnstartedSession } from "@/features/chat/model/local-session";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The agent whose model the button changes. Null when this chat is not an agent. */
export function useAgentModelButton(
  agent: { readonly id: string; readonly serverId: string } | null,
  /** The open side thread, or a new session that has not started: the sheet then changes that thread only. */
  taskId?: string,
  task?: Pick<AgentTask, "runtime" | "pendingRuntime">,
): { label: string; logo: ReactNode; onPress: () => void } | undefined {
  const { t } = useText();
  const found = useMobileWorkspaceSelector((current) =>
    agent ? current.agents.find((item) => item.id === agent.id && item.serverId === agent.serverId) : undefined,
  );
  const isDraft = isUnstartedSession(taskId);
  const draftPick = useDraftThreadRuntime(agent?.serverId ?? "", agent?.id ?? "", taskId);
  const agentPending = found?.pendingRuntime;
  const effective = isDraft ? (draftPick ?? agentPending ?? found) : (task?.runtime ?? found);
  const provider = effective?.provider;
  const model = effective?.model;
  const nextRuntime = isDraft
    ? undefined
    : taskId
      ? task?.pendingRuntime !== undefined
        ? (task.pendingRuntime ?? agentPending ?? found)
        : !task?.runtime
          ? agentPending
          : undefined
      : agentPending;
  const nextModel =
    nextRuntime && (nextRuntime.model !== model || nextRuntime.provider !== provider) ? nextRuntime.model : undefined;
  return useMemo(
    () =>
      // An agent of a provider that the server names itself keeps its model on the Runtime page.
      provider && found && !found.foreignProvider
        ? {
            label: t("mobile.workspace.preview.modelButton", {
              name: model && nextModel ? `${model} → ${nextModel}` : (model ?? providerDisplayName(provider)),
            }),
            logo: createElement(ProviderMark, { provider, size: 22 }),
            onPress: () => {
              void haptics.selection();
              // The agent's model sheet: every model of the server by provider; a tap saves it.
              router.push({
                pathname: "/agent-info/[agentId]/models",
                params: { agentId: found.id, serverId: found.serverId, ...(taskId ? { taskId } : {}) },
              });
            },
          }
        : undefined,
    [provider, model, nextModel, found, t, taskId],
  );
}
