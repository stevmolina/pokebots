import { providerDisplayName } from "@pokebots/contracts/agent-providers";
import { router } from "expo-router";
import { createElement, type ReactNode, useMemo } from "react";
import { useCalmLook } from "@/features/design-preview/model/calm-look";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The agent whose model the button changes. Null when this chat is not an agent. */
export function useAgentModelButton(
  agent: { readonly id: string; readonly serverId: string } | null,
  /** The open side thread, or `DRAFT_THREAD_ID` for a new one: the sheet then changes that thread only. */
  taskId?: string,
): { label: string; logo: ReactNode; onPress: () => void } | undefined {
  const { t } = useText();
  const calm = useCalmLook();
  const found = useMobileWorkspaceSelector((current) =>
    calm && agent ? current.agents.find((item) => item.id === agent.id && item.serverId === agent.serverId) : undefined,
  );
  const provider = found?.provider;
  return useMemo(
    () =>
      // An agent of a provider that the server names itself keeps its model on the Runtime page.
      provider && found && !found.foreignProvider
        ? {
            label: t("mobile.workspace.preview.modelButton", {
              name: found.model ?? providerDisplayName(provider),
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
    [provider, found, t, taskId],
  );
}
