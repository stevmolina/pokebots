import { withoutCardLinks } from "@pokebots/ui/features/pull-requests/pull-request-model";
import type { PullRequestSource } from "@pokebots/ui/features/pull-requests/pull-request-types";
import { createSignal } from "solid-js";

/**
 * PROTOTYPE. The preview sets a source with pull requests read from GitHub earlier. In the product, the
 * host of the chat is the source, through IPC on this computer and the Team API on a joined server.
 * Without a source there is no pane, no card, and a link opens as it does now.
 */
const [pullRequestSource, setSource] = createSignal<PullRequestSource | null>(null);
const [openPullRequestKey, openPullRequest] = createSignal<string | null>(null);

export { openPullRequest, openPullRequestKey, pullRequestSource };

export function setPullRequestSource(source: PullRequestSource | null): void {
  setSource(() => source);
}

/** A bot's message as the chat shows it: a link that has a card below the message is not shown twice. */
export function messageWithCards<T extends { author: string; body: string }>(message: T): T {
  const source = pullRequestSource();
  if (!source || message.author === "user") return message;
  const body = withoutCardLinks(message.body, (key) => source.find(key) !== undefined);
  return body === message.body ? message : { ...message, body };
}
