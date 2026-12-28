import type { AgentProfile } from "@pokebots/ui/data";
import { PullRequestCard } from "@pokebots/ui/features/pull-requests/PullRequestCard";
import { pullRequestKey, pullRequestKeysIn } from "@pokebots/ui/features/pull-requests/pull-request-model";
import { createEffect, createMemo, For, Show } from "solid-js";
import type { PullRequestSource } from "@pokebots/ui/features/pull-requests/pull-request-types";

/** A live card for each pull request that a message links. */
export function PullRequestChatCards(props: {
  source: PullRequestSource | null;
  text: string;
  agent: AgentProfile | undefined;
  openKey: string | null;
  onOpen: (key: string) => void;
}) {
  const keys = createMemo(() => pullRequestKeysIn(props.text));
  createEffect(
    () => [props.source, keys()] as const,
    ([source, ids]) => {
      const stops = ids.map((key) => source?.watch?.(key, true));
      return () => {
        for (const stop of stops) stop?.();
      };
    },
  );
  const pulls = createMemo(() => {
    const source = props.source;
    if (!source) return [];
    return keys().flatMap((key) => source.find(key) ?? []);
  });
  return (
    <Show when={pulls().length > 0}>
      <div class="pull-cards">
        <For each={pulls()}>
          {(pull) => (
            <PullRequestCard
              pull={pull}
              agent={props.agent}
              open={props.openKey === pullRequestKey(pull)}
              onOpen={() => props.onOpen(pullRequestKey(pull))}
            />
          )}
        </For>
      </div>
    </Show>
  );
}
