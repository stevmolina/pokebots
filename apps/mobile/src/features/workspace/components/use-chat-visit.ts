import { useIsFocused } from "expo-router";
import { useEffect, useMemo } from "react";
import { leaveChatVisit, openChatVisit } from "@/features/workspace/model/chat-visits";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { useAgentChats } from "./use-agent-chats";

const NO_AGENTS: readonly MobileAgent[] = [];

/**
 * Records the visit of a chat screen, so the lists keep the chat in its place while it is open.
 * - The chat is open while its screen is in the stack. A sheet or a screen over it does not close it, so
 *   the chat list of the sheet shows the open chat in its place.
 * - Another chat that opens gives this chat its leave time. When the screen goes away, the chat gets it too.
 * `chatId` is `main` for the agent's own chat, a task id for a side chat, or null for a new chat.
 */
export function useChatVisit(agent: MobileAgent | undefined, chatId: string | null): void {
  const agents = useMemo(() => (agent ? [agent] : NO_AGENTS), [agent]);
  const chats = useAgentChats(agents);
  const key = agent && chatId !== null ? `${agent.serverId}:${agent.id}:${chatId}` : undefined;
  const state = key === undefined ? undefined : chats.find((chat) => chat.key === key)?.state;
  const focused = useIsFocused();
  useEffect(() => {
    if (key !== undefined && state !== undefined && focused) openChatVisit(key, state);
  }, [key, state, focused]);
  useEffect(() => {
    if (key === undefined) return;
    return () => leaveChatVisit(key);
  }, [key]);
}
