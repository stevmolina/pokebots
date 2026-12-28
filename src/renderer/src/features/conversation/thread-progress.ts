import type { AgentProviderRef } from "@pokebots/contracts/agent-providers";
import type { ResponseStyle } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { createMemo } from "solid-js";
import { threadProgressRows } from "./narration-rows";
import { createTurnWriting } from "./turn-writing";

/**
 * The rows of an agent's side thread. On a "natural" server, the narration of each turn shows as
 * progress updates, as in the agent's own chat. Else the rows stay as they are.
 */
export function createThreadProgressRows(thread: {
  messages: () => AgentMessage[];
  responseStyle: () => ResponseStyle | undefined;
  /** The provider that the thread runs on. */
  provider: () => AgentProviderRef | undefined;
  activeTurnId: () => string | null | undefined;
}): () => AgentMessage[] {
  const turnWrites = createTurnWriting(thread.activeTurnId);
  return createMemo(() => {
    if (thread.responseStyle() !== "natural") return thread.messages();
    const provider = thread.provider();
    return threadProgressRows(thread.messages(), {
      provider: () => provider,
      writtenNow: (message) => turnWrites(message.turnId),
      channel: false,
    });
  });
}
