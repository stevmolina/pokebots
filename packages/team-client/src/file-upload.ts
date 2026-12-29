import { sha256 } from "@noble/hashes/sha2.js";
import {
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2FileChunk,
  encodeTeamProtocolV2Frame,
  TEAM_PROTOCOL_V2_MAX_FILE_BYTES,
} from "@pokebots/contracts/team-protocol/v2";
import { sourceText } from "@pokebots/i18n/source";
import { errorReference } from "@pokebots/user-errors/reference";
import { Deferred, Effect, Schema } from "effect";
import { base64ToBytes } from "./base64";

/** A chunk the wire can send. Copies only when the bytes do not already own their buffer. */
function frameBuffer(chunk: Uint8Array): ArrayBuffer {
  const buffer = chunk.buffer;
  if (chunk.byteOffset === 0 && chunk.byteLength === buffer.byteLength && buffer instanceof ArrayBuffer) {
    return buffer;
  }
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  return copy.buffer;
}

export class FileTransferError extends Schema.TaggedError<FileTransferError>()("FileTransferError", {
  message: Schema.String,
  reference: Schema.optional(Schema.NullOr(Schema.String)),
}) {}

export function fileTransferError(error: unknown): FileTransferError {
  if (error instanceof FileTransferError) return error;
  const reference = errorReference(error);
  return new FileTransferError({
    message: error instanceof Error ? error.message : String(error),
    ...(reference ? { reference } : {}),
  });
}

// Native/DOM bridge copies Base64 strings. Keep its working set below the host's larger file limit.
export const MOBILE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
// A type, not an interface: an upload crosses the native/DOM bridge as JSON, and only a type alias is a JSON object.
export type RemoteFileUpload = {
  name: string;
  mimeType: string;
  /** The file bytes as Base64. Empty when `bytes` or `file` gives the bytes. */
  base64: string;
  /** Raw file bytes when caller and sender share a JS runtime (avoids base64 encode + decode). */
  bytes?: Uint8Array<ArrayBuffer>;
  /** A larger cap for one kind of upload, such as an agent export. The host's file limit still applies. */
  maxBytes?: number;
  /**
   * A file that stays on the device. The sender reads it in parts through a `RemoteFileReader`,
   * so a large file does not cross the native/DOM bridge as one Base64 string.
   */
  file?: { ref: string; size: number };
};

/** Reads a device file that a `RemoteFileUpload.file` names. */
export type RemoteFileReader = {
  /** The SHA-256 digest of the file, as 64 lowercase hex characters. */
  digest: (ref: string) => Effect.Effect<string, FileTransferError>;
  read: (ref: string, offset: number, length: number) => Effect.Effect<Uint8Array, FileTransferError>;
};

const CHUNK_BYTES = 60 * 1024;
/** One read from a device file: 16 chunks. A part crosses the bridge as one Base64 string. */
const FILE_PART_BYTES = 16 * CHUNK_BYTES;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** The slowest upload rate a transfer waits for, in bytes per millisecond (256 KB/s). */
const MINIMUM_UPLOAD_RATE = 256;

