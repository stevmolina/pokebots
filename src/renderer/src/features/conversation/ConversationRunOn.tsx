import { ComposerRunOn } from "@pokebots/ui/features/conversation/ComposerRunOn";
import { createEffect, createMemo, Show, untrack } from "solid-js";
import type { ThreadPlacement } from "./conversation-types";

/**
 * The Run on row under a message box. While it shows an agent, it watches that agent's machines, so the
 * row appears where Auto is available or the host has a computer to choose. The row can be made again on each
 * change of its message box: the watch shares one read per agent, so that makes no new request.
 */
export function ConversationRunOn(props: { agentId: string | undefined; placement: ThreadPlacement | undefined }) {
  const agentId = createMemo(() => (props.placement ? props.agentId : undefined));
  createEffect(
    () => (agentId() ? untrack(() => props.placement?.onWatch) : undefined),
    (watch) => watch?.(),
  );
  return (
    <Show when={props.placement}>
      {(placement) => (
        <ComposerRunOn
          machines={placement().machines}
          independentServers={placement().independentServers}
          onOpenIndependent={placement().onOpenIndependent}
          current={placement().current}
          auto={placement().auto}
          busy={placement().busy}
          fresh={placement().fresh}
          onRefresh={placement().onRefresh}
          onChange={placement().onChange}
        />
      )}
    </Show>
  );
}
