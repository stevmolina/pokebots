import type { ConversationProps } from "./conversation-types";

/**
 * The one chat that a conversation view shows: an agent's own chat, one of its side threads, or a
 * channel. A message box, its notices and its voice read this target, so that each feature works the
 * same in each chat. A new side thread before its first send has no thread yet: it is the agent with
 * no `taskId`, and `draft` is true.
 */
export type ConversationSurfaceTarget =
  | { kind: "agent"; agentId: string; taskId?: string | undefined; draft?: boolean | undefined }
  | { kind: "channel"; channelId: string };

/** The target of the view: the channel, the open side thread, or the agent's own chat. */
export function conversationSurfaceTarget(
  props: Pick<ConversationProps, "agent" | "threads">,
  channelId: string | undefined,
): ConversationSurfaceTarget | undefined {
  if (channelId) return { kind: "channel", channelId };
  const agentId = props.agent?.id;
  if (!agentId) return undefined;
  const open = props.threads?.open;
  if (open === undefined) return { kind: "agent", agentId };
  return open === null ? { kind: "agent", agentId, draft: true } : { kind: "agent", agentId, taskId: open.id };
}
