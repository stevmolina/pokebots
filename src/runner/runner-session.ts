/**
 * One provider client that the broker owns, with the events of its turns and its open callbacks.
 *
 * Events: each gets a `seq`. A turn keeps its events from `turn/started` until the host acknowledges
 * them after `turn/completed`, so a new host can build the full turn again. Events of no turn are
 * kept until the host acknowledges them. An event is never dropped without a `not-replayable`
 * message.
 *
 * Callbacks (a tool call, an approval, a question) go `held` -> `delivered` -> answered. The first
 * answer wins.
 */
import type { RunnerBrokerMessage, RunnerCallbackId, RunnerSessionState } from "@pokebots/contracts/runner-protocol";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentClient } from "../backend/agent-client";
import type { AppServerNotification, AppServerRequest, RpcError } from "../backend/protocol";
import { runnerLog } from "./runner-log";

/** The part of `AgentClient` that the broker uses, so each provider client fits. */
export type RunnerClient = Pick<
  AgentClient,
  "provider" | "running" | "start" | "stop" | "request" | "respond" | "respondError" | "on" | "once"
> &
  Pick<AgentClient, "runningBackgroundWork">;

export interface RunnerRingLimits {
  readonly turnBytes: number;
  readonly totalBytes: number;
}

/** The bytes that all sessions keep, shared so that one limit covers the broker. */
export interface RunnerRingUsage {
  bytes: number;
}

export type RunnerSink = (line: string) => void;

/** The only callback that does not wait for a person. */
const TOOL_CALL_METHOD = "item/tool/call";
const TOOL_HOLD_ERROR: RpcError = { code: -32_000, message: "Pokebots restarts. Try again." };

interface Ring {
  readonly threadId: string | null;
  readonly turnId: string | null;
  events: { seq: number; line: string; bytes: number }[];
  bytes: number;
  lastSeq: number;
  completed: boolean;
  replayable: boolean;
}

interface Callback {
  readonly request: AppServerRequest;
  readonly ring: Ring;
  delivered: boolean;
  hold: ReturnType<typeof setTimeout> | null;
}

function ring(threadId: string | null, turnId: string | null): Ring {
  return { threadId, turnId, events: [], bytes: 0, lastSeq: 0, completed: false, replayable: true };
}

function turnOf(params: unknown): { threadId: string; turnId: string | null } | null {
  if (!isDynamicRecord(params) || !isString(params.threadId)) return null;
  const nested = isDynamicRecord(params.turn) ? params.turn.id : undefined;
  const turnId = isString(params.turnId) ? params.turnId : isString(nested) ? nested : null;
  return { threadId: params.threadId, turnId };
}

export class RunnerSession {
  readonly #turns = new Map<string, Ring>();
  readonly #loose = ring(null, null);
  readonly #callbacks = new Map<RunnerCallbackId, Callback>();
  readonly #threads = new Set<string>();
  #seq = 0;
  #sink: RunnerSink | null = null;
  #holding = false;
  #exit: string | null = null;

