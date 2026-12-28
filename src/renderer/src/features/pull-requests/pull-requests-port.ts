import { decodePullInput, type PullInput, type PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import { pullRequestKey, withoutCardLinks } from "@pokebots/ui/features/pull-requests/pull-request-model";
import type { PullRequestSource } from "@pokebots/ui/features/pull-requests/pull-request-types";
import { createSignal } from "solid-js";

type Pull = PullResult["pulls"][number];
type Read = "summary" | "list" | "detail" | "files";
export function liveSource(call: (input: PullInput) => Promise<PullResult>): PullRequestSource {
  const [items, setItems] = createSignal(new Map<string, Pull>());
  const [write, setWrite] = createSignal(false);
  const [status, setStatus] = createSignal<PullResult["error"] | "loading">(null);
  const watches = new Map<string, number>();
  const details = new Set<string>();
  const pending = new Map<string, Promise<void>>();
  let timer: number | undefined;
  let generation = 0;
  let writing = false;
  function read(key: string, mode: Read, silent = false) {
    const id = mode + key;
    const current = pending.get(id);
    if (current) return current;
    const version = generation;
    if (!silent && mode !== "summary") setStatus("loading");
    const task = Promise.resolve().then(async () => {
      try {
        const result = await call(decodePullInput(mode === "list" ? { action: "list" } : { action: mode, key }));
        if (version !== generation) return;
        if (mode !== "summary") setWrite(result.write && !result.error);
        const next = new Map(items());
        if (result.error === "access" && key) next.delete(key);
        for (const pull of result.pulls) {
          const k = pullRequestKey(pull);
          if (key && k !== key) continue;
          const old = next.get(k);
          if ((mode === "list" || mode === "summary") && old && details.has(k)) continue;
          if (mode === "detail" && old?.sha === pull.sha) pull.files = old.files;
          next.set(k, pull);
        }
        if (!key)
          for (const k of next.keys())
            if (!watches.has(k) && !result.pulls.some((p) => pullRequestKey(p) === k)) next.delete(k);
        for (const k of next.keys()) if (next.size > 60 && !watches.has(k)) next.delete(k);
        setItems(next);
        if (mode !== "summary") setStatus(result.error);
      } catch {
        if (version === generation && mode !== "summary") setStatus("offline");
      } finally {
        if (version === generation) pending.delete(id);
      }
    });
    pending.set(id, task);
    return task;
  }
  // The host can serve up to 60 requests per minute. A full list alone can use 40.
  function refresh() {
    if (document.hidden || writing) return;
    for (const key of watches.keys()) {
      if (key && !details.has(key) && watches.has("")) continue;
      void read(key, key ? (details.has(key) ? "detail" : "summary") : "list", true);
    }
  }
  const focus = () => refresh();
  function watch(key: string, card = false) {
    if (key && !card) details.add(key);
    if (!watches.size) {
      window.addEventListener("focus", focus);
      document.addEventListener("visibilitychange", focus);
      timer = window.setInterval(refresh, 65000);
    }
    watches.set(key, (watches.get(key) ?? 0) + 1);
    if (!document.hidden) void read(key, key ? (details.has(key) ? "detail" : "summary") : "list");
    return () => {
      if (!card) details.delete(key);
      const n = (watches.get(key) ?? 1) - 1;
      if (n) watches.set(key, n);
      else watches.delete(key);
      if (!watches.size) {
        window.removeEventListener("focus", focus);
        document.removeEventListener("visibilitychange", focus);
        window.clearInterval(timer);
      }
    };
  }
  async function change(input: PullInput) {
    if (writing || !write() || input.action === "list") return false;
    writing = true;
    generation++;
    pending.clear();
    setWrite(false);
    let error: PullResult["error"] = "uncertain";
    try {
      error = (await call(decodePullInput(input))).error;
    } catch {
      /* Verify the state before enabling another action. */
    } finally {
      await read(input.key, "detail");
      if (error) setStatus(error);
      writing = false;
    }
    return !error && !status();
  }
  return {
    list: () => [...items().values()],
    find: (key) => items().get(key),
    write,
    status,
    watch,
    files: (key) => read(key, "files"),
    update: (key, edit) => (items().get(key)?.reviewers ? change({ ...edit, key }) : Promise.resolve(false)),
    merge: async (key, method) =>
      void (await change({ action: "merge", key, method, sha: items().get(key)?.sha ?? "" })),
    setAutoMerge: async (key, on) =>
      void (await change(
        on ? { action: "enable", key, method: "squash", sha: items().get(key)?.sha ?? "" } : { action: "disable", key },
      )),
    comment: async (key, body) => void (await change({ action: "comment", key, body })),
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
