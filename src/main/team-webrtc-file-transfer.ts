import { createHash, type Hash, randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import { createWriteStream } from "node:fs";
import { type FileHandle, mkdir, open, readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isString } from "@pokebots/contracts/runtime-values";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2FileChunk,
  encodeTeamProtocolV2Frame,
  TEAM_PROTOCOL_V2_MAX_FILE_BYTES,
  TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES,
} from "@pokebots/contracts/team-protocol/v2";
import { sourceText } from "@pokebots/i18n/source";
import { Deferred, Effect, Result, Semaphore } from "effect";
import { recordRestartActivity } from "../backend/restart-activity";
import { RemoteWorkflowError, remoteCall, remoteDecode } from "./remote-service-effects";
import type { TeamWebRtcBridge } from "./team-webrtc-bridge";

const FILE_CHUNK_BYTES = 60 * 1024;
const ACK_INTERVAL_BYTES = 1024 * 1024;
const TRANSFER_RESUME_MILLISECONDS = 10 * 60_000;
// A stopped request keeps its watch this long, so a file that the host opens after the stop is refused.
const STOPPED_WATCH_MILLISECONDS = 60_000;
/**
 * Streams up to this size stay in memory instead of writing a temporary `.outgoing` file and
 * re-reading it from disk. Covers all image previews and almost all chat images while large videos
 * and archives still spill to disk.
 */
const IN_MEMORY_TRANSFER_BYTES = 4 * 1024 * 1024;
/** Cap total buffered bytes across concurrent incoming transfers held for fast `consume()`. */
const IN_MEMORY_INCOMING_BUDGET_BYTES = 32 * 1024 * 1024;

type BridgeEvents = TeamWebRtcBridge extends EventEmitter<infer Events> ? Events : never;
type FileTransferBridge = Pick<EventEmitter<BridgeEvents>, "on" | "off"> &
  Pick<TeamWebRtcBridge, "send" | "disconnectPeer">;

interface IncomingTransfer {
  peerId: string;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  path: string | null;
  file: FileHandle | null;
  /** Updated incrementally as chunks arrive so `file-complete` never re-reads the file from disk. */
  hash: Hash;
  /** Optional in-memory copy for small transfers so we skip `.part` disk I/O completely. */
  memory: Uint8Array | null;
  received: number;
  lastAcknowledged: number;
}

interface OutgoingTransfer {
  peerId: string;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  /** Returns `length` bytes at `offset`. The source is memory or a file in the transfer directory. */
  read: (offset: number, length: number) => Promise<Uint8Array>;
  sha256: string;
  acknowledged: number;
  acknowledgementGeneration: number;
  lastProgressAt: number;
  cancelled: Error | null;
  /** Gets the bytes that the peer confirmed, after each acknowledgement. */
  onProgress?: ((acknowledged: number, size: number) => void) | undefined;
}

/** A request that waits for one file from a peer, and the file that it took, when one opened. */
interface IncomingWatch {
  peerId: string;
  size: number;
  onProgress: (received: number, size: number) => void;
  transferId: string | null;
  /** Each file that the watch took. A file of a stopped request of the same size can come first. */
  taken: string[];
  stopped: boolean;
}

/**
 * Ends a watch. `end` gets the file that the answer names, or `null`, and removes the other files that
 * the watch took. `stop` also refuses its file, so the host stops sending it.
 */
export interface IncomingFileWatch {
  end: (answered: string | null) => void;
  stop: Effect.Effect<void>;
}

export interface ReceivedWebRtcFile {
  peerId: string;
  transferId: string;
  name: string;
  mimeType: string;
  size: number;
  path: string;
  /** Present for small transfers buffered during arrival so `consume()` avoids re-reading disk. */
  bytes?: Uint8Array | undefined;
}

/** A file that the protocol cannot send. The peer gets the reason, not a generic host failure. */
export class TeamFileTooLargeError extends Error {}

