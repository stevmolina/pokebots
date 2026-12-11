import { ComposerRunOn } from "@pokebots/ui/features/conversation/ComposerRunOn";
import { createEffect, Show, untrack } from "solid-js";
import type { ThreadPlacement } from "./conversation-types";

/**
 * The Run on row under a message box. It reads the machines again when it shows for another agent,
 * so the row appears once the host answers that it has a computer to choose.
 */
export function ConversationRunOn(props: { agentId: string | undefined; placement: ThreadPlacement | undefined }) {
  createEffect(
    () => ({ agentId: props.agentId, available: props.placement !== undefined }),
    ({ agentId, available }) => {
      if (agentId && available) untrack(() => props.placement?.onRefresh());
    },
  );
  return <Show when={props.placement}>{(placement) => <ComposerRunOn {...placement()} />}</Show>;
}
