import type { PullInput, PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import { withoutCardLinks } from "@pokebots/team-client/pull-request-model";
import { createPullRequestStore } from "@pokebots/team-client/pull-request-store";
import type { PullRequestSource } from "@pokebots/ui/features/pull-requests/pull-request-source";
import { createSignal } from "solid-js";

/** The window reads only while the person can see it, and again when they come back. */
const windowVisibility = {
  hidden: () => document.hidden,
  onReturn(listener: () => void) {
    window.addEventListener("focus", listener);
    document.addEventListener("visibilitychange", listener);
    return () => {
      window.removeEventListener("focus", listener);
      document.removeEventListener("visibilitychange", listener);
    };
  },
};

export function liveSource(call: (input: PullInput) => Promise<PullResult>): PullRequestSource {
  const store = createPullRequestStore(call, windowVisibility);
  const [items, setItems] = createSignal(store.state().items);
  const [write, setWrite] = createSignal(store.state().write);
  const [status, setStatus] = createSignal(store.state().status);
  store.subscribe(() => {
    const next = store.state();
    setItems(next.items);
    setWrite(next.write);
    setStatus(next.status);
  });
  return {
    list: () => [...items().values()],
    find: (key) => items().get(key),
    write,
    status,
    watch: store.watch,
    files: store.files,
    update: store.update,
    merge: store.merge,
    setAutoMerge: store.setAutoMerge,
    comment: store.comment,
    review: store.review,
  };
}

export function cardMessages<T extends { author: string; body: string }>(source: () => PullRequestSource | null) {
  const cache = new WeakMap<T, { original: string; body: string; copy: T }>();
  return function messageWithCards(message: T): T {
    const current = source();
    if (!current || message.author === "user" || !message.body.includes("github.com/")) return message;
    const body = withoutCardLinks(message.body, (key) => current.find(key) !== undefined);
    if (body === message.body) return message;
    const prev = cache.get(message);
    if (prev?.original === message.body && prev.body === body) return prev.copy;
    const copy = { ...message, body };
    cache.set(message, { original: message.body, body, copy });
    return copy;
  };
}