export class TeamWebRtcFileTransfer {
  readonly #bridge: FileTransferBridge;
  readonly #writingAbort = new AbortController();
  readonly #operations = new Set<Deferred.Deferred<void>>();
  readonly #directory: string;
  readonly #resumeMilliseconds: number;
  readonly #acceptPeer: (peerId: string) => boolean;
  readonly #inMemoryLimitBytes: number;
  readonly #incoming = new Map<string, IncomingTransfer>();
  readonly #outgoing = new Map<string, OutgoingTransfer>();
  /** The streams that `sendStream` still writes to disk, with the bytes written so far. */
  readonly #writing = new Set<{ peerId: string; size: number }>();
  readonly #completed = new Map<string, ReceivedWebRtcFile>();
  readonly #watches = new Set<IncomingWatch>();
  readonly #expirationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #waiters = new Map<
    string,
    {
      resolve: (file: ReceivedWebRtcFile) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  #frames = Semaphore.makeUnsafe(1);
  /** The last frame that `#onData` started. The next frame waits until it ends. */
  #lastFrame: Deferred.Deferred<void> | null = null;
  readonly #connectedPeers = new Set<string>();
  readonly #stateWaiters = new Set<() => void>();
  #stopped = false;

  constructor(
    bridge: FileTransferBridge,
    directory: string,
    resumeMilliseconds = TRANSFER_RESUME_MILLISECONDS,
    acceptPeer: (peerId: string) => boolean = () => true,
    inMemoryLimitBytes = IN_MEMORY_TRANSFER_BYTES,
  ) {
    this.#bridge = bridge;
    this.#directory = directory;
    this.#resumeMilliseconds = resumeMilliseconds;
    this.#acceptPeer = acceptPeer;
    this.#inMemoryLimitBytes = inMemoryLimitBytes;
    bridge.on("data", this.#onData);
    bridge.on("disconnected", this.#onDisconnected);
  }

  setPeerAuthenticated(peerId: string, authenticated: boolean): void {
    if (authenticated) this.#connectedPeers.add(peerId);
    else this.#connectedPeers.delete(peerId);
    this.#notifyStateChange();
  }

  /** Whether a transfer is moving right now, either direction. Completed files waiting for pickup do not count. */
  hasActiveTransfers(): boolean {
    return this.#incoming.size > 0 || this.#outgoing.size > 0 || this.#writing.size > 0;
  }

  readonly send = Effect.fn("TeamFileTransfer.send")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: {
      name: string;
      mimeType: string;
      bytes: Uint8Array;
      onProgress?: ((acknowledged: number, size: number) => void) | undefined;
    },
  ): Effect.fn.Return<string, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        const { bytes } = input;
        yield* remoteDecode(() => this.#checkOutgoing(peerId, bytes.byteLength));
        return yield* this.#sendOutgoingEffect(peerId, {
          name: input.name,
          mimeType: input.mimeType,
          size: bytes.byteLength,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          read: async (offset, length) => bytes.subarray(offset, offset + length),
          onProgress: input.onProgress,
        });
      }),
    );
  }).bind(this);

  /**
   * Sends a stream, such as a Team API response body, without holding it in memory. `file-open`
   * needs the size and the SHA-256 before the first chunk, so the stream goes to a file in the
   * transfer directory first. The chunks, also the ones sent again after a resume, come from that
   * file. The file is removed when the transfer ends.
   */

  readonly sendStream = Effect.fn("TeamFileTransfer.sendStream")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: { name: string; mimeType: string; body: AsyncIterable<Uint8Array> | Iterable<Uint8Array> },
  ): Effect.fn.Return<{ transferId: string; size: number }, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        if (this.#stopped)
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.fileTransportIsStopped")),
          });
        let path: string | null = null;
        let file: FileHandle | null = null;
        // The bytes count against the file set limit while they are collected, so parallel
        // streams cannot exceed the limit before the check.
        const pending = { peerId, size: 0 };
        return yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            this.#writing.add(pending);
            recordRestartActivity();
          }),
          () =>
            Effect.gen({ self: this }, function* () {
              const hash = createHash("sha256");
              const check = (size: number) => this.#checkOutgoing(peerId, size, pending);
              const buffered: Uint8Array[] = [];
              let spilled = false;
              const iterator = Readable.from(input.body)[Symbol.asyncIterator]();
              yield* remoteCall(async () => {
                while (true) {
                  if (this.#writingAbort.signal.aborted)
                    throw new Error(sourceText("error.remote.fileTransportIsStopped"));
                  const next = await iterator.next();
                  if (next.done) break;
                  const chunk = next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value);
                  pending.size += chunk.byteLength;
                  check(pending.size);
                  hash.update(chunk);
                  if (pending.size <= IN_MEMORY_TRANSFER_BYTES) {
                    buffered.push(chunk);
                    continue;
                  }
                  // Exceeded the in-memory threshold: spill buffered chunks and stream the rest to disk.
                  spilled = true;
                  await mkdir(this.#directory, { recursive: true, mode: 0o700 });
                  path = join(this.#directory, `${randomUUID()}.outgoing`);
                  const tailChunks = async function* () {
                    for (const part of buffered) yield part;
                    buffered.length = 0;
                    yield chunk;
                    while (true) {
                      const more = await iterator.next();
                      if (more.done) break;
                      const moreChunk = more.value instanceof Uint8Array ? more.value : new Uint8Array(more.value);
                      pending.size += moreChunk.byteLength;
                      check(pending.size);
                      hash.update(moreChunk);
                      yield moreChunk;
                    }
                  };
                  await pipeline(Readable.from(tailChunks()), createWriteStream(path, { flags: "wx", mode: 0o600 }), {
                    signal: this.#writingAbort.signal,
                  });
                  break;
                }
              });
              const size = pending.size;
              const digest = hash.digest("hex");
              if (!spilled) {
                const bytes = concatBytes(buffered, size);
                buffered.length = 0;
                this.#writing.delete(pending);
                yield* remoteDecode(() => this.#checkOutgoing(peerId, size));
                const transferId = yield* this.#sendOutgoingEffect(peerId, {
                  name: input.name,
                  mimeType: input.mimeType,
                  size,
                  sha256: digest,
                  read: async (offset, length) => bytes.subarray(offset, offset + length),
                });
                return { transferId, size };
              }
              const diskPath = path;
              if (!diskPath) throw new Error("The outgoing WebRTC file path is missing.");
              const source = yield* remoteCall(() => open(diskPath, "r"));
              file = source;
              // No `await` between this check and `#sendOutgoing`, which adds the transfer: two parallel
              // streams cannot both pass the file set limit.
              this.#writing.delete(pending);
              yield* remoteDecode(() => this.#checkOutgoing(peerId, size));
              const transferId = yield* this.#sendOutgoingEffect(peerId, {
                name: input.name,
                mimeType: input.mimeType,
                size,
                sha256: digest,
                read: async (offset, length) => {
                  const bytes = new Uint8Array(length);
                  const { bytesRead } = await source.read(bytes, 0, length, offset);
                  if (bytesRead !== length) throw new Error("The outgoing WebRTC file is incomplete.");
                  return bytes;
                },
              });
              return { transferId, size };
            }),
          () =>
            Effect.gen({ self: this }, function* () {
              this.#writing.delete(pending);
              yield* remoteCall(() => (file ? file.close() : Promise.resolve())).pipe(Effect.catch(() => Effect.void));
              const spilledPath = path;
              if (spilledPath) yield* remoteCall(() => rm(spilledPath, { force: true }));
            }),
        );
      }),
    );
  }).bind(this);

  /** `own` is the stream that asks, so its bytes on disk are not counted twice. */
  #checkOutgoing(peerId: string, size: number, own?: { peerId: string; size: number }): void {
    if (this.#stopped) throw new Error(sourceText("error.remote.fileTransportIsStopped"));
    if (size > TEAM_PROTOCOL_V2_MAX_FILE_BYTES)
      throw new TeamFileTooLargeError(sourceText("error.remote.fileTooLarge"));
    const activeBytes = [...this.#outgoing.values(), ...[...this.#writing].filter((stream) => stream !== own)]
      .filter((transfer) => transfer.peerId === peerId)
      .reduce((sum, transfer) => sum + transfer.size, 0);
    if (activeBytes + size > TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES) {
      // Other transfers end and free the set, so this stays a retryable host failure.
      throw new Error(sourceText("error.remote.fileSetTooLarge"));
    }
  }

  readonly #sendOutgoingEffect = Effect.fn("TeamFileTransfer.sendOutgoing")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    input: Pick<OutgoingTransfer, "name" | "mimeType" | "size" | "sha256" | "read" | "onProgress">,
  ): Effect.fn.Return<string, RemoteWorkflowError> {
    const transferId = randomUUID();
    const transfer: OutgoingTransfer = {
      peerId,
      transferId,
      name: basename(input.name) || "file",
      mimeType: input.mimeType || "application/octet-stream",
      size: input.size,
      read: input.read,
      sha256: input.sha256,
      acknowledged: 0,
      acknowledgementGeneration: 0,
      lastProgressAt: Date.now(),
      cancelled: null,
      onProgress: input.onProgress,
    };
    this.#outgoing.set(transferKey(peerId, transferId), transfer);
    recordRestartActivity();
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#sendWithResumeEffect(transfer);
      return transferId;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#outgoing.delete(transferKey(peerId, transferId));
        }),
      ),
    );
  });

  /**
   * Reports the bytes of the next file of `size` that `peerId` opens. The host names a file only in
   * its answer, after the last byte, so the size ties a file to the request. Two files of one size can
   * swap their progress; their bytes still go to the request that the answer names.
   */
  watchIncoming(peerId: string, size: number, onProgress: (received: number, size: number) => void): IncomingFileWatch {
    const watch: IncomingWatch = { peerId, size, onProgress, transferId: null, taken: [], stopped: false };
    // The host does not keep the order of its files. A stopped request that has no file yet must not
    // refuse the file of this request. This watch can take that file first; `end` then removes it.
    for (const item of this.#watches)
      if (item.stopped && item.peerId === peerId && item.size === size && item.transferId === null)
        this.#watches.delete(item);
    this.#watches.add(watch);
    return {
      end: (answered) => {
        if (watch.stopped || !this.#watches.delete(watch)) return;
        // While another request waits for a file of this size, a file that this watch took can be its file.
        const shared = [...this.#watches].some((item) => !item.stopped && item.peerId === peerId && item.size === size);
        const others = shared ? [] : watch.taken.filter((transferId) => transferId !== answered);
        // The file of a stopped request counts against the file set limit of the peer until it expires.
        for (const transferId of others)
          void Effect.runPromise(
            this.#owned(
              this.#frames.withPermit(
                this.#refuse(peerId, transferId, new Error(sourceText("error.remote.downloadStopped"))),
              ),
            ),
          ).catch(() => undefined);
      },
      stop: Effect.suspend(() => {
        if (watch.stopped) return Effect.void;
        watch.stopped = true;
        const { transferId } = watch;
        if (transferId === null) {
          // The host can still be writing the file to its disk. Its `file-open` comes later.
          const timer = setTimeout(() => this.#watches.delete(watch), STOPPED_WATCH_MILLISECONDS);
          timer.unref?.();
          return Effect.void;
        }
        this.#watches.delete(watch);
        return this.#owned(
          this.#frames.withPermit(
            this.#refuse(peerId, transferId, new Error(sourceText("error.remote.downloadStopped"))),
          ),
        ).pipe(Effect.catch(() => Effect.void));
      }),
    };
  }

  readonly receive = Effect.fn("TeamFileTransfer.receive")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    timeoutMs = 60_000,
  ): Effect.fn.Return<ReceivedWebRtcFile, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        const key = transferKey(peerId, transferId);
        const completed = this.#completed.get(key);
        if (completed) return completed;
        if (this.#stopped)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) });
        if (this.#waiters.has(key))
          return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file is already being received.") });
        return yield* Effect.callback<ReceivedWebRtcFile, RemoteWorkflowError>((resume) => {
          const timer = setTimeout(() => {
            this.#waiters.delete(key);
            resume(
              Effect.fail(
                new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) }),
              ),
            );
          }, timeoutMs);
          timer.unref?.();
          this.#waiters.set(key, {
            timer,
            resolve: (file) => resume(Effect.succeed(file)),
            reject: (cause) => resume(Effect.fail(new RemoteWorkflowError({ cause }))),
          });
          return Effect.sync(() => {
            clearTimeout(timer);
            this.#waiters.delete(key);
          });
        });
      }),
    );
  }).bind(this);

  readonly consume = Effect.fn("TeamFileTransfer.consume")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
  ): Effect.fn.Return<{ bytes: Uint8Array; name: string; mimeType: string }, RemoteWorkflowError> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        return yield* this.useReceived(peerId, transferId, (file) =>
          file.bytes
            ? Effect.succeed({ bytes: file.bytes, name: file.name, mimeType: file.mimeType })
            : remoteCall(() => readFile(file.path)).pipe(
                Effect.map((bytes) => ({ bytes: new Uint8Array(bytes), name: file.name, mimeType: file.mimeType })),
              ),
        );
      }),
    );
  }).bind(this);

  /** Lends a received file to `use`, which can stream it from disk, and removes it after `use` ends. */

  readonly useReceived = Effect.fn("TeamFileTransfer.useReceived")(function* <T, E, R>(
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    use: (file: ReceivedWebRtcFile) => Effect.Effect<T, E, R>,
  ): Effect.fn.Return<T, E | RemoteWorkflowError, R> {
    return yield* this.#owned(
      Effect.gen({ self: this }, function* () {
        return yield* Effect.acquireUseRelease(this.receive(peerId, transferId), use, (file) =>
          Effect.gen({ self: this }, function* () {
            const key = transferKey(peerId, transferId);
            this.#clearExpiration(key);
            this.#completed.delete(key);
            if (file.path) yield* remoteCall(() => rm(file.path, { force: true }));
          }),
        );
      }),
    );
  });

  #owned<A, E, R>(operation: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
      const done = Deferred.makeUnsafe<void>();
      this.#operations.add(done);
      return operation.pipe(
        Effect.ensuring(
          Effect.sync(() => this.#operations.delete(done)).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        ),
      );
    });
  }

  readonly stop = Effect.fn("TeamFileTransfer.stop")(function* (this: TeamWebRtcFileTransfer) {
    this.#stopped = true;
    this.#writingAbort.abort();
    for (const waiter of this.#waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(sourceText("error.remote.fileTransportStopped")));
    }
    this.#waiters.clear();
    this.#notifyStateChange();
    this.#bridge.off("data", this.#onData);
    this.#bridge.off("disconnected", this.#onDisconnected);
    for (const timer of this.#expirationTimers.values()) clearTimeout(timer);
    this.#expirationTimers.clear();
    while (this.#operations.size)
      yield* Effect.forEach([...this.#operations], Deferred.await, { concurrency: "unbounded" });
    yield* Effect.forEach(
      [...this.#incoming.values()],
      (transfer) => {
        const handle = transfer.file;
        return handle ? remoteCall(() => handle.close()).pipe(Effect.catch(() => Effect.void)) : Effect.void;
      },
      { concurrency: "unbounded" },
    );
    yield* Effect.forEach(
      [...this.#incoming.values(), ...this.#completed.values()],
      (transfer) => {
        const path = transfer.path;
        return path ? remoteCall(() => rm(path, { force: true })) : Effect.void;
      },
      { concurrency: "unbounded" },
    );
    for (const timer of this.#expirationTimers.values()) clearTimeout(timer);
    this.#incoming.clear();
    this.#outgoing.clear();
    this.#completed.clear();
    this.#expirationTimers.clear();
  }).bind(this);

  readonly #onDisconnected = (peerId: string): void => {
    this.setPeerAuthenticated(peerId, false);
  };

  readonly #onData = (
    peerId: string,
    channel: "rpc" | "events" | "files" | "desktop",
    data: string | ArrayBuffer,
  ): void => {
    if (channel !== "files" || !this.#connectedPeers.has(peerId) || !this.#acceptPeer(peerId)) return;
    const transferId = fileTransferId(data);
    // The semaphore does not keep the order of its waiters: a frame that arrives when the permit is
    // free goes before the frames that wait. Each frame waits for the one before it, so the chunks of
    // parallel files stay in order.
    const previous = this.#lastFrame;
    const done = Deferred.makeUnsafe<void>();
    this.#lastFrame = done;
    void Effect.runPromise(
      this.#owned(
        (previous ? Deferred.await(previous) : Effect.void).pipe(
          Effect.andThen(
            this.#frames.withPermit(
              this.#handleData(peerId, data).pipe(
                Effect.catch((error) => this.#failFrame(peerId, transferId, error.cause)),
              ),
            ),
          ),
          Effect.ensuring(Deferred.succeed(done, undefined)),
        ),
      ),
    ).catch(() => undefined);
  };

  readonly #handleData = Effect.fn("TeamFileTransfer.handleData")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    data: string | ArrayBuffer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (isString(data)) {
      const frame = yield* remoteDecode(() => decodeTeamProtocolV2FileControlFrame(data));
      const key = transferKey(peerId, frame.transferId);
      if (frame.type === "file-open") {
        const existing = this.#incoming.get(key);
        if (existing) {
          if (existing.size !== frame.size || existing.sha256 !== frame.sha256)
            return yield* new RemoteWorkflowError({ cause: new Error("The resumed WebRTC file metadata changed.") });
          yield* this.#bridge.send(
            peerId,
            "files",
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "file-ack",
              transferId: frame.transferId,
              receivedThrough: existing.received,
            }),
          );
          return;
        }
        const watch = [...this.#watches].find(
          (item) => item.peerId === peerId && item.transferId === null && item.size === frame.size,
        );
        if (watch?.stopped) {
          this.#watches.delete(watch);
          return yield* this.#refuse(peerId, frame.transferId, new Error(sourceText("error.remote.downloadStopped")));
        }
        const activeBytes = [...this.#incoming.values(), ...this.#completed.values()]
          .filter((item) => item.peerId === peerId)
          .reduce((sum, item) => sum + item.size, 0);
        if (activeBytes + frame.size > TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileSetTooLarge")) });
        recordRestartActivity();
        const memory = this.#allocateIncomingMemory(frame.size);
        let path: string | null = null;
        let file: FileHandle | null = null;
        if (!memory) {
          yield* remoteCall(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
          const filePath = join(this.#directory, `${frame.transferId}.part`);
          path = filePath;
          file = yield* remoteCall(() => open(filePath, "w", 0o600));
        }
        this.#incoming.set(key, {
          peerId,
          transferId: frame.transferId,
          name: frame.name,
          mimeType: frame.mimeType,
          size: frame.size,
          sha256: frame.sha256,
          path,
          file,
          hash: createHash("sha256"),
          memory,
          received: 0,
          lastAcknowledged: 0,
        });
        this.#scheduleExpiration(key);
        if (watch) {
          watch.transferId = frame.transferId;
          watch.taken.push(frame.transferId);
          watch.onProgress(0, frame.size);
        }
        yield* this.#bridge.send(
          peerId,
          "files",
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-ack",
            transferId: frame.transferId,
            receivedThrough: 0,
          }),
        );
      } else if (frame.type === "file-ack") {
        const outgoing = this.#outgoing.get(key);
        if (!outgoing || frame.receivedThrough < outgoing.acknowledged || frame.receivedThrough > outgoing.size) return;
        if (frame.receivedThrough > outgoing.acknowledged) outgoing.lastProgressAt = Date.now();
        outgoing.acknowledged = frame.receivedThrough;
        outgoing.acknowledgementGeneration += 1;
        outgoing.onProgress?.(outgoing.acknowledged, outgoing.size);
        this.#notifyStateChange();
      } else if (frame.type === "file-complete") {
        const transfer = this.#incoming.get(key);
        if (!transfer || transfer.received !== transfer.size)
          return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file is incomplete.") });
        if (transfer.file) {
          const handle = transfer.file;
          yield* remoteCall(() => handle.close());
        }
        if (transfer.hash.digest("hex") !== transfer.sha256) {
          const error = new Error("The WebRTC file hash is invalid.");
          yield* this.#bridge
            .send(
              peerId,
              "files",
              encodeTeamProtocolV2Frame({
                version: 2,
                type: "file-cancel",
                transferId: transfer.transferId,
                reason: error.message,
              }),
            )
            .pipe(Effect.catch(() => Effect.void));
          yield* this.#cancelEffect(key, error);
          return yield* new RemoteWorkflowError({ cause: error });
        }
        this.#incoming.delete(key);
        const completed: ReceivedWebRtcFile = {
          peerId,
          transferId: transfer.transferId,
          name: transfer.name,
          mimeType: transfer.mimeType,
          size: transfer.size,
          path: transfer.path ?? "",
          ...(transfer.memory ? { bytes: transfer.memory } : {}),
        };
        this.#completed.set(key, completed);
        this.#scheduleExpiration(key);
        // A watch can take the file of a stopped request of the same size. When its own answer does not
        // come with this file, the watch takes the next file.
        for (const watch of this.#watches)
          if (watch.peerId === peerId && watch.transferId === frame.transferId) watch.transferId = null;
        const waiter = this.#waiters.get(key);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.#waiters.delete(key);
          waiter.resolve(completed);
        }
      } else if (frame.type === "file-cancel") {
        const outgoing = this.#outgoing.get(key);
        if (outgoing) {
          outgoing.cancelled = new Error(frame.reason);
          this.#notifyStateChange();
        }
        yield* this.#cancelEffect(key, new Error(frame.reason));
      }
      return;
    }
    const chunk = yield* remoteDecode(() => decodeTeamProtocolV2FileChunk(data));
    const key = transferKey(peerId, chunk.transferId);
    const transfer = this.#incoming.get(key);
    const end = chunk.offset + chunk.bytes.byteLength;
    // A resumed sender can start at an ack from its last attempt that came late, before bytes that arrived
    // after it. Those bytes are the same, so the part that arrived is skipped. A gap stays invalid, and the
    // hash check at `file-complete` still checks the whole file.
    if (!transfer || chunk.offset > transfer.received || end > transfer.size) {
      return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC file offset is invalid.") });
    }
    if (end <= transfer.received) {
      this.#scheduleExpiration(key);
      return;
    }
    const skipped = transfer.received - chunk.offset;
    const freshLength = chunk.bytes.byteLength - skipped;
    const freshBytes = skipped === 0 ? chunk.bytes : chunk.bytes.subarray(skipped);
    transfer.hash.update(freshBytes);
    if (transfer.memory) transfer.memory.set(freshBytes, transfer.received);
    else if (transfer.file) {
      const handle = transfer.file;
      yield* remoteCall(() => handle.write(chunk.bytes, skipped, freshLength, transfer.received));
    }
    transfer.received = end;
    this.#scheduleExpiration(key);
    for (const watch of this.#watches)
      if (watch.peerId === peerId && watch.transferId === chunk.transferId)
        watch.onProgress(transfer.received, transfer.size);
    if (transfer.received === transfer.size || transfer.received - transfer.lastAcknowledged >= ACK_INTERVAL_BYTES) {
      transfer.lastAcknowledged = transfer.received;
      yield* this.#bridge.send(
        peerId,
        "files",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "file-ack",
          transferId: transfer.transferId,
          receivedThrough: transfer.received,
        }),
      );
    }
  });

  readonly #cancelEffect = Effect.fn("TeamFileTransfer.cancel")(function* (
    this: TeamWebRtcFileTransfer,
    key: string,
    error: Error,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    this.#clearExpiration(key);
    const transfer = this.#incoming.get(key);
    if (transfer) {
      this.#incoming.delete(key);
      const handle = transfer.file;
      const path = transfer.path;
      if (handle) yield* remoteCall(() => handle.close()).pipe(Effect.catch(() => Effect.void));
      if (path) yield* remoteCall(() => rm(path, { force: true }));
    }
    const completed = this.#completed.get(key);
    if (completed) {
      this.#completed.delete(key);
      if (completed.path) yield* remoteCall(() => rm(completed.path, { force: true }));
    }
    const waiter = this.#waiters.get(key);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.#waiters.delete(key);
      waiter.reject(error);
    }
  });

  /** Tells the host to stop sending a file, and removes what arrived of it. */
  readonly #refuse = Effect.fn("TeamFileTransfer.refuse")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string,
    error: Error,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    yield* this.#bridge
      .send(
        peerId,
        "files",
        encodeTeamProtocolV2Frame({ version: 2, type: "file-cancel", transferId, reason: error.message }),
      )
      .pipe(Effect.catch(() => Effect.void));
    yield* this.#cancelEffect(transferKey(peerId, transferId), error);
  });

  readonly #failFrame = Effect.fn("TeamFileTransfer.failFrame")(function* (
    this: TeamWebRtcFileTransfer,
    peerId: string,
    transferId: string | null,
    error: unknown,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (!transferId) {
      this.setPeerAuthenticated(peerId, false);
      yield* this.#bridge.disconnectPeer(peerId).pipe(Effect.catch(() => Effect.void));
      return;
    }
    const failure = error instanceof Error ? error : new Error(sourceText("error.remote.fileTransferFailed"));
    yield* this.#bridge
      .send(
        peerId,
        "files",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "file-cancel",
          transferId,
          reason: failure.message.slice(0, 512),
        }),
      )
      .pipe(Effect.catch(() => Effect.void));
    yield* this.#cancelEffect(transferKey(peerId, transferId), failure);
  });

  readonly #sendWithResumeEffect = Effect.fn("TeamFileTransfer.sendWithResume")(function* (
    this: TeamWebRtcFileTransfer,
    transfer: OutgoingTransfer,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    while (Date.now() < transfer.lastProgressAt + this.#resumeMilliseconds) {
      if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
      yield* this.#waitUntilEffect(
        () => this.#connectedPeers.has(transfer.peerId),
        transfer.lastProgressAt + this.#resumeMilliseconds,
      );
      const generation = transfer.acknowledgementGeneration;
      const attempt = yield* Effect.gen({ self: this }, function* () {
        yield* this.#bridge.send(
          transfer.peerId,
          "files",
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-open",
            transferId: transfer.transferId,
            name: transfer.name,
            size: transfer.size,
            mimeType: transfer.mimeType,
            sha256: transfer.sha256,
          }),
        );
        yield* this.#waitUntilEffect(
          () =>
            Boolean(transfer.cancelled) ||
            transfer.acknowledgementGeneration > generation ||
            !this.#connectedPeers.has(transfer.peerId),
          transfer.lastProgressAt + this.#resumeMilliseconds,
        );
        if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
        if (!this.#connectedPeers.has(transfer.peerId)) return false;
        for (let offset = transfer.acknowledged; offset < transfer.size; offset += FILE_CHUNK_BYTES) {
          const bytes = yield* remoteCall(() =>
            transfer.read(offset, Math.min(transfer.size, offset + FILE_CHUNK_BYTES) - offset),
          );
          const chunk = yield* remoteDecode(() =>
            encodeTeamProtocolV2FileChunk({ transferId: transfer.transferId, offset, bytes }),
          );
          const buffer: ArrayBuffer =
            chunk.buffer instanceof ArrayBuffer &&
            chunk.byteOffset === 0 &&
            chunk.byteLength === chunk.buffer.byteLength
              ? chunk.buffer
              : new Uint8Array(chunk).buffer;
          yield* this.#bridge.send(transfer.peerId, "files", buffer);
        }
        yield* this.#bridge.send(
          transfer.peerId,
          "files",
          encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId: transfer.transferId }),
        );
        yield* this.#waitUntilEffect(
          () =>
            Boolean(transfer.cancelled) ||
            transfer.acknowledged === transfer.size ||
            !this.#connectedPeers.has(transfer.peerId),
          transfer.lastProgressAt + this.#resumeMilliseconds,
        );
        if (transfer.cancelled) return yield* new RemoteWorkflowError({ cause: transfer.cancelled });
        return this.#connectedPeers.has(transfer.peerId);
      }).pipe(Effect.result);
      if (Result.isSuccess(attempt)) {
        if (attempt.success) return;
        continue;
      }
      if (Date.now() >= transfer.lastProgressAt + this.#resumeMilliseconds) break;
      yield* this.#waitUntilEffect(
        () => !this.#connectedPeers.has(transfer.peerId),
        Math.min(transfer.lastProgressAt + this.#resumeMilliseconds, Date.now() + 2_000),
      ).pipe(Effect.catch(() => Effect.void));
    }
    return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileResumeFailed")) });
  });

  #waitUntilEffect(predicate: () => boolean, deadline: number): Effect.Effect<void, RemoteWorkflowError> {
    return Effect.callback((resume) => {
      if (this.#stopped) {
        resume(
          Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) })),
        );
        return;
      }
      if (predicate()) {
        resume(Effect.void);
        return;
      }
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => {
        clearTimeout(timer);
        this.#stateWaiters.delete(check);
      };
      const check = () => {
        if (this.#stopped) {
          cleanup();
          resume(
            Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransportStopped")) })),
          );
          return;
        }
        if (!predicate()) return;
        cleanup();
        resume(Effect.void);
      };
      timer = setTimeout(
        () => {
          cleanup();
          resume(
            Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.fileTransferTimeout")) })),
          );
        },
        Math.max(1, deadline - Date.now()),
      );
      this.#stateWaiters.add(check);
      check();
      return Effect.sync(cleanup);
    });
  }

  #notifyStateChange(): void {
    for (const waiter of [...this.#stateWaiters]) waiter();
  }

  #scheduleExpiration(key: string): void {
    this.#clearExpiration(key);
    const timer = setTimeout(() => {
      this.#expirationTimers.delete(key);
      void Effect.runPromise(this.#owned(this.#frames.withPermit(this.#expire(key)))).catch(() => undefined);
    }, this.#resumeMilliseconds);
    timer.unref?.();
    this.#expirationTimers.set(key, timer);
  }

  #allocateIncomingMemory(size: number): Uint8Array | null {
    if (size <= 0 || size > this.#inMemoryLimitBytes) return null;
    let buffered = 0;
    for (const transfer of this.#incoming.values()) buffered += transfer.memory?.byteLength ?? 0;
    for (const completed of this.#completed.values()) buffered += completed.bytes?.byteLength ?? 0;
    if (buffered + size > IN_MEMORY_INCOMING_BUDGET_BYTES) return null;
    return new Uint8Array(size);
  }

  #clearExpiration(key: string): void {
    const timer = this.#expirationTimers.get(key);
    if (timer) clearTimeout(timer);
    this.#expirationTimers.delete(key);
  }

  readonly #expire = Effect.fn("TeamFileTransfer.expire")(function* (
    this: TeamWebRtcFileTransfer,
    key: string,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const error = new Error(sourceText("error.remote.fileResumeExpired"));
    const transfer = this.#incoming.get(key);
    if (transfer) {
      this.#incoming.delete(key);
      const handle = transfer.file;
      const path = transfer.path;
      if (handle) yield* remoteCall(() => handle.close()).pipe(Effect.catch(() => Effect.void));
      if (path) yield* remoteCall(() => rm(path, { force: true }));
    }
    const completed = this.#completed.get(key);
    if (completed) {
      this.#completed.delete(key);
      if (completed.path) yield* remoteCall(() => rm(completed.path, { force: true }));
    }
    const waiter = this.#waiters.get(key);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.#waiters.delete(key);
      waiter.reject(error);
    }
  });
}

function concatBytes(chunks: readonly Uint8Array[], totalSize: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1 && chunks[0]?.byteLength === totalSize) return chunks[0];
  const combined = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function transferKey(peerId: string, transferId: string): string {
  return `${peerId}\0${transferId}`;
}

function fileTransferId(data: string | ArrayBuffer): string | null {
  try {
    return isString(data)
      ? decodeTeamProtocolV2FileControlFrame(data).transferId
      : decodeTeamProtocolV2FileChunk(data).transferId;
  } catch {
    return null;
  }
}
