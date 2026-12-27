import type { AgentTasksSnapshot, ConversationMessage } from "@pokebots/contracts/ipc";
import { ownChats } from "@pokebots/team-client/chat-lineage";
import {
  type SearchPaletteSession,
  type SearchPaletteStatus,
  sessionsOfAgent,
} from "@pokebots/ui/components/search-palette-mode";

/** The part of the side thread state that the palette reads. Desktop and the web client both give it. */
interface PaletteTasks {
  snapshot: (agentId: string) => Pick<AgentTasksSnapshot, "tasks"> | undefined;
  conversation: (taskId: string) => { messages: readonly Pick<ConversationMessage, "text" | "source">[] } | undefined;
}

/** The text of the last message that a person can read, as one line. Undefined while the thread has no messages loaded. */
export function lastMessageText(
  messages: readonly Pick<ConversationMessage, "text" | "source">[] | undefined,
): string | undefined {
  if (!messages) return undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.source === "system") continue;
    const text = message.text.replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return undefined;
}

/**
 * The sessions of the bots of the open server: each bot's own chat and its open side threads. The
 * last message of a side thread is known only when its conversation is loaded.
 */
export function paletteSessions(input: {
  agents: readonly { id: string; preview: string; updatedAt?: string | null | undefined }[];
  tasks: PaletteTasks;
  /** Threads that wait for their delete. */
  hidden: ReadonlySet<string>;
  mainTitle: string;
  /** What a session does now. The id of a bot's own chat is `main`. */
  status?: ((agentId: string, sessionId: string) => SearchPaletteStatus | undefined) | undefined;
}): SearchPaletteSession[] {
  return input.agents.flatMap((agent) =>
    sessionsOfAgent({
      agentId: agent.id,
      main: { title: input.mainTitle, lastMessage: agent.preview, updatedAt: agent.updatedAt },
      tasks: ownChats(input.tasks.snapshot(agent.id)?.tasks ?? []),
      hidden: input.hidden,
      lastMessage: (taskId) => lastMessageText(input.tasks.conversation(taskId)?.messages),
      status: (sessionId) => input.status?.(agent.id, sessionId),
    }),
  );
}
