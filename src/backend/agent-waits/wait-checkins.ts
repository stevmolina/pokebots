/**
 * The check-ins of open waits: the host looks at the job of a wait by itself, so a job that died does not
 * leave the wait open for ever. A healthy job costs no turn. The state is in the rows of `agent_waits`, so
 * the first pass after any start (an update, a crash, a reboot) sees each job that ended with the app.
 *
 * It never imports the agent service facade.
 */

import { redactText } from "@pokebots/logging";
import { Effect } from "effect";
import type { MailboxStore } from "../mailbox-store";
import type { AgentWaitCheck, AgentWaitCheckState, AgentWaitStore } from "./agent-wait-store";
import { WAIT_CHECK_RUN_PREFIX } from "./agent-waits";
import { type JobState, jobState, logSize } from "./job-process";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface WaitCheckTimes {
  /** The check-ins after the wait opened. */
  stepsMs: readonly number[];
  /** The time between two check-ins after the last step. */
  everyMs: number;
  /** The first check-in of a wait with no job that the host can check: each one costs a turn. */
  uncheckedFromMs: number;
  /** How long an ended job has to wake the agent itself. */
  graceMs: number;
  /** How often the host looks at the jobs. */
  passMs: number;
  /** A job holds an automatic update at most this long after its wait opened. */
  holdUpdateMs: number;
}

const WAIT_CHECK_TIMES: WaitCheckTimes = {
  stepsMs: [3 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 4 * HOUR],
  everyMs: 2 * HOUR,
  uncheckedFromMs: 30 * MINUTE,
  graceMs: 2 * MINUTE,
  passMs: 30_000,
  holdUpdateMs: 12 * HOUR,
};

/** `event`: the host cannot check the event, so the agent does. */
type WakeReason = "ended" | "stalled" | "event";

interface WaitWake {
  agentId: string;
  /** The side thread that waits. Null for the agent's own chat. */
  taskId: string | null;
  runId: string;
  /** What the agent waits for, in its own words. */
  title: string;
  text: string;
  /** The same key gives the same delivery. */
  idempotencyKey: string;
}

export interface WaitCheckinsOptions {
  store: AgentWaitStore;
  mailbox: MailboxStore;
  times?: Partial<WaitCheckTimes>;
  now?: () => number;
  /** Queues a run that wakes the agent, and gives the id of its delivery. */
  wake(wake: WaitWake): Effect.Effect<string, { readonly cause: unknown }>;
  /** Whether this computer still has the agent. */
  knowsAgent(agentId: string): boolean;
  changed(agentId: string): void;
  failed(error: unknown, agentId?: string): void;
}

interface Reading {
  job: JobState;
  logSize: number | null;
}

export class WaitCheckins {
  readonly #options: WaitCheckinsOptions;
  readonly #times: WaitCheckTimes;
  readonly #now: () => number;
  /** The last state of each job. A job with no reading yet counts as alive. */
  #readings = new Map<string, Reading>();
  #timer: NodeJS.Timeout | null = null;
  #passing = false;

  constructor(options: WaitCheckinsOptions) {
    this.#options = options;
    this.#times = { ...WAIT_CHECK_TIMES, ...options.times };
    this.#now = options.now ?? Date.now;
  }

