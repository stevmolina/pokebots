import type { OutboxSnapshot } from "./outbox-store";

const EMPTY_SERVERS: ReadonlySet<string> = new Set();

export type BackgroundSendSource = "chat" | "task";

/**
 * Servers that currently have a message waiting to send or actively uploading. Sent, failed, and
 * paused-for-edit messages do not keep background connections alive.
 */
export function pendingSendServers(snapshot: Pick<OutboxSnapshot, "messages" | "editing">): ReadonlySet<string> {
  let servers: Set<string> | null = null;
  for (const message of snapshot.messages) {
    if (message.state !== "waiting" && message.state !== "sending") continue;
    if (snapshot.editing.has(message.clientMessageId)) continue;
    servers ??= new Set();
    servers.add(message.target.serverId);
  }
  return servers ?? EMPTY_SERVERS;
}

export interface BackgroundSendControllerOptions {
  /** Initial foreground state. */
  foreground: boolean;
  /** Maximum time a server stays active in the background if the platform sends no expiration event. */
  maxBackgroundMs: number;
  /** Tells the native background-task bridge whether any outbox message still needs to finish. */
  setNativePending?: (pending: boolean) => void;
  setTimeout?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Keeps only servers with in-flight or waiting outbox messages active for a short window after the
 * app leaves the foreground, and releases that window as soon as every message finishes or the
 * operating system expires background time.
 */
export function createBackgroundSendController(options: BackgroundSendControllerOptions) {
  const schedule = options.setTimeout ?? globalThis.setTimeout;
  const cancel = options.clearTimeout ?? globalThis.clearTimeout;
  const sources: Record<BackgroundSendSource, ReadonlySet<string>> = {
    chat: EMPTY_SERVERS,
    task: EMPTY_SERVERS,
  };
  let foreground = options.foreground;
  let expired = false;
  let nativePending = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeServers: ReadonlySet<string> = EMPTY_SERVERS;
  const listeners = new Set<() => void>();

  function mergedPending(): ReadonlySet<string> {
    if (sources.chat.size === 0 && sources.task.size === 0) return EMPTY_SERVERS;
    if (sources.task.size === 0) return sources.chat;
    if (sources.chat.size === 0) return sources.task;
    return new Set([...sources.chat, ...sources.task]);
  }

  function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
    if (a === b) return true;
    if (a.size !== b.size) return false;
    for (const value of a) if (!b.has(value)) return false;
    return true;
  }

  function clearTimer(): void {
    if (timer === null) return;
    cancel(timer);
    timer = null;
  }

  function sync(): void {
    const pending = mergedPending();
    const shouldHoldNative = pending.size > 0 && !expired;
    if (nativePending !== shouldHoldNative) {
      nativePending = shouldHoldNative;
      options.setNativePending?.(nativePending);
    }
    if (!foreground && pending.size > 0 && !expired) {
      if (timer === null) {
        timer = schedule(() => {
          timer = null;
          expire();
        }, options.maxBackgroundMs);
      }
    } else {
      clearTimer();
    }
    const nextActive = expired ? EMPTY_SERVERS : pending;
    if (!sameSet(activeServers, nextActive)) {
      activeServers = nextActive;
      for (const listener of listeners) listener();
    }
  }

  function expire(): void {
    if (foreground || expired) return;
    expired = true;
    sync();
  }

  return {
    snapshot: (): ReadonlySet<string> => activeServers,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setServers(source: BackgroundSendSource, serverIds: ReadonlySet<string>): void {
      if (sameSet(sources[source], serverIds)) return;
      sources[source] = serverIds;
      sync();
    },
    setForeground(next: boolean): void {
      if (foreground === next) return;
      foreground = next;
      if (foreground) expired = false;
      sync();
    },
    expire,
    dispose(): void {
      clearTimer();
      sources.chat = EMPTY_SERVERS;
      sources.task = EMPTY_SERVERS;
      expired = false;
      if (nativePending) {
        nativePending = false;
        options.setNativePending?.(false);
      }
      activeServers = EMPTY_SERVERS;
      listeners.clear();
    },
  };
}
