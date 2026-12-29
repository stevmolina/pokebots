import { decodePullInput, type PullInput, type PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import { pullRequestKey } from "./pull-request-model";
import type {
  PullRequest,
  PullRequestEdit,
  PullRequestMergeMethod,
  PullRequestStatus,
  PullReview,
} from "./pull-request-types";

/** The host can serve up to 60 requests per minute. A full list alone can use 40. */
const REFRESH_MS = 65_000;
/** The host keeps an answer for 20 seconds, so a card that comes back in that time needs no new read. */
const FRESH_MS = 20_000;

export interface PullRequestState {
  readonly items: ReadonlyMap<string, PullRequest>;
  /** False until the host says that this person can change pull requests. */
  readonly write: boolean;
  readonly status: PullRequestStatus;
}

/** The window or the app: the store reads only while the person can see it. */
export interface PullRequestVisibility {
  hidden: () => boolean;
  /** Calls the listener when the person comes back. Returns the stop function. */
  onReturn: (listener: () => void) => () => void;
}

export interface PullRequestStore {
  state: () => PullRequestState;
  subscribe: (listener: () => void) => () => void;
  /** Keeps one pull request, or the list for an empty key, up to date until the returned function runs. */
  watch: (key: string, card?: boolean) => () => void;
  refresh: (key: string) => Promise<void>;
  files: (key: string) => Promise<void>;
  /** Each change answers true only when the host confirms it and the new state is read. */
  update: (key: string, edit: PullRequestEdit) => Promise<boolean>;
  merge: (key: string, method: PullRequestMergeMethod) => Promise<boolean>;
  setAutoMerge: (key: string, on: boolean) => Promise<boolean>;
  comment: (key: string, body: string) => Promise<boolean>;
  /** False, and no request, when this host did not send the field the action needs. */
  review: (key: string, action: PullReview) => Promise<boolean>;
}

type Read = "summary" | "list" | "detail" | "files";

/** Keep review fields when a later read omits them, and keep the diff when only the detail is new. */
function keptPull(pull: PullRequest, old: PullRequest | undefined, mode: Read): PullRequest {
  if (mode === "detail" && old && old.sha === pull.sha) return { ...pull, files: old.files };
  if (!(mode === "files" && pull.threads === undefined && old && old.sha === pull.sha)) return pull;
  const next: PullRequest = { ...pull };
  if (old.threads) next.threads = old.threads;
  if (pull.assignees === undefined && old.assignees) next.assignees = old.assignees;
  if (pull.behind === undefined && old.behind !== undefined) next.behind = old.behind;
  return next;
}

/**
 * The pull requests of one host. Desktop and mobile show the same state with the same rules: one read
 * at a time for each question, one change at a time, and a new read after each change, also when the
 * reply was lost.
 */
export function createPullRequestStore(
  call: (input: PullInput) => Promise<PullResult>,
  visibility: PullRequestVisibility,
): PullRequestStore {
  let state: PullRequestState = { items: new Map(), write: false, status: null };
  const listeners = new Set<() => void>();
  const watches = new Map<string, number>();
  const details = new Map<string, number>();
  const pending = new Map<string, Promise<void>>();
  const summaryReadAt = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopReturn: (() => void) | undefined;
  let generation = 0;
  let writing = false;

  function set(change: Partial<PullRequestState>) {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  }

  function merged(result: PullResult, key: string, mode: Read): ReadonlyMap<string, PullRequest> {
    const next = new Map(state.items);
    if (result.error === "access" && key) next.delete(key);
    for (const pull of result.pulls) {
      const id = pullRequestKey(pull);
      if (key && id !== key) continue;
      const old = next.get(id);
      if ((mode === "list" || mode === "summary") && old && details.has(id)) continue;
      next.set(id, keptPull(pull, old, mode));
    }
    if (!key && !result.error)
      for (const id of next.keys())
        if (!watches.has(id) && !result.pulls.some((pull) => pullRequestKey(pull) === id)) next.delete(id);
    for (const id of next.keys()) if (next.size > 60 && !watches.has(id)) next.delete(id);
    return next;
  }

  function read(key: string, mode: Read, silent = false): Promise<void> {
    const id = mode + key;
    const current = pending.get(id);
    if (current) return current;
    const version = generation;
    if (!silent && mode !== "summary") set({ status: "loading" });
    const task = Promise.resolve().then(async () => {
      try {
        const result = await call(decodePullInput(mode === "list" ? { action: "list" } : { action: mode, key }));
        if (version !== generation) return;
        const items = merged(result, key, mode);
        if (mode === "summary") {
          if (!result.error) summaryReadAt.set(key, Date.now());
          set({ items });
        } else set({ items, write: result.write && !result.error, status: result.error });
      } catch {
        if (version === generation && mode !== "summary") set({ status: "offline" });
      } finally {
        if (version === generation) pending.delete(id);
      }
    });
    pending.set(id, task);
    return task;
  }

  const modeOf = (key: string): Read => (key ? (details.has(key) ? "detail" : "summary") : "list");

  function refreshAll() {
    if (visibility.hidden() || writing) return;
    for (const key of watches.keys()) {
      // The list already holds the state of a card.
      if (key && !details.has(key) && watches.has("")) continue;
      void read(key, modeOf(key), true);
    }
  }

  function count(map: Map<string, number>, key: string, by: 1 | -1) {
    const next = (map.get(key) ?? 0) + by;
    if (next > 0) map.set(key, next);
    else map.delete(key);
  }

  function watch(key: string, card = false) {
    const detail = Boolean(key) && !card;
    if (detail) count(details, key, 1);
    if (watches.size === 0) {
      stopReturn = visibility.onReturn(refreshAll);
      timer = setInterval(refreshAll, REFRESH_MS);
    }
    count(watches, key, 1);
    const mode = modeOf(key);
    const fresh = mode === "summary" && Date.now() - (summaryReadAt.get(key) ?? -FRESH_MS) < FRESH_MS;
    if (!visibility.hidden() && !fresh) void read(key, mode);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (detail) count(details, key, -1);
      count(watches, key, -1);
      if (watches.size > 0) return;
      stopReturn?.();
      clearInterval(timer);
    };
  }

  async function change(input: Exclude<PullInput, { action: "list" }>): Promise<boolean> {
    if (writing || !state.write) return false;
    writing = true;
    generation++;
    pending.clear();
    summaryReadAt.clear();
    set({ write: false });
    let error: PullResult["error"] = "uncertain";
    try {
      error = (await call(decodePullInput(input))).error;
    } catch {
      /* Verify the state before enabling another action. */
    } finally {
      await read(input.key, "detail");
      if (error) set({ status: error });
      writing = false;
    }
    return !error && !state.status;
  }

  const sha = (key: string) => state.items.get(key)?.sha ?? "";
  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watch,
    refresh: (key) => read(key, modeOf(key), true),
    files: (key) => read(key, "files"),
    update: (key, edit) => (state.items.get(key)?.reviewers ? change({ ...edit, key }) : Promise.resolve(false)),
    merge: (key, method) => change({ action: "merge", key, method, sha: sha(key) }),
    setAutoMerge: (key, on) =>
      change(on ? { action: "enable", key, method: "squash", sha: sha(key) } : { action: "disable", key }),
    comment: (key, body) => change({ action: "comment", key, body }),
    review: (key, action) => {
      const pull = state.items.get(key);
      if (!pull?.sha) return Promise.resolve(false);
      const assigning = action.action === "assign" || action.action === "unassign";
      if (assigning ? pull.assignees === undefined : pull.threads === undefined) return Promise.resolve(false);
      if (action.action === "line" || action.action === "submit") return change({ ...action, key, sha: pull.sha });
      if (action.action === "update" || action.action === "rerun") return change({ ...action, key, sha: pull.sha });
      return change({ ...action, key });
    },
  };
}
