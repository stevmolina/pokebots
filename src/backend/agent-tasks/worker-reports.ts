import { latestTurnAnswer } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { isNoUpdateAnswer } from "../agent/routine-quiet-runs";
import type { AgentThreadRecord } from "../agent-threads/agent-thread-store";
import { type DeliveryContext, interruptedByRestart, type MailboxStore } from "../mailbox-store";
import type { PokebotsDatabase } from "../pokebots-database";
import type { AgentTasks } from "./agent-tasks";

const logger = createPokebotsLogger("worker-reports");

/** Only a recent turn is reported late, so an upgrade does not wake a chat for work of an earlier day. */
const LATE_REPORT_MS = 24 * 60 * 60_000;
/** Turns that end together are checked together, after the end of each one is stored. */
const CHECK_DELAY_MS = 1_000;

export interface WorkerReportsOptions {
  database: PokebotsDatabase;
  mailbox: MailboxStore;
  tasks: AgentTasks;
  /** Background work of a turn that ended: its own end sends the result. */
  worksInBackground(agentId: string, threadId: string): boolean;
  /** Writes the result where the live turn end writes it, with the same id. `laterTurnId` as there. */
  send(request: DeliveryContext, turnId: string, text: string, later: boolean): Effect.Effect<void, unknown>;
}

/**
 * Finds the results that the end of a worker's turn did not give to the chat that asked: the host stopped
 * between the two, the write failed, or work that the turn waited for ended with no more turn. It reads
 * only the last turn of each open internal thread that was active in the last day, and the result has the
 * id that the turn end gives it, so the two never make two results.
 *
 * It never imports the agent service facade.
 */
export class WorkerReports {
  readonly #options: WorkerReportsOptions;
  /** The turns that need no more check in this run of the host. */
  readonly #settled = new Set<string>();
  /** Until the provider history is read, a turn that the host did not see end can miss its answer. */
  #historyRead = false;
  #timer: NodeJS.Timeout | null = null;

  constructor(options: WorkerReportsOptions) {
    this.#options = options;
  }

  historyRead(): Effect.Effect<void> {
    this.#historyRead = true;
    return this.check();
  }

  /** Something that a result can wait for ended. */
  checkSoon(): void {
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      Effect.runFork(this.check());
    }, CHECK_DELAY_MS);
    this.#timer.unref?.();
  }

  dispose(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A failed check changes nothing: the next one reads the same turns again. */
  check(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const since = new Date(Date.now() - LATE_REPORT_MS).toISOString();
      const workers = yield* Effect.try(() => this.#options.tasks.idleWorkers(since));
      for (const worker of workers) {
        const missed = yield* Effect.try(() => this.#missed(worker, since));
        if (!missed) continue;
        yield* this.#options.send(missed.request, missed.turnId, missed.text, missed.later);
        this.#settled.add(missed.turnId);
        logger.info("Sent the missed result of a worker.", { agentId: worker.agentId, turnId: missed.turnId });
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => logger.warn("Could not check the results of the workers.", toLogValue(cause))),
      ),
    );
  }

  #missed(worker: AgentThreadRecord, since: string) {
    const { database, mailbox, tasks } = this.#options;
    const turn = database.readLastTurn(worker.threadId);
    // A turn that a crash cut gets its end time at the next start, so the start time tells its age.
    if (!turn || turn.running || turn.startedAt < since || this.#settled.has(turn.turnId)) return null;
    if (this.#options.worksInBackground(worker.agentId, worker.threadId)) return null;
    const opening = mailbox.openingDelivery(worker.taskId);
    if (!opening || !tasks.awaitsResult(opening)) return null;
    const { turnId } = turn;
    const deliveries = mailbox.allDeliveriesOfTurn(worker.agentId, turnId);
    const reportedAt = mailbox.lastResultAt(opening);
    // Also a result that woke nobody: it is in the chat only.
    const shown = (id: string) => tasks.showsLaunchResult(opening, id);
    const later = reportedAt !== null || shown(turnId) || tasks.showsLaunchResult(opening);
    if (later && ((reportedAt !== null && reportedAt >= turn.startedAt) || shown(turnId))) return null;
    let awaited = true;
    if (later) {
      // Nothing stored tells what the end of a turn of the provider's own decided, so it is not read again.
      if (deliveries.length === 0) return null;
      const owed = tasks.requestToAnswer(worker.taskId, turnId, deliveries);
      if (!owed) return null;
      awaited = owed.awaited;
    } else {
      // The end of the turn sends no answer back into the chain that this same agent started.
      const origin = opening.agentTaskRequest ? null : mailbox.chainOriginAgentId(opening.delivery.messageId);
      if (origin === worker.agentId || tasks.toldOwner(opening, turnId, deliveries)) return null;
    }
    const ends = deliveries.map(({ delivery }) => delivery);
    // A person stopped the turn.
    if (ends.some((end) => end.status === "cancelled" || (end.status === "interrupted" && !interruptedByRestart(end))))
      return null;
    const result = (text: string) => ({ request: opening, turnId, text, later });
    if (ends.some(({ status }) => status === "interrupted")) return result(sourceText("status.agent.agentTaskStopped"));
    const failed = ends.find(({ status }) => status === "failed");
    if (failed) return result(failed.error ?? sourceText("status.agent.agentTaskFailed"));
    const answer =
      latestTurnAnswer(database.readTurnAssistantMessages(worker.agentId, turnId), turnId)?.text ??
      ends.find(({ error }) => error !== null)?.error;
    if (answer && (awaited || !isNoUpdateAnswer(answer))) return result(answer);
    // The turn passed the work on, and the answer to that starts one more turn.
    if (!awaited || !this.#historyRead || mailbox.hasRequestFromTurn(worker.agentId, turnId)) return null;
    return result(sourceText("status.agent.agentTaskNoResult"));
  }
}
