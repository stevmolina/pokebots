// Which requests to a joined server go first.
//
// A click on an agent starts the read of its chat and about 15 other reads. On a slow link they all
// share one data channel, so the chat waited behind lists that nobody looks at yet. The gate holds
// those lists while a chat read of the same server is out, then releases a few at a time.
//
// The gate only holds. It never drops, reorders for a retry, or fails a request, and no request
// waits without an end: see the limits below. Only the routes that are listed here are held. A route
// that is not listed, and each write, goes at once.

import { isDynamicRecord, isNumber } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_FAST_MODE_ROUTES } from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_SPEED_ROUTES } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_PAGES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-pages-v1";
import { MESSAGE_PINS_ROUTES } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { MODEL_STEERING_ROUTES } from "@pokebots/contracts/team-protocol/model-steering-v1";
import { MODEL_VISIBILITY_ROUTES } from "@pokebots/contracts/team-protocol/model-visibility-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { hashServerId } from "@pokebots/team-client/connection-log";
import { resolveSlowRpcThresholdMs, roundTimingMs, sanitizeTimingRoute } from "@pokebots/team-client/slow-call-timing";
import { Deferred, Effect } from "effect";

const slowCallLogger = createPokebotsLogger("slow-call");

export type RemoteReadPriority = "chat" | "background" | "other";

export interface RemoteReadGateLimits {
  /** The longest time that chat reads hold one background read, from the time that it was asked for. */
  chatHoldMs: number;
  /** The background reads that are out at the same time, for each server. */
  concurrency: number;
  /** A read that takes longer than this gives its place to the next one, so slow reads block nothing. */
  slotMs: number;
  /** The longest time that a background read waits for any reason. It then goes at once. */
  maxHoldMs: number;
}

export const REMOTE_READ_GATE_LIMITS: RemoteReadGateLimits = {
  chatHoldMs: 2_000,
  concurrency: 6,
  slotMs: 2_000,
  maxHoldMs: 8_000,
};

/** The longest time that chat reads hold a part of a video that plays. */
const PLAYBACK_HOLD_MS = 1_000;

/** GET routes that can wait, under `/v1/agents/:agentId/`. */
const BACKGROUND_AGENT_GETS =
  /^\/v1\/agents\/[^/]+\/(?:memories|routines|routines\/[^/]+\/runs|skills|analytics|usage)$/u;
/** Fixed GET routes that can wait. */
const BACKGROUND_GETS: ReadonlySet<string> = new Set([
  TEAM_API_ROUTES.analytics,
  TEAM_API_ROUTES.agents.usage,
  TEAM_API_ROUTES.agents.models,
]);
/** WebRTC also uses this list to share identical POST reads while they wait. */
export const BACKGROUND_READ_POST_PATHS: ReadonlySet<string> = new Set([
  AGENT_SPEED_ROUTES.models,
  AGENT_FAST_MODE_ROUTES.models,
  MODEL_VISIBILITY_ROUTES.listing,
  MODEL_STEERING_ROUTES.list,
  AGENT_TASKS_ROUTES.list,
  "/v1/agent-tasks/summary",
  "/v1/agent-tasks/summaries",
  "/v1/agent-threads/branches",
  "/v1/agent-thread-requests/list",
  "/v1/agent-thread-runtime/list",
  "/v1/agent-thread-account/list",
  "/v1/agent-thread-queue/list",
  "/v1/agent-workers/list",
  "/v1/agent-thread-lineage/list",
  "/v1/agent-thread-purpose/list",
  "/v1/agent-thread-placement/machines",
  "/v1/agent-thread-placement/machines-v2",
  "/v1/agent-thread-placement/list",
  "/v1/agent-thread-placement/auto-list",
  "/v1/routine-run-places",
  "/v1/routine-pause-reasons",
  "/v1/routines-once/list",
  "/v1/storage/usage",
  "/v1/storage/channel-files",
  "/v1/storage/disk",
  "/v1/storage/user-files",
  "/v1/admin/browser-profiles",
  "/v1/admin/agents/browser-profile",
  "/v1/admin/browser-proxies",
  "/v1/browser/tab-profiles",
]);
const CHAT_PAGE_GET = /^\/v1\/agents\/[^/]+\/conversation-page$/u;

/** What the gate does with one request. The method is the one that the client sends. */
export function remoteReadPriority(path: string, method: string | undefined, body: unknown): RemoteReadPriority {
  const verb = (method ?? (body === undefined ? "GET" : "POST")).toUpperCase();
  const [pathname = path, query] = path.split("?", 2);
  if (verb === "GET") {
    // A page of one message is the preview of a chat that nobody opened.
    if (CHAT_PAGE_GET.test(pathname))
      return Number(new URLSearchParams(query).get("limit") ?? 50) > 1 ? "chat" : "other";
    return BACKGROUND_GETS.has(pathname) || BACKGROUND_AGENT_GETS.test(pathname) ? "background" : "other";
  }
  if (verb !== "POST") return "other";
  if (pathname === AGENT_TASKS_ROUTES.read) return "chat";
  // A limit of 0 only asks if a thread has older messages.
  if (pathname === AGENT_THREAD_PAGES_ROUTES.readOlder || pathname === MESSAGE_PINS_ROUTES.readThread)
    return isDynamicRecord(body) && isNumber(body.limit) && body.limit > 0 ? "chat" : "other";
  return BACKGROUND_READ_POST_PATHS.has(pathname) ? "background" : "other";
}

interface Waiter {
  /** False after `chatHoldMs`: a chat read no longer holds this read. */
  chatFirst: boolean;
  go: Deferred.Deferred<void>;
  timers: ReturnType<typeof setTimeout>[];
  state: "waiting" | "slot" | "free";
}

