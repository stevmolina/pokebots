// The Shiply links of this host, one for each member, in a file of its own. Each link is encrypted
// by the operating system (`SecretCipher`). The store also holds the id of this computer at Shiply
// and the switch that offers the devices of this computer.

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createOpenBotLogger, registerSecretValues } from "@pokebots/logging";
import { Effect, Schema, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../backend/atomic-json-file";
import { isMissingFileError } from "../backend/file-errors";
import type { SecretCipher } from "./provider-credential-store";

const logger = createOpenBotLogger("shiply-link-store");

const recordSchema = Schema.Struct({
  /** Empty when Shiply refused the link: the person must link again. */
  accessToken: Schema.String,
  refreshToken: Schema.String,
  accessExpiresAt: Schema.Number,
  scope: Schema.String,
  linkId: Schema.String,
  name: Schema.String,
  email: Schema.String,
  reconnectReason: Schema.NullOr(Schema.String),
});
export type ShiplyLinkRecord = typeof recordSchema.Type;

const fileSchema = Schema.Struct({
  version: Schema.Literal(1),
  hostId: Schema.String,
  hostOfferLink: Schema.optional(Schema.String),
  links: Schema.Record(Schema.String, Schema.String),
});
type StoredFile = typeof fileSchema.Type;

export class ShiplyStoreFailed extends Schema.TaggedError<ShiplyStoreFailed>()("ShiplyStoreFailed", {
  cause: Schema.Defect(),
}) {}

export class ShiplyLinkStore {
  readonly #path: string;
  readonly #cipher: SecretCipher;
  readonly #queue = Semaphore.makeUnsafe(1);
  #file: StoredFile = { version: 1, hostId: randomUUID(), links: {} };
  /** A record that this process read or wrote. A link that does not decrypt stays in the file. */
  readonly #records = new Map<string, ShiplyLinkRecord>();

  constructor(path: string, cipher: SecretCipher) {
    this.#path = path;
    this.#cipher = cipher;
  }

  get hostId(): string {
    return this.#file.hostId;
  }

  hostOffer(member: string): boolean {
    const link = this.get(member);
    return !!link?.linkId && link.reconnectReason === null && this.#file.hostOfferLink === link.linkId;
  }

  keys(): string[] {
    return [...this.#records.keys()];
  }

  get(member: string): ShiplyLinkRecord | null {
    return this.#records.get(member) ?? null;
  }

  readonly load = Effect.fn("ShiplyLinkStore.load")(function* (this: ShiplyLinkStore) {
    const source = yield* Effect.tryPromise({
      try: () => readFile(this.#path, "utf8"),
      catch: (cause) => new ShiplyStoreFailed({ cause }),
    }).pipe(
      Effect.catch((failure) => {
        if (!isMissingFileError(failure.cause)) logger.warn("The Shiply link file cannot be read.");
        return Effect.succeed(null);
      }),
    );
    if (source === null) return;
    const file = yield* Effect.try({
      try: () => Schema.decodeUnknownSync(fileSchema)(JSON.parse(source)),
      catch: (cause) => new ShiplyStoreFailed({ cause }),
    }).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!file) {
      logger.warn("The Shiply link file is not valid.");
      return;
    }
    this.#file = file;
    for (const [member, encrypted] of Object.entries(file.links)) {
      try {
        const record = Schema.decodeUnknownSync(recordSchema)(
          JSON.parse(this.#cipher.decrypt(Buffer.from(encrypted, "base64"))),
        );
        registerSecretValues([record.accessToken, record.refreshToken]);
        this.#records.set(member, record);
      } catch {
        logger.warn("One saved Shiply link cannot be decrypted.");
      }
    }
  }).bind(this);

  /** Saves the link of one member, or deletes it with null. */
  set(member: string, record: ShiplyLinkRecord | null) {
    return this.#write(
      (file) => {
        const links = { ...file.links };
        if (record) links[member] = this.#cipher.encrypt(JSON.stringify(record)).toString("base64");
        else delete links[member];
        return { ...file, links };
      },
      () => {
        if (record) this.#records.set(member, record);
        else this.#records.delete(member);
      },
    );
  }

  setHostOffer(member: string, enabled: boolean) {
    return this.#write((file) => ({
      ...file,
      hostOfferLink: enabled ? this.get(member)?.linkId : undefined,
    }));
  }

  #write(change: (file: StoredFile) => StoredFile, committed?: () => void) {
    return Effect.gen({ self: this }, function* () {
      const next = yield* Effect.try({
        try: () => change(this.#file),
        catch: (cause) => new ShiplyStoreFailed({ cause }),
      });
      yield* writeJsonFileAtomically(this.#path, next, { createDirectory: true }).pipe(
        Effect.mapError(({ cause }) => new ShiplyStoreFailed({ cause })),
      );
      this.#file = next;
      committed?.();
    }).pipe(this.#queue.withPermit.bind(this.#queue), Effect.uninterruptible);
  }
}
