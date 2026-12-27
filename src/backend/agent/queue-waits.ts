import type { AgentQueueWait } from "@pokebots/contracts/ipc";
import { Duration, Effect, Exit, Scope } from "effect";

/** The changes of one burst, such as a send and the start of its turn, give one event. */
const COALESCE = Duration.millis(100);
/** A reason can change with no queue change, such as low memory, so waits are read again while one lasts. */
const WHILE_WAITING = Duration.seconds(5);

export interface QueueWaitTrackerOptions {
  read(): AgentQueueWait[];
  /** A wait appeared, changed its state or reason, or ended. */
  changed(): void;
}

/**
 * Says when the waits of the chats changed (`DrainScheduler.queueWaits`). `touch` follows each queue
 * and turn change. With no wait it does no periodic work, and it emits nothing when nothing changed.
 */
export class QueueWaitTracker {
  readonly #options: QueueWaitTrackerOptions;
  readonly #scope = Scope.makeUnsafe();
  #signature = "";
  #touched = false;
  #polling = false;
  #disposed = false;

  constructor(options: QueueWaitTrackerOptions) {
    this.#options = options;
  }

  touch(): void {
    if (this.#touched || this.#disposed) return;
    this.#touched = true;
    this.#later(COALESCE, () => {
      this.#touched = false;
      this.#check();
    });
  }

  dispose(): Effect.Effect<void> {
    this.#disposed = true;
    return Scope.close(this.#scope, Exit.void);
  }

  #check(): void {
    const waits = this.#options.read();
    const signature = waits
      .map(({ agentId, taskId, deliveryId, state, reason }) =>
        JSON.stringify([agentId, taskId, deliveryId, state, reason]),
      )
      .sort()
      .join("\n");
    if (signature !== this.#signature) {
      this.#signature = signature;
      this.#options.changed();
    }
    if (waits.length === 0 || this.#polling) return;
    this.#polling = true;
    this.#later(WHILE_WAITING, () => {
      this.#polling = false;
      this.#check();
    });
  }

  #later(delay: Duration.Duration, run: () => void): void {
    Effect.runFork(
      Effect.sleep(delay).pipe(
        Effect.andThen(Effect.sync(() => (this.#disposed ? undefined : run()))),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
  }
}
