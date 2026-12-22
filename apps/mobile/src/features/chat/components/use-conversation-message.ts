import type { ConversationMessage } from "@pokebots/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";

import { queryKeys } from "@/features/workspace/model/query-keys";

/** The first value of a route parameter. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * One message of an agent's chat, kept current. The chat under a sheet loads the conversation and
 * keeps it current, so the sheet only reads it.
 */
export function useConversationMessage(agentId: string, messageId: string): ConversationMessage | undefined {
  return useMainConversation(agentId)?.messages.find((message) => message.id === messageId);
}

function useMainConversation(agentId: string) {
  const conversationStore = useMobileWorkspaceSelector((current) => current.conversationStore);
  const subscribe = useCallback(
    (notify: () => void) => conversationStore.subscribe(agentId, notify),
    [agentId, conversationStore],
  );
  return useSyncExternalStore(
    subscribe,
    useCallback(() => conversationStore.get(agentId), [agentId, conversationStore]),
  );
}

/** A native sheet observes the same conversation as the chat under it. */
export function useDelegatingConversation(agentId: string, serverId: string, taskId?: string) {
  const main = useMainConversation(taskId ? "" : agentId);
  const scope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const task = useQuery({
    queryKey: queryKeys.agentTaskConversation(scope, serverId, taskId ?? ""),
    enabled: false,
    queryFn: () => workspace().loadAgentTaskConversation({ agentId, taskId: taskId ?? "" }, serverId),
  }).data;
  return taskId ? task : main;
}
