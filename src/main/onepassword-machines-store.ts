// The joined servers that this computer set up with 1Password, and the automatic switch. The file
// holds no secret: each token goes from the 1Password CLI to its server and is not kept here.

import { readFile } from "node:fs/promises";
import { Effect, Result, Semaphore } from "effect";
import { z } from "zod";
import { parseStoredJson, writeJsonFileAtomically } from "../backend/atomic-json-file";
import { OnePasswordOperationError, onePasswordCall, onePasswordDecode } from "./onepassword-effects";

const machineRecordSchema = z.object({
  /** The service account name, such as "Pokebots on Studio", as the user finds it on 1Password.com. */
  serviceAccountName: z.string().min(1).max(256),
  createdAt: z.number(),
  /** The user removed the machine. Automatic setup does not make a new service account for it. */
  removed: z.boolean(),
});

export type OnePasswordMachineRecord = z.infer<typeof machineRecordSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  automatic: z.boolean(),
  machines: z.record(z.string().min(1).max(256), machineRecordSchema),
});

type MachinesFile = z.infer<typeof fileSchema>;

/** A few hundred servers fit in far less; a larger file is not one that this app wrote. */
const MAX_FILE_BYTES = 1024 * 1024;

const EMPTY: MachinesFile = { version: 1, automatic: true, machines: {} };

/**
 * Reads and writes the machine records. Writes run one at a time. A file that cannot be read is
 * reported by `load`, and the records start empty: the next write replaces it.
 */
export class OnePasswordMachinesStore {
  readonly #path: string;
  #file: MachinesFile = EMPTY;
  readonly #queue = Semaphore.makeUnsafe(1);

  constructor(path: string) {
    this.#path = path;
  }

  /** Reads the file. Returns the error when the file is there but cannot be read. */
  load(): Effect.Effect<Error | null> {
    return Effect.gen({ self: this }, function* () {
      const result = yield* Effect.result(this.#read());
      if (Result.isFailure(result)) {
        this.#file = EMPTY;
        const cause = result.failure.cause;
        return cause instanceof Error ? cause : new Error("The 1Password machines file is unreadable.");
      }
      this.#file = result.success ?? EMPTY;
      return null;
    });
  }

  automatic(): boolean {
    return this.#file.automatic;
  }

  record(serverId: string): OnePasswordMachineRecord | null {
    return Object.hasOwn(this.#file.machines, serverId) ? (this.#file.machines[serverId] ?? null) : null;
  }

  setAutomatic(automatic: boolean): Effect.Effect<void, OnePasswordOperationError> {
    return this.#change((file) => ({ ...file, automatic }));
  }

  /** Records a new service account for the server. A removed machine that is set up again is not removed. */
  setRecord(serverId: string, record: OnePasswordMachineRecord): Effect.Effect<void, OnePasswordOperationError> {
    return this.#change((file) => ({ ...file, machines: { ...file.machines, [serverId]: record } }));
  }

  /** Marks the server's machine as removed. A server with no record gets one, so it is not set up again. */
  markRemoved(
    serverId: string,
    serviceAccountName: string,
    now: number,
  ): Effect.Effect<void, OnePasswordOperationError> {
    return this.#change((file) => {
      const current = Object.hasOwn(file.machines, serverId) ? file.machines[serverId] : undefined;
      const record = current ? { ...current, removed: true } : { serviceAccountName, createdAt: now, removed: true };
      return { ...file, machines: { ...file.machines, [serverId]: record } };
    });
  }

  #change(update: (file: MachinesFile) => MachinesFile): Effect.Effect<void, OnePasswordOperationError> {
    return this.#queue
      .withPermit(
        Effect.gen({ self: this }, function* () {
          const next = update(this.#file);
          yield* writeJsonFileAtomically(this.#path, next, { createDirectory: true }).pipe(
            Effect.mapError(({ cause }) => new OnePasswordOperationError({ cause })),
          );
          this.#file = next;
        }),
      )
      .pipe(Effect.uninterruptible);
  }

  readonly #read = Effect.fn("OnePasswordMachinesStore.read")(function* (
    this: OnePasswordMachinesStore,
  ): Effect.fn.Return<MachinesFile | null, OnePasswordOperationError> {
    const source = yield* onePasswordCall(() => readFile(this.#path, "utf8")).pipe(
      Effect.catch(({ cause }) =>
        cause instanceof Error && "code" in cause && cause.code === "ENOENT"
          ? Effect.succeed(null)
          : Effect.fail(new OnePasswordOperationError({ cause })),
      ),
    );
    if (source === null) return null;
    if (source.length > MAX_FILE_BYTES)
      return yield* new OnePasswordOperationError({ cause: new Error("The 1Password machines file is too large.") });
    return yield* onePasswordDecode(() => parseStoredJson(this.#path, source, (value) => fileSchema.parse(value)));
  });
}
