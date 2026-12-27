import { playableMediaKind } from "@pokebots/contracts/attachment-files";
import { Deferred, Effect, Result, Semaphore } from "effect";
import { runCauseEffect } from "../backend/effect-boundary";
import { byteRange } from "./file-response";
import { RemoteRequestError } from "./remote-server-errors";
import { RemoteWorkflowError } from "./remote-service-effects";

// Plays a video or an audio file of a joined server while it arrives (`attachment-ranges-v1`).
//
// Before, the first byte range that a player asked for waited for the whole file: 20 MB took about four
// seconds on a good connection and half a minute on a slow one, and a chat read could time out behind it.
//
// The player gets a stream that reads parts of 128 KB. It reads two parts ahead, and up to eight while
// the parts come fast, so a seek is short and the parts never fill a slow connection for long.
// A player that stops reading, such as a paused one or one that left the page, starts no more parts.
// A chat read goes before the next part, and a poster of the same server waits for a player that waits.
//
// The parts stay in memory only, within a byte budget and a time limit, for a seek back and a replay. The
// rules of `remote-attachment-cache.ts` apply: a removed server must not leave its files behind, and a part
// that started before `forget` or `clear` is not kept after it.

export const MEDIA_PART_BYTES = 128 * 1024;
const CACHE_BYTES = 64 * 1024 * 1024;
const CACHE_TTL_MS = 60 * 60_000;
const MIN_AHEAD = 2;
const MAX_AHEAD = 8;
/** All players of one server together. */
const PARTS_PER_SERVER = 8;
/** A part that takes longer than this fills the connection, so fewer parts go at once. */
const FAST_PART_MS = 500;
/** A poster waits for a player at most this long. */
const POSTER_HOLD = "2 seconds";

/** One part of a file, with the size and the type of the whole file. */
export interface RemoteMediaPart {
  size: number;
  mimeType: string;
  bytes: Uint8Array;
}

export interface RemoteMediaStreamsOptions {
  read: (
    serverId: string,
    attachmentId: string,
    start: number,
    length: number,
  ) => Effect.Effect<RemoteMediaPart, RemoteWorkflowError>;
  /** Waits for the chat reads of the server that are out now. */
  afterChat: (serverId: string) => Effect.Effect<void>;
  now?: () => number;
}

interface MediaFile {
  key: string;
  serverId: string;
  attachmentId: string;
}
interface KeptPart {
  serverId: string;
  part: RemoteMediaPart;
  storedAt: number;
}
interface PendingPart {
  serverId: string;
  /** The players that wait for the part. With none, a part that did not start yet is not read. */
  readers: Set<symbol>;
  done: Deferred.Deferred<RemoteMediaPart, RemoteWorkflowError>;
}

export class RemoteMediaStreams {
  readonly #options: RemoteMediaStreamsOptions;
  readonly #now: () => number;
  // The first entry is the least recently used.
  readonly #kept = new Map<string, KeptPart>();
  readonly #pending = new Map<string, PendingPart>();
  readonly #permits = new Map<string, Semaphore.Semaphore>();
  /** The players that wait for a part now, for each server. */
  readonly #hungry = new Map<string, { count: number; fed: Deferred.Deferred<void> }>();
  /** The parts that a player reads ahead, as the connection of each server showed before. */
  readonly #ahead = new Map<string, number>();
  /** Grows at each `forget` and `clear`. A player that started before it gets nothing more. */
  readonly #generations = new Map<string, number>();
  #generation = 0;
  #bytes = 0;

