import type { AgentContextState } from "@pokebots/contracts/ipc";

/** The current context compaction, in the shape the Activity pane draws. */
interface ActivityCompactionView {
  status: "running" | "completed" | "failed";
  timestamp: string;
  beforeTokens?: number | undefined;
  afterTokens?: number | undefined;
}

/**
 * The context compaction of the open chat, or null when this chat has none. The Activity pane draws
 * it. The message list does not.
 */
export function activityCompaction(
  agent: { id: string; threadId: string | null } | null | undefined,
  state: AgentContextState | null | undefined,
): ActivityCompactionView | null {
  if (!agent || !state || state.agentId !== agent.id || state.threadId !== agent.threadId || !state.compaction)
    return null;
  const { status, startedAt, beforeTokens, afterTokens } = state.compaction;
  return { status, timestamp: new Date(startedAt).toISOString(), beforeTokens, afterTokens };
}
