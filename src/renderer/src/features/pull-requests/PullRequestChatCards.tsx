import type { AgentProfile } from "@pokebots/ui/data";
import { PullRequestCard } from "@pokebots/ui/features/pull-requests/PullRequestCard";
import { pullRequestKey, pullRequestKeysIn } from "@pokebots/ui/features/pull-requests/pull-request-model";
import { createMemo, For, Show } from "solid-js";
import { pullRequestSource } from "./pull-requests-port";

/** A live card for each pull request that a message links. */
export function PullRequestChatCards(props: {
  text: string;
  agent: AgentProfile | undefined;
  openKey: string | null;
  onOpen: (key: string) => void;
}) {
  const pulls = createMemo(() => {
    const source = pullRequestSource();
    if (!source) return [];
    return pullRequestKeysIn(props.text).flatMap((key) => source.find(key) ?? []);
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