  constructor(
    readonly id: string,
    readonly client: RunnerClient,
    private readonly options: {
      toolHoldMs: number;
      limits: RunnerRingLimits;
      usage: RunnerRingUsage;
      /** Called after each change that can end the last work of the broker. */
      changed: () => void;
    },
  ) {
    client.on("notification", (notification) => this.#record(notification));
    client.on("request", (request) => this.#open(request));
    client.on("diagnostic", (message) => runnerLog(`${client.provider}: ${message}`));
    client.once("exit", (error) => this.#exited(error));
  }

  get exited(): boolean {
    return this.#exit !== null;
  }

  /** True while a new host still needs something from this session, or the client still works. */
  get busy(): boolean {
    if (this.#turns.size > 0 || this.#callbacks.size > 0) return true;
    return [...this.#threads].some((thread) => (this.client.runningBackgroundWork?.(thread).length ?? 0) > 0);
  }

  state(): RunnerSessionState {
    return {
      session: this.id,
      provider: this.client.provider,
      running: this.client.running,
      lastSeq: this.#seq,
      turns: [...this.#turns.values()].map((turn) => ({
        threadId: turn.threadId ?? "",
        turnId: turn.turnId ?? "",
        completed: turn.completed,
        replayable: turn.replayable,
      })),
    };
  }

  /** Sends the kept events in `seq` order, then the open callbacks. Live messages follow. */
  replay(sink: RunnerSink): void {
    this.#sink = sink;
    this.#holding = false;
    const rings = [this.#loose, ...this.#turns.values()];
    for (const lost of rings.filter((kept) => !kept.replayable)) this.#sendNotReplayable(lost);
    for (const event of rings.flatMap((kept) => kept.events).sort((a, b) => a.seq - b.seq)) sink(event.line);
    this.#send({ type: "replayed", session: this.id, lastSeq: this.#seq });
    if (this.#exit !== null) this.#send({ type: "exit", session: this.id, message: this.#exit });
    for (const callback of this.#callbacks.values()) this.#deliver(callback);
  }

  /** For a session that the current host made: there is nothing to send again. */
  attach(sink: RunnerSink): void {
    this.#sink = sink;
    this.#holding = false;
  }

  /** The host is gone. Its unanswered callbacks wait for the next one. */
  detach(): void {
    this.#sink = null;
    for (const callback of this.#callbacks.values()) {
      callback.delivered = false;
      this.#hold(callback);
    }
  }

  /** The host restarts: it can still answer, but it gets no new callback. */
  holdCallbacks(): void {
    this.#holding = true;
  }

  acknowledge(seq: number): void {
    for (const [key, turn] of this.#turns) {
      // A turn of a client that exited never completes.
      if ((turn.completed || this.exited) && turn.lastSeq <= seq) {
        this.options.usage.bytes -= turn.bytes;
        this.#turns.delete(key);
      }
    }
    const loose = this.#loose;
    loose.events = loose.events.filter((event) => {
      if (event.seq > seq) return true;
      loose.bytes -= event.bytes;
      this.options.usage.bytes -= event.bytes;
      return false;
    });
    if (loose.lastSeq <= seq) loose.replayable = true;
    this.options.changed();
  }

  /** The restart did not happen: the host gets the callbacks that waited. */
  resumeCallbacks(): void {
    if (!this.#sink) return;
    this.#holding = false;
    for (const callback of this.#callbacks.values()) {
      if (!callback.delivered) this.#deliver(callback);
    }
  }

  /** False when another answer came first or the callback ended. */
  answer(id: RunnerCallbackId, reply: { result: unknown } | { error: RpcError }): boolean {
    const callback = this.#callbacks.get(id);
    if (!callback) return false;
    this.#close(id);
    if ("error" in reply) this.client.respondError(id, reply.error);
    else this.client.respond(id, reply.result);
    this.options.changed();
    return true;
  }

  stop(): Promise<void> {
    for (const id of [...this.#callbacks.keys()]) this.#close(id);
    return Effect.runPromise(this.client.stop());
  }

  #record(notification: AppServerNotification): void {
    const { method, params } = notification;
    const turn = turnOf(params);
    if (turn) this.#threads.add(turn.threadId);
    if (turn?.turnId && method === "turn/started") {
      this.#turns.set(JSON.stringify([turn.threadId, turn.turnId]), ring(turn.threadId, turn.turnId));
    }
    const kept = this.#ringOf(turn);
    this.#seq += 1;
    const line = JSON.stringify({
      type: "event",
      session: this.id,
      seq: this.#seq,
      at: Date.now(),
      body: { method, params },
    } satisfies RunnerBrokerMessage);
    this.#keep(kept, this.#seq, line);
    this.#sink?.(line);
    if (method !== "turn/completed" || kept === this.#loose) return;
    kept.completed = true;
    for (const [id, callback] of this.#callbacks) {
      if (callback.ring === kept) this.#close(id);
    }
    this.options.changed();
  }

  /** An event that names no turn belongs to the one open turn of its thread. */
  #ringOf(turn: { threadId: string; turnId: string | null } | null): Ring {
    if (!turn) return this.#loose;
    if (turn.turnId) return this.#turns.get(JSON.stringify([turn.threadId, turn.turnId])) ?? this.#loose;
    const open = [...this.#turns.values()].filter((kept) => kept.threadId === turn.threadId && !kept.completed);
    return open.length === 1 && open[0] ? open[0] : this.#loose;
  }

  #keep(kept: Ring, seq: number, line: string): void {
    kept.lastSeq = seq;
    if (!kept.replayable) return;
    const bytes = Buffer.byteLength(line);
    const { limits, usage } = this.options;
    if (kept.bytes + bytes > limits.turnBytes || usage.bytes + bytes > limits.totalBytes) {
      usage.bytes -= kept.bytes;
      kept.events = [];
      kept.bytes = 0;
      kept.replayable = false;
      runnerLog(`A turn of ${this.client.provider} passed the size limit and cannot be sent again.`);
      this.#sendNotReplayable(kept);
      return;
    }
    kept.events.push({ seq, line, bytes });
    kept.bytes += bytes;
    usage.bytes += bytes;
  }

  #sendNotReplayable(kept: Ring): void {
    this.#send({ type: "not-replayable", session: this.id, threadId: kept.threadId, turnId: kept.turnId });
  }

  #open(request: AppServerRequest): void {
    const callback: Callback = {
      request,
      ring: this.#ringOf(turnOf(request.params)),
      delivered: false,
      hold: null,
    };
    this.#callbacks.set(request.id, callback);
    if (this.#sink && !this.#holding) this.#deliver(callback);
    else this.#hold(callback);
  }

  #deliver(callback: Callback): void {
    if (callback.hold) clearTimeout(callback.hold);
    callback.hold = null;
    callback.delivered = true;
    const { id, method, params } = callback.request;
    this.#send({ type: "callback", session: this.id, callback: id, method, params });
  }

  /** A tool call gets an error when no host comes in time. A question waits for the lease. */
  #hold(callback: Callback): void {
    const { id, method } = callback.request;
    if (method !== TOOL_CALL_METHOD || callback.hold) return;
    callback.hold = setTimeout(() => this.answer(id, { error: TOOL_HOLD_ERROR }), this.options.toolHoldMs);
  }

  #close(id: RunnerCallbackId): void {
    const callback = this.#callbacks.get(id);
    if (callback?.hold) clearTimeout(callback.hold);
    this.#callbacks.delete(id);
  }

  #exited(error: Error): void {
    this.#exit = error.message;
    for (const id of [...this.#callbacks.keys()]) this.#close(id);
    this.#send({ type: "exit", session: this.id, message: error.message });
    this.options.changed();
  }

  #send(message: RunnerBrokerMessage): void {
    this.#sink?.(JSON.stringify(message));
  }
}