interface ServerGate {
  chats: number;
  active: number;
  waiting: Waiter[];
  /** The parts of videos that wait for the chat reads. */
  playback: Set<Deferred.Deferred<void>>;
}

export class RemoteReadGate {
  readonly #limits: RemoteReadGateLimits;
  readonly #servers = new Map<string, ServerGate>();

  constructor(limits: RemoteReadGateLimits = REMOTE_READ_GATE_LIMITS) {
    this.#limits = limits;
  }

  /** Runs one request of a server in its turn. The time that it waits is before `operation` starts. */
  run<A, E, R>(
    serverId: string,
    priority: RemoteReadPriority,
    operation: Effect.Effect<A, E, R>,
    path?: string,
  ): Effect.Effect<A, E, R> {
    if (priority === "other") return operation;
    return Effect.suspend(() => {
      const gate = this.#gate(serverId);
      if (priority === "chat") {
        gate.chats += 1;
        return operation.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              gate.chats -= 1;
              if (gate.chats === 0) this.#releasePlayback(gate);
              this.#pump(serverId, gate);
            }),
          ),
        );
      }
      const waiter: Waiter = { chatFirst: true, go: Deferred.makeUnsafe<void>(), timers: [], state: "waiting" };
      const queuedAt = performance.now();
      const ahead = gate.waiting.length;
      const chatActive = gate.chats > 0;
      gate.waiting.push(waiter);
      // The first timer ends the hold for a chat read, the second one ends each hold.
      waiter.timers.push(
        setTimeout(() => {
          waiter.chatFirst = false;
          this.#pump(serverId, gate);
        }, this.#limits.chatHoldMs),
        setTimeout(() => this.#release(gate, waiter, "free"), this.#limits.maxHoldMs),
      );
      // Model discovery can arrive just before the chat in the same turn. Let the first waiter
      // start the batch next turn. An active chat or a full gate already has a wake-up.
      if (gate.waiting.length === 1 && gate.chats === 0 && gate.active < this.#limits.concurrency)
        waiter.timers.push(setTimeout(() => this.#pump(serverId, gate), 0));
      return Deferred.await(waiter.go).pipe(
        Effect.andThen(() => {
          const queueMs = roundTimingMs(performance.now() - queuedAt);
          if (path && queueMs >= resolveSlowRpcThresholdMs())
            slowCallLogger.warn("Slow remote read queue", {
              serverHash: hashServerId(serverId),
              route: sanitizeTimingRoute(path),
              queueMs,
              ahead,
              chatActive,
            });
          return operation;
        }),
        Effect.ensuring(Effect.sync(() => this.#finish(serverId, gate, waiter))),
      );
    });
  }

  /** Waits for the chat reads of a server that are out now, within a limit. It takes no place of a background read. */
  afterChat(serverId: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const gate = this.#servers.get(serverId);
      if (!gate || gate.chats === 0) return Effect.void;
      const go = Deferred.makeUnsafe<void>();
      gate.playback.add(go);
      return Deferred.await(go).pipe(
        Effect.timeoutOrElse({ duration: PLAYBACK_HOLD_MS, orElse: () => Effect.void }),
        Effect.ensuring(Effect.sync(() => gate.playback.delete(go))),
      );
    });
  }

  #releasePlayback(gate: ServerGate): void {
    for (const go of gate.playback) Deferred.doneUnsafe(go, Effect.void);
  }

  /** Lets each waiting read of a server go, as when the server leaves the list. Its request then fails. */
  forget(serverId: string): void {
    const gate = this.#servers.get(serverId);
    if (!gate) return;
    for (const waiter of [...gate.waiting]) this.#release(gate, waiter, "free");
    this.#releasePlayback(gate);
  }

  clear(): void {
    for (const serverId of [...this.#servers.keys()]) this.forget(serverId);
  }

  #gate(serverId: string): ServerGate {
    const current = this.#servers.get(serverId);
    if (current) return current;
    const created: ServerGate = { chats: 0, active: 0, waiting: [], playback: new Set() };
    this.#servers.set(serverId, created);
    return created;
  }

  #pump(serverId: string, gate: ServerGate): void {
    while (gate.active < this.#limits.concurrency) {
      // The oldest is first, so when it must wait for a chat, each other one must wait too.
      const next = gate.waiting[0];
      if (!next || (gate.chats > 0 && next.chatFirst)) break;
      gate.active += 1;
      this.#release(gate, next, "slot");
      next.timers.push(
        setTimeout(() => {
          this.#leaveSlot(gate, next);
          this.#pump(serverId, gate);
        }, this.#limits.slotMs),
      );
    }
    if (gate.chats === 0 && gate.active === 0 && gate.waiting.length === 0 && this.#servers.get(serverId) === gate)
      this.#servers.delete(serverId);
  }

  #release(gate: ServerGate, waiter: Waiter, state: "slot" | "free"): void {
    const index = gate.waiting.indexOf(waiter);
    if (index < 0) return;
    gate.waiting.splice(index, 1);
    this.#stopTimers(waiter);
    waiter.state = state;
    Deferred.doneUnsafe(waiter.go, Effect.void);
  }

  #finish(serverId: string, gate: ServerGate, waiter: Waiter): void {
    // A caller that stopped while it waited.
    if (waiter.state === "waiting") this.#release(gate, waiter, "free");
    this.#stopTimers(waiter);
    this.#leaveSlot(gate, waiter);
    this.#pump(serverId, gate);
  }

  #leaveSlot(gate: ServerGate, waiter: Waiter): void {
    if (waiter.state !== "slot") return;
    waiter.state = "free";
    gate.active -= 1;
  }

  #stopTimers(waiter: Waiter): void {
    for (const timer of waiter.timers.splice(0)) clearTimeout(timer);
  }
}
