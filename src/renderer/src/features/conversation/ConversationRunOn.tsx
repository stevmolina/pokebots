import { ComposerRunOn } from "@pokebots/ui/features/conversation/ComposerRunOn";
import { createEffect, createMemo, Show, untrack } from "solid-js";
import type { ThreadPlacement } from "./conversation-types";

/**
 * The Run on row under a message box. It reads the machines again when it shows for another agent,
 * so the row appears once the host answers that it has a computer to choose.
 */
export function ConversationRunOn(props: { agentId: string | undefined; placement: ThreadPlacement | undefined }) {
  const agentId = createMemo(() => (props.placement ? props.agentId : undefined));
  createEffect(
    () => (agentId() ? untrack(() => props.placement?.onRefresh) : undefined),
    (refresh) => refresh?.(),
  );
  return <Show when={props.placement}>{(placement) => <ComposerRunOn {...placement()} />}</Show>;
}