export function createRemoteFileSender<E, R>(
  send: (data: string | ArrayBuffer) => Effect.Effect<void, E, R>,
  createId: () => string,
  reader?: RemoteFileReader,
) {
  const pending = new Map<string, { opened: () => void; reject: (error: Error) => void; error: Error | null }>();
  const sendFrame = (data: string | ArrayBuffer) => send(data).pipe(Effect.mapError(fileTransferError));
  const upload = Effect.fn("RemoteFileSender.upload")(function* (
    input: RemoteFileUpload,
    onProgress?: (sent: number, total: number) => void,
  ) {
    const busy = () => new FileTransferError({ message: sourceText("error.remote.attachmentBusy") });
    // Check before the digest too: a device file can take seconds to read.
    if (pending.size !== 0) return yield* busy();
    const source = yield* uploadSource(input);
    if (pending.size !== 0) return yield* busy();
    const transferId = createId();
    const acknowledged = Deferred.makeUnsafe<void, FileTransferError>();
    const opened = () => {
      Deferred.doneUnsafe(acknowledged, Effect.void);
    };
    const reject = (error: Error) => {
      Deferred.doneUnsafe(acknowledged, Effect.fail(fileTransferError(error)));
    };
    const transfer: { opened: () => void; reject: (error: Error) => void; error: Error | null } = {
      opened,
      reject,
      error: null,
    };
    pending.set(transferId, transfer);
    // A file of up to about 15 MB has one minute; a larger one has the time 256 KB/s needs.
    const timer = setTimeout(
      () => {
        transfer.error = new FileTransferError({
          message: sourceText("error.remote.uploadTimeout"),
          reference: "timeout/upload",
        });
        reject(transfer.error);
      },
      Math.max(60_000, source.size / MINIMUM_UPLOAD_RATE),
    );
    return yield* Effect.gen(function* () {
      // Observe rejection before starting I/O, including a synchronous native disconnect.
      yield* Effect.all(
        [
          Deferred.await(acknowledged),
          sendFrame(
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "file-open",
              transferId,
              name: input.name,
              mimeType: input.mimeType,
              size: source.size,
              sha256: source.sha256,
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      for (let partOffset = 0; partOffset < source.size; partOffset += FILE_PART_BYTES) {
        if (transfer.error) return yield* fileTransferError(transfer.error);
        const part = yield* source.read(partOffset, Math.min(FILE_PART_BYTES, source.size - partOffset));
        for (let index = 0; index < part.length; index += CHUNK_BYTES) {
          if (transfer.error) return yield* fileTransferError(transfer.error);
          const offset = partOffset + index;
          const chunk = encodeTeamProtocolV2FileChunk({
            transferId,
            offset,
            bytes: part.subarray(index, index + CHUNK_BYTES),
          });
          yield* sendFrame(frameBuffer(chunk));
          onProgress?.(Math.min(offset + CHUNK_BYTES, source.size), source.size);
        }
      }
      if (transfer.error) return yield* fileTransferError(transfer.error);
      yield* sendFrame(encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId }));
      return transferId;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          clearTimeout(timer);
          pending.delete(transferId);
        }),
      ),
    );
  });
  const uploadSource = Effect.fn("RemoteFileSender.source")(function* (input: RemoteFileUpload) {
    const tooLarge = () => new FileTransferError({ message: sourceText("error.remote.attachmentTooLarge") });
    const unavailable = () => new FileTransferError({ message: sourceText("error.remote.attachmentChanged") });
    const file = input.file;
    if (file) {
      if (!reader || !Number.isSafeInteger(file.size) || file.size < 0) return yield* unavailable();
      if (input.maxBytes !== undefined && file.size > input.maxBytes) return yield* tooLarge();
      if (file.size > TEAM_PROTOCOL_V2_MAX_FILE_BYTES)
        return yield* new FileTransferError({ message: sourceText("error.remote.fileTooLarge") });
      const digest = yield* reader.digest(file.ref);
      if (!SHA256_HEX.test(digest)) return yield* unavailable();
      return {
        size: file.size,
        sha256: digest,
        // A part with a different length means that the file changed after it was selected.
        read: (offset: number, length: number) =>
          reader
            .read(file.ref, offset, length)
            .pipe(Effect.filterOrFail((bytes) => bytes.length === length, unavailable)),
      };
    }
    const maxBytes = Math.min(input.maxBytes ?? MOBILE_ATTACHMENT_BYTES, TEAM_PROTOCOL_V2_MAX_FILE_BYTES);
    if (input.bytes) {
      if (input.bytes.byteLength > maxBytes) return yield* tooLarge();
      const raw = input.bytes;
      return {
        size: raw.byteLength,
        sha256: yield* Effect.promise(() => sha256Hex(raw)),
        read: (offset: number, length: number) => Effect.succeed(raw.subarray(offset, offset + length)),
      };
    }
    if (input.base64.length > Math.ceil(maxBytes / 3) * 4) return yield* tooLarge();
    const bytes = yield* Effect.try({ try: () => base64ToBytes(input.base64), catch: fileTransferError });
    if (bytes.length > maxBytes) return yield* tooLarge();
    return {
      size: bytes.length,
      sha256: yield* Effect.promise(() => sha256Hex(bytes)),
      read: (offset: number, length: number) => Effect.succeed(bytes.subarray(offset, offset + length)),
    };
  });
  const cancelUpload = Effect.fn("RemoteFileSender.cancel")(function* () {
    for (const [transferId, transfer] of pending) {
      transfer.error = new FileTransferError({ message: sourceText("error.remote.uploadCancelled") });
      transfer.reject(transfer.error);
      yield* sendFrame(encodeTeamProtocolV2Frame({ version: 2, type: "file-cancel", transferId, reason: "Cancelled" }));
    }
  });
  return {
    upload,
    cancelUpload,
    receive(data: string) {
      const frame = decodeTeamProtocolV2FileControlFrame(data);
      const transfer = pending.get(frame.transferId);
      if (!transfer) return;
      if (frame.type === "file-ack") transfer.opened();
      if (frame.type === "file-cancel") {
        transfer.error = new Error(sourceText("error.remote.attachmentRejected"));
        transfer.reject(transfer.error);
      }
    },
    cancel() {
      for (const transfer of pending.values()) {
        // Closing the peer drops an in-flight upload; tag it as a disconnect so the mobile outbox resumes it.
        transfer.error = new FileTransferError({
          message: sourceText("error.remote.attachmentConnectionClosed"),
          reference: "http/503/remote_disconnected",
        });
        transfer.reject(transfer.error);
      }
      pending.clear();
    },
  };
}

/**
 * The SHA-256 of `bytes` as hex. The platform hash runs off the page's main thread, so a large paste
 * does not freeze typing; the JavaScript hash is the fallback where `crypto.subtle` is missing.
 */
async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  const digest = subtle
    ? new Uint8Array(await subtle.digest("SHA-256", bytes).catch(() => sha256(bytes)))
    : sha256(bytes);
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
