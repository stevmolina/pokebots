import type { MessageReaction } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { BackgroundWorkers } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import type { JSX } from "@solidjs/web";
import { createMemo } from "solid-js";

import { backgroundWorkerItems } from "./background-worker-items";
import { useConversationViewScope } from "./conversation-scope";
import { threadReadAloud } from "./thread-read-aloud";

/**
 * The OpenBot Custom additions to a thread view: background worker rows above the message box,
 * reactions and read aloud. They live here, so the upstream thread hosts each keep only one hook call
 * and a few props. Upstream's `ChatVisualReply` draws HTML visual replies.
 */
export function useCustomThreadExtras(input: {
  messages: readonly AgentMessage[];
  /** The task that the view shows. Its own row does not show above its message box. */
  excludeTaskId: () => string | undefined;
}) {
  const { props, toggleSubagentPanel, reactToMessage } = useConversationViewScope();
  /** The same worker rows as the chat. Rows are keyed by id, so a streamed token does not draw them again. */
  const workers = createMemo(() => {
    const id = input.excludeTaskId();
    return backgroundWorkerItems({
      agent: props.agent,
      messages: input.messages,
      tasks: id ? (props.lineage?.workersOf(id) ?? []) : [],
      ended: id ? props.lineage?.of(id).previous : undefined,
      onOpenSubagent: toggleSubagentPanel,
      onOpenTask: props.lineage?.open,
    });
  });
  return {
    aboveComposer: (): JSX.Element => <BackgroundWorkers items={workers()} />,
    onReact: (message: AgentMessage, emoji: MessageReaction | null) => void reactToMessage(message, emoji),
    readAloud: (message: AgentMessage) =>
      threadReadAloud(props.runtime !== undefined, props.server?.id ?? "local", props.agent?.id, message),
  };
}