  constructor(options: RemoteMediaStreamsOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Answers one `Range` request of a player, after the first part of it. Null for a file that no player
   * plays: the caller then sends the whole file, as for a host without parts.
   */
  readonly response = Effect.fn("RemoteMedia.response")(function* (
    this: RemoteMediaStreams,
    serverId: string,
    attachmentId: string,
    range: string,
    headers: (mimeType: string) => Record<string, string>,
  ): Effect.fn.Return<Response | null, RemoteWorkflowError> {
    const file: MediaFile = { key: JSON.stringify([serverId, attachmentId]), serverId, attachmentId };
    const reader = Symbol("player");
    // The size of the file comes with any part, and usually this one is the first that the player gets.
    const asked = Number(/^bytes=(\d+)-/u.exec(range)?.[1] ?? 0);
    const generation = this.#generationOf(serverId);
    // The start of a file, with the next part at the same time: a short clip then needs one wait less. A file
    // of one part has no next part, and its error has no reader.
    if (asked === 0) {
      this.#start(file, 0, reader);
      this.#start(file, 1, reader);
    }
    const first = yield* Effect.result(
      this.#whileHungry(serverId, this.#part(file, Math.floor(asked / MEDIA_PART_BYTES), reader)),
    );
    if (Result.isFailure(first)) {
      const { cause } = first.failure;
      // The range starts after the end of the file.
      if (cause instanceof RemoteRequestError && cause.status === 416)
        return new Response(null, { status: 416, headers: headers("application/octet-stream") });
      return yield* first.failure;
    }
    const { size, mimeType } = first.success;
    if (playableMediaKind(mimeType) === null) return null;
    const base = { ...headers(mimeType), "Content-Type": mimeType, "Accept-Ranges": "bytes" };
    const requested = byteRange(range, size);
    if (requested === "unsatisfiable")
      return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
    const { start, end } = requested ?? { start: 0, end: size - 1 };
    return new Response(this.#stream(file, reader, { start, end, size, generation }), {
      status: requested ? 206 : 200,
      headers: {
        ...base,
        "Content-Length": String(end + 1 - start),
        ...(requested ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
      },
    });
  });

  /** Waits while a player of the server waits for a part, within a limit. */
  whenFed(serverId: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const hungry = this.#hungry.get(serverId);
      if (!hungry) return Effect.void;
      return Deferred.await(hungry.fed).pipe(
        Effect.timeoutOrElse({ duration: POSTER_HOLD, orElse: () => Effect.void }),
      );
    });
  }

  forget(serverId: string): void {
    this.#generations.set(serverId, (this.#generations.get(serverId) ?? 0) + 1);
    for (const [key, kept] of this.#kept) if (kept.serverId === serverId) this.#drop(key, kept);
    for (const [key, pending] of this.#pending) if (pending.serverId === serverId) this.#pending.delete(key);
  }

  clear(): void {
    this.#generation += 1;
    this.#kept.clear();
    this.#pending.clear();
    this.#bytes = 0;
  }

  #generationOf(serverId: string): number {
    return this.#generation + (this.#generations.get(serverId) ?? 0);
  }

  #stream(
    file: MediaFile,
    reader: symbol,
    { start, end, size, generation }: { start: number; end: number; size: number; generation: number },
  ): ReadableStream<Uint8Array> {
    let position = start;
    const last = Math.floor(end / MEDIA_PART_BYTES);
    const next = Effect.fn("RemoteMedia.next")(
      { self: this },
      function* (this: RemoteMediaStreams, controller: ReadableStreamDefaultController<Uint8Array>) {
        const ended = Effect.suspend(() =>
          this.#generationOf(file.serverId) === generation
            ? Effect.void
            : Effect.fail(new RemoteWorkflowError({ cause: new Error("The server or the account left.") })),
        );
        yield* ended;
        const index = Math.floor(position / MEDIA_PART_BYTES);
        const ahead = this.#ahead.get(file.serverId) ?? MIN_AHEAD;
        for (let other = index + 1; other <= Math.min(last, index + ahead - 1); other += 1)
          this.#start(file, other, reader);
        const ready = this.#peek(file, index);
        const part = ready ?? (yield* this.#whileHungry(file.serverId, this.#part(file, index, reader)));
        yield* ended;
        if (part.size !== size)
          return yield* new RemoteWorkflowError({ cause: new Error("The file changed during its playback.") });
        const { bytes } = part;
        const from = position - index * MEDIA_PART_BYTES;
        const piece = bytes.slice(from, Math.min(bytes.byteLength, end + 1 - index * MEDIA_PART_BYTES));
        position += piece.byteLength;
        controller.enqueue(piece);
        if (position > end) controller.close();
      },
    );
    return new ReadableStream<Uint8Array>(
      {
        // Chromium asks again from the last byte after an error, so a short connection loss does not end the video.
        pull: (controller) =>
          runCauseEffect(next(controller)).catch((error) => {
            this.#leave(reader);
            controller.error(error);
          }),
        cancel: () => this.#leave(reader),
      },
      // The player decides how much it holds. This stream only reads ahead.
      { highWaterMark: 0 },
    );
  }

  #leave(reader: symbol): void {
    for (const pending of this.#pending.values()) pending.readers.delete(reader);
  }

  #whileHungry<A, E>(serverId: string, operation: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.suspend(() => {
      const hungry = this.#hungry.get(serverId) ?? { count: 0, fed: Deferred.makeUnsafe<void>() };
      hungry.count += 1;
      this.#hungry.set(serverId, hungry);
      return operation.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            hungry.count -= 1;
            if (hungry.count > 0) return;
            this.#hungry.delete(serverId);
            Deferred.doneUnsafe(hungry.fed, Effect.void);
          }),
        ),
      );
    });
  }

  #part(file: MediaFile, index: number, reader: symbol): Effect.Effect<RemoteMediaPart, RemoteWorkflowError> {
    return Effect.suspend(() => {
      const kept = this.#peek(file, index);
      return kept ? Effect.succeed(kept) : Deferred.await(this.#start(file, index, reader).done);
    });
  }

  /** Reads a part when it is not here and not on its way. A part goes on for its other readers when one leaves. */
  #start(file: MediaFile, index: number, reader: symbol): Pick<PendingPart, "done"> {
    const key = `${file.key}:${index}`;
    const running = this.#pending.get(key);
    if (running) {
      running.readers.add(reader);
      return running;
    }
    const done = Deferred.makeUnsafe<RemoteMediaPart, RemoteWorkflowError>();
    const kept = this.#peek(file, index);
    if (kept) {
      Deferred.doneUnsafe(done, Effect.succeed(kept));
      return { done };
    }
    const pending: PendingPart = { serverId: file.serverId, readers: new Set([reader]), done };
    this.#pending.set(key, pending);
    const read = Effect.gen({ self: this }, function* () {
      yield* this.#options.afterChat(file.serverId);
      if (pending.readers.size === 0)
        return yield* new RemoteWorkflowError({ cause: new Error("No player needs this part.") });
      const start = index * MEDIA_PART_BYTES;
      const asked = this.#now();
      const part = yield* this.#options.read(file.serverId, file.attachmentId, start, MEDIA_PART_BYTES);
      const ahead = this.#ahead.get(file.serverId) ?? MIN_AHEAD;
      const fast = this.#now() - asked < FAST_PART_MS;
      this.#ahead.set(file.serverId, fast ? Math.min(MAX_AHEAD, ahead + 1) : Math.max(MIN_AHEAD, ahead - 1));
      if (part.bytes.byteLength !== Math.min(MEDIA_PART_BYTES, part.size - start))
        return yield* new RemoteWorkflowError({ cause: new Error("The server sent an incomplete part.") });
      // After `forget` or `clear`, the part is not in the list.
      if (this.#pending.get(key) === pending) this.#keep(key, file.serverId, part);
      return part;
    });
    Effect.runFork(
      this.#permit(file.serverId)
        .withPermit(read)
        .pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (this.#pending.get(key) === pending) this.#pending.delete(key);
              Deferred.doneUnsafe(done, exit);
            }),
          ),
          Effect.ignore,
        ),
    );
    return pending;
  }

  #permit(serverId: string): Semaphore.Semaphore {
    const permits = this.#permits.get(serverId) ?? Semaphore.makeUnsafe(PARTS_PER_SERVER);
    this.#permits.set(serverId, permits);
    return permits;
  }

  #peek(file: MediaFile, index: number): RemoteMediaPart | null {
    const key = `${file.key}:${index}`;
    const kept = this.#kept.get(key);
    if (!kept) return null;
    this.#drop(key, kept);
    if (this.#now() - kept.storedAt >= CACHE_TTL_MS) return null;
    this.#kept.set(key, kept);
    this.#bytes += kept.part.bytes.byteLength;
    return kept.part;
  }

  #keep(key: string, serverId: string, part: RemoteMediaPart): void {
    this.#kept.set(key, { serverId, part, storedAt: this.#now() });
    this.#bytes += part.bytes.byteLength;
    for (const [oldest, kept] of this.#kept) {
      if (this.#bytes <= CACHE_BYTES && this.#now() - kept.storedAt < CACHE_TTL_MS) break;
      this.#drop(oldest, kept);
    }
  }

  #drop(key: string, kept: KeptPart): void {
    if (this.#kept.delete(key)) this.#bytes -= kept.part.bytes.byteLength;
  }
}
