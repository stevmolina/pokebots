import { providerDisplayName } from "@pokebots/contracts/agent-providers";
import type { AgentTask } from "@pokebots/contracts/ipc";
import { router } from "expo-router";
import { createElement, type ReactNode, useMemo } from "react";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The agent whose model the button changes. Null when this chat is not an agent. */
export function useAgentModelButton(
  agent: { readonly id: string; readonly serverId: string } | null,
  /** The open side thread, or `DRAFT_THREAD_ID` for a new one: the sheet then changes that thread only. */
  taskId?: string,
  task?: Pick<AgentTask, "runtime" | "pendingRuntime">,
): { label: string; logo: ReactNode; onPress: () => void } | undefined {
  const { t } = useText();
  const found = useMobileWorkspaceSelector((current) =>
    agent ? current.agents.find((item) => item.id === agent.id && item.serverId === agent.serverId) : undefined,
  );
  const provider = task?.runtime?.provider ?? found?.provider;
  const model = task?.runtime?.model ?? found?.model;
  const nextModel = task?.pendingRuntime === undefined ? undefined : (task.pendingRuntime?.model ?? found?.model);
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
