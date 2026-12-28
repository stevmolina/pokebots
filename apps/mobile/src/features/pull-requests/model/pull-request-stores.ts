import type { PullInput, PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import {
  createPullRequestStore,
  type PullRequestState,
  type PullRequestStore,
  type PullRequestVisibility,
} from "@pokebots/team-client/pull-request-store";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { useScreenFocusedWhile } from "@/shared/lib/use-screen-focused-while";

/** The app reads only in the foreground, and again when the person comes back. */
const appVisibility: PullRequestVisibility = {
  hidden: () => AppState.currentState === "background",
  onReturn(listener) {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") listener();
    });
    return () => subscription.remove();
  },
};

/**
 * One store for each server, in memory only: it holds repository data that the offline copy must not
 * keep. The workspace actions live as long as the sign-in, so a sign-out drops the stores.
 */
const stores = new WeakMap<object, Map<string, PullRequestStore>>();

function storeFor(
  actions: { pullRequests: (input: PullInput, serverId: string) => Promise<PullResult> },
  serverId: string,
): PullRequestStore {
  const byServer = stores.get(actions) ?? new Map<string, PullRequestStore>();
  stores.set(actions, byServer);
  const known = byServer.get(serverId);
  if (known) return known;
  const store = createPullRequestStore((input) => actions.pullRequests(input, serverId), appVisibility);
  byServer.set(serverId, store);
  return store;
}

/** The pull requests of a server, or null on a host without `chat-pulls-v1`: a link then stays a link. */
export function usePullRequestStore(serverId: string): PullRequestStore | null {
  const actions = useMobileWorkspaceActions();
  const served = useMobileWorkspaceSelector((workspace) => workspace.canViewPullRequests(serverId));
  return served ? storeFor(actions, serverId) : null;
}

const EMPTY: PullRequestState = { items: new Map(), write: false, status: null };
const NO_SUBSCRIPTION = () => () => undefined;

/** A part of the state. `select` must answer the same value while its part does not change. */
export function usePullRequestState<T>(store: PullRequestStore | null, select: (state: PullRequestState) => T): T {
  const read = () => select(store?.state() ?? EMPTY);
  return useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIPTION, read, read);
}

export function usePullRequest(store: PullRequestStore | null, key: string): PullRequest | undefined {
  return usePullRequestState(store, (state) => state.items.get(key));
}

/** Keeps pull requests up to date while their screen is in front. An empty key is the list. */
export function useWatchedPullRequests(
  store: PullRequestStore | null,
  keys: readonly string[],
  { card = false }: { card?: boolean } = {},
): void {
  const focused = useScreenFocusedWhile(store !== null && keys.length > 0);
  const joined = keys.join(" ");
  useEffect(() => {
    if (!store || !focused || keys.length === 0) return;
    const stops = joined.split(" ").map((key) => store.watch(key, card));
    return () => {
      for (const stop of stops) stop();
    };
  }, [store, joined, focused, card, keys.length]);
}

/** Which of these pull requests the host answered for. Only those have a card in place of their link. */
export function useKnownPullRequests(store: PullRequestStore | null, keys: readonly string[]): ReadonlySet<string> {
  const watched = keys.length > 0 ? store : null;
  const known = usePullRequestState(
    watched,
    useCallback((state: PullRequestState) => keys.filter((key) => state.items.has(key)).join(" "), [keys]),
  );
  return known ? new Set(known.split(" ")) : NONE;
}
const NONE: ReadonlySet<string> = new Set();
