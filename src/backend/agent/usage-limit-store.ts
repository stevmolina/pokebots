import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Schema, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../atomic-json-file";
import { readVersionedJsonFile, type VersionedJsonFormat } from "../versioned-json-store";

const logger = createPokebotsLogger("usage-limit");

/** A plan limit that names its reset: the provider account and model that the plan refused. */
export interface PersistedLimit {
  readonly provider: string;
  readonly accountId: string | null;
  readonly model: string;
  /** Epoch seconds. */
  readonly resetsAt: number;
}

/** Where the limit gate keeps its limits, so that a restart does not forget them. */
export interface UsageLimitStorage {
  load(): Effect.Effect<readonly PersistedLimit[]>;
  save(limits: readonly PersistedLimit[]): Effect.Effect<void>;
}

const StoredUsageLimits = Schema.Struct({
  version: Schema.Literal(1),
  limits: Schema.Array(
    Schema.Struct({
      provider: Schema.String,
      accountId: Schema.NullOr(Schema.String),
      model: Schema.String,
      resetsAt: Schema.Number,
    }),
  ),
});
type StoredUsageLimits = typeof StoredUsageLimits.Type;
const USAGE_LIMITS_FORMAT: VersionedJsonFormat<StoredUsageLimits> = {
  current: 1,
  releases: { 1: Schema.decodeUnknownSync(StoredUsageLimits) },
};

/**
 * The file of the plan limits that name a reset. It is an aid, not data: a missing or damaged file
 * loads no limits, and the first refused turn closes the gate again, as before the file existed.
 */
export class UsageLimitFile implements UsageLimitStorage {
  readonly #path: string;
  #writePath: string;
  readonly #writes = Semaphore.makeUnsafe(1);

  constructor(path: string) {
    this.#path = path;
    this.#writePath = path;
  }

  load(): Effect.Effect<readonly PersistedLimit[]> {
    return readVersionedJsonFile(this.#path, USAGE_LIMITS_FORMAT).pipe(
      Effect.map((loaded) => {
        this.#writePath = loaded.writePath;
        return loaded.value?.limits ?? [];
      }),
      Effect.catch(() => Effect.sync(() => logger.warn("Could not read the saved usage limits.")).pipe(Effect.as([]))),
    );
  }

  save(limits: readonly PersistedLimit[]): Effect.Effect<void> {
    return this.#writes
      .withPermit(
        Effect.suspend(() =>
          writeJsonFileAtomically(this.#writePath, { version: 1, limits: [...limits] }, { createDirectory: true }),
        ),
      )
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() => logger.warn("Could not save the usage limits.", { error: failure.cause })),
        ),
      );
  }
}