  /** Looks at once: a job can have ended with the previous run of the app. */
  start(): void {
    if (this.#timer) return;
    const pass = () => void Effect.runPromise(this.pass());
    this.#timer = setInterval(pass, this.#times.passMs);
    this.#timer.unref();
    pass();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /**
   * Whether a job of this computer still runs for a wait, so an automatic update waits for it. Not a job
   * whose log stopped, and not for ever: a job that never ends must not keep the app on an old version.
   */
  hasLiveJob(): boolean {
    return this.#options.store
      .checks()
      .some(
        (check) =>
          check.job !== null &&
          check.finding !== "ended" &&
          check.finding !== "stalled" &&
          (this.#readings.get(check.wait.id)?.job ?? "alive") === "alive" &&
          this.#now() - Date.parse(check.wait.createdAt) < this.#times.holdUpdateMs,
      );
  }

  /** One look at each open wait. It never fails: the next pass tries again. */
  readonly pass = Effect.fn("WaitCheckins.pass")(function* (this: WaitCheckins) {
    if (this.#passing) return;
    this.#passing = true;
    yield* Effect.gen({ self: this }, function* () {
      const readings = new Map<string, Reading>();
      for (const { wait, job, finding } of this.#options.store.checks()) {
        if (!job || finding === "ended") continue;
        const state = yield* jobState(job);
        const size = state === "alive" && job.logPath ? yield* logSize(job.logPath) : null;
        readings.set(wait.id, { job: state, logSize: size });
      }
      this.#readings = readings;
      // Read again and decide with no pause between: a script can wake a wait while the jobs are read.
      yield* Effect.sync(() => this.#decide(readings));
      yield* this.#sendWakes();
    }).pipe(
      Effect.catchDefect((error) => Effect.sync(() => this.#options.failed(error))),
      Effect.ensuring(
        Effect.sync(() => {
          this.#passing = false;
        }),
      ),
    );
  }).bind(this);

  #decide(readings: ReadonlyMap<string, Reading>): void {
    const now = this.#now();
    // The waits of one chat that need the agent in one pass wake it once.
    const batches = new Map<string, string>();
    for (const check of this.#options.store.checks()) {
      if (check.checkKey || !this.#options.knowsAgent(check.wait.agentId)) continue;
      // The agent works on the request now, or a run already wakes it.
      if (this.#isPending(check.wait.requestMessageId) || this.#isPending(check.wait.wakeDeliveryId)) continue;
      const { state, wake } = this.#next(check, readings.get(check.wait.id), now);
      if (wake) {
        const chat = `${check.wait.agentId}\u0000${this.#taskId(check) ?? ""}`;
        const batch = batches.get(chat) ?? crypto.randomUUID();
        batches.set(chat, batch);
        state.checkKey = `${wake}:${batch}`;
      }
      if (changed(check, state)) this.#options.store.saveCheck(check.wait.id, state);
    }
  }

  /** The state of a wait after this look, and why the agent must look too. */
  #next(
    check: AgentWaitCheck,
    reading: Reading | undefined,
    now: number,
  ): { state: AgentWaitCheckState; wake: WakeReason | null } {
    const { logSize, endedAt, finding, nextCheckAt, checkedAt } = check;
    const state: AgentWaitCheckState = { logSize, endedAt, finding, nextCheckAt, checkedAt, checkKey: null };
    const at = new Date(now).toISOString();
    const checkable = reading !== undefined && reading.job !== "unknown";
    const due = now >= Date.parse(nextCheckAt ?? this.#pointAfter(check, 0, checkable));
    const checked = (stillCheckable: boolean) => {
      state.checkedAt = at;
      state.nextCheckAt = this.#pointAfter(check, now, stillCheckable);
    };
    if (reading?.job === "ended") {
      if (finding === "woken") {
        // The job ended and its own wake came: the agent has the news.
        state.finding = "ended";
        checked(false);
        return { state, wake: null };
      }
      state.endedAt = endedAt ?? at;
      if (now - Date.parse(state.endedAt) < this.#times.graceMs) return { state, wake: null };
      state.finding = "ended";
      checked(false);
      return { state, wake: "ended" };
    }
    if (reading?.job === "alive") {
      state.endedAt = null;
      if (!due) return { state, wake: null };
      checked(true);
      state.logSize = reading.logSize;
      // The first check-in has nothing to compare with.
      if (logSize === null || reading.logSize === null) return { state, wake: null };
      const stalled = reading.logSize === logSize;
      state.finding = stalled ? "stalled" : null;
      return { state, wake: stalled && finding !== "stalled" ? "stalled" : null };
    }
    if (!due) return { state, wake: null };
    if (now < Date.parse(check.wait.createdAt) + this.#times.uncheckedFromMs) {
      state.nextCheckAt = this.#pointAfter(check, now, false);
      return { state, wake: null };
    }
    const recent = this.#wokenByOther(check, now);
    checked(false);
    return { state, wake: recent ? null : "event" };
  }

  /** The times after `createdAt` of the check-ins, up to the first one after `now`. */
  #points(check: AgentWaitCheck, now: number): number[] {
    const opened = Date.parse(check.wait.createdAt);
    const points = [opened, ...this.#times.stepsMs.map((step) => opened + step)];
    const last = points.at(-1) ?? opened;
    if (now >= last) {
      const passed = Math.floor((now - last) / this.#times.everyMs);
      if (passed > 0) points.push(last + passed * this.#times.everyMs);
      points.push(last + (passed + 1) * this.#times.everyMs);
    }
    return points;
  }

  #pointAfter(check: AgentWaitCheck, now: number, checkable: boolean): string {
    const opened = Date.parse(check.wait.createdAt);
    const first = opened + (checkable ? 1 : this.#times.uncheckedFromMs);
    const point = this.#points(check, now).find((time) => time > now && time >= first);
    return new Date(point ?? now + this.#times.everyMs).toISOString();
  }

  /** Whether another run woke the wait in this interval, so the agent looked at it already. */
  #wokenByOther(check: AgentWaitCheck, now: number): boolean {
    const { wokenAt } = check.wait;
    if (!wokenAt || wokenAt === check.checkedAt) return false;
    const passed = this.#points(check, now).filter((time) => time <= now);
    return Date.parse(wokenAt) > (passed.at(-2) ?? 0);
  }

  /** Queues each decided wake. The key is in the rows first, so a crash here repeats no wake and loses none. */
  readonly #sendWakes = Effect.fn("WaitCheckins.sendWakes")(function* (this: WaitCheckins) {
    const batches = new Map<string, AgentWaitCheck[]>();
    for (const check of this.#options.store.checks()) {
      const batch = check.checkKey?.split(":")[1];
      if (batch) batches.set(batch, [...(batches.get(batch) ?? []), check]);
    }
    for (const [batch, checks] of batches) {
      const [first] = checks;
      if (!first) continue;
      const { agentId, note } = first.wait;
      yield* this.#options
        .wake({
          agentId,
          taskId: this.#taskId(first),
          runId: `${WAIT_CHECK_RUN_PREFIX}${batch}`,
          title: note,
          text: checks.map(checkText).join("\n\n"),
          idempotencyKey: `wait-check:${batch}`,
        })
        .pipe(
          Effect.tap((deliveryId) =>
            Effect.sync(() => {
              this.#options.store.wokenByCheck(checks, deliveryId);
              this.#options.changed(agentId);
            }),
          ),
          Effect.catch((failure) => Effect.sync(() => this.#options.failed(failure.cause, agentId))),
          Effect.catchDefect((error) => Effect.sync(() => this.#options.failed(error, agentId))),
        );
    }
  });

  #taskId(check: AgentWaitCheck): string | null {
    return this.#options.mailbox.getDelivery(check.wait.requestMessageId)
      ? this.#options.mailbox.taskIdForDelivery(check.wait.requestMessageId)
      : null;
  }

  #isPending(deliveryId: string | null): boolean {
    const status = deliveryId ? this.#options.mailbox.getDelivery(deliveryId)?.delivery.status : undefined;
    return status === "queued" || status === "starting" || status === "running";
  }
}

function changed(before: AgentWaitCheckState, after: AgentWaitCheckState): boolean {
  return (
    before.logSize !== after.logSize ||
    before.endedAt !== after.endedAt ||
    before.finding !== after.finding ||
    before.nextCheckAt !== after.nextCheckAt ||
    before.checkedAt !== after.checkedAt ||
    before.checkKey !== after.checkKey
  );
}

function checkText({ wait, job, endedAt, checkKey }: AgentWaitCheck): string {
  const log = job?.logPath ? ` Its log: ${redactText(job.logPath)}` : "";
  const found = checkKey?.startsWith("ended:")
    ? `Its job (pid ${job?.pid}) is not running any more, and it did not wake you. Pokebots saw that at ${endedAt}. It can have finished, failed, or stopped when the computer or Pokebots restarted.${log}`
    : checkKey?.startsWith("stalled:")
      ? `Its job (pid ${job?.pid}) still runs, but its log did not grow since the check before. It can hang.${log}`
      : "Pokebots cannot check this event itself, and nothing woke this wait. Check the event now.";
  return `Wait ${wait.id}, open since ${wait.createdAt}: ${found}`;
}
