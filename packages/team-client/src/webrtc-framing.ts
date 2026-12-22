import { isString } from "@pokebots/contracts/runtime-values";
import {
  TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES,
  TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES,
} from "@pokebots/contracts/team-protocol/v2";

const FRAME_MAGIC = 0x4f425732;
const FRAME_HEADER_BYTES = 17;
const FRAME_TYPE_TEXT = 1;
const FRAME_TYPE_BINARY = 2;
const MAXIMUM_ASSEMBLIES = 16;
const MAXIMUM_BUFFERED_BYTES = 8 * 1024 * 1024;
const ASSEMBLY_EXPIRY_MILLISECONDS = 30_000;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

interface Assembly {
  type: number;
  bytes: Uint8Array<ArrayBuffer>;
  received: number;
  /** Contiguous prefix length received from offset 0 (fast path when fragments arrive in order). */
  contiguous: number;
  /** Non-overlapping [start, end) ranges beyond `contiguous` when fragments arrive out of order. */
  outOfOrder: Array<[number, number]> | null;
  updatedAt: number;
}

export function encodeTeamWebRtcPayload(
  data: string | ArrayBuffer,
  maximumMessageSize: number,
  messageId = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0,
): Array<string | ArrayBuffer> {
  const maximumFrameBytes = normalizedMaximumMessageSize(maximumMessageSize);
  const bytes = isString(data) ? utf8Encoder.encode(data) : new Uint8Array(data);
  if (isString(data) && bytes.byteLength <= maximumFrameBytes) return [data];
  if (bytes.byteLength > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES) {
    throw new Error("The WebRTC payload is larger than the protocol limit.");
  }
  const maximumChunkBytes = maximumFrameBytes - FRAME_HEADER_BYTES;
  if (maximumChunkBytes <= 0) throw new Error("The negotiated WebRTC message size is too small.");
  const frames: Array<ArrayBuffer> = [];
  const type = isString(data) ? FRAME_TYPE_TEXT : FRAME_TYPE_BINARY;
  for (
    let offset = 0;
    offset < bytes.byteLength || (bytes.byteLength === 0 && offset === 0);
    offset += maximumChunkBytes
  ) {
    const chunk = bytes.subarray(offset, Math.min(bytes.byteLength, offset + maximumChunkBytes));
    const frame = new Uint8Array(FRAME_HEADER_BYTES + chunk.byteLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, FRAME_MAGIC);
    view.setUint32(4, messageId);
    view.setUint32(8, bytes.byteLength);
    view.setUint32(12, offset);
    frame[16] = type;
    frame.set(chunk, FRAME_HEADER_BYTES);
    frames.push(frame.buffer);
    if (bytes.byteLength === 0) break;
  }
  return frames;
}

export class TeamWebRtcPayloadDecoder {
  readonly #assemblies = new Map<number, Assembly>();
  #bufferedBytes = 0;

  push(data: string | ArrayBuffer, now = Date.now()): string | ArrayBuffer | undefined {
    if (isString(data)) return data;
    const frame = new Uint8Array(data);
    if (frame.byteLength < FRAME_HEADER_BYTES) throw new Error("The WebRTC payload frame is invalid.");
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    if (view.getUint32(0) !== FRAME_MAGIC) throw new Error("The WebRTC payload frame is invalid.");
    const messageId = view.getUint32(4);
    this.#prune(now, messageId);
    const totalBytes = view.getUint32(8);
    const offset = view.getUint32(12);
    const type = frame[16];
    const chunk = frame.subarray(FRAME_HEADER_BYTES);
    if (
      (type !== FRAME_TYPE_TEXT && type !== FRAME_TYPE_BINARY) ||
      totalBytes > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES ||
      offset > totalBytes ||
      offset + chunk.byteLength > totalBytes ||
      (totalBytes > 0 && chunk.byteLength === 0)
    ) {
      this.#delete(messageId);
      throw new Error("The WebRTC payload frame is invalid.");
    }
    let assembly = this.#assemblies.get(messageId);
    if (!assembly) {
      if (this.#assemblies.size >= MAXIMUM_ASSEMBLIES || this.#bufferedBytes + totalBytes > MAXIMUM_BUFFERED_BYTES) {
        throw new Error("Too many WebRTC payloads are being assembled.");
      }
      assembly = {
        type,
        bytes: new Uint8Array(totalBytes),
        received: 0,
        contiguous: 0,
        outOfOrder: null,
        updatedAt: now,
      };
      this.#assemblies.set(messageId, assembly);
      this.#bufferedBytes += totalBytes;
    } else if (offset === 0 && assembly.contiguous > 0) {
      // A re-sent offset-0 fragment starts a fresh assembly for this messageId (matching previous behavior).
      this.#delete(messageId);
      if (this.#assemblies.size >= MAXIMUM_ASSEMBLIES || this.#bufferedBytes + totalBytes > MAXIMUM_BUFFERED_BYTES) {
        throw new Error("Too many WebRTC payloads are being assembled.");
      }
      assembly = {
        type,
        bytes: new Uint8Array(totalBytes),
        received: 0,
        contiguous: 0,
        outOfOrder: null,
        updatedAt: now,
      };
      this.#assemblies.set(messageId, assembly);
      this.#bufferedBytes += totalBytes;
    }
    if (assembly.type !== type || assembly.bytes.byteLength !== totalBytes) {
      this.#delete(messageId);
      throw new Error("The WebRTC payload fragments are not contiguous.");
    }
    const end = offset + chunk.byteLength;
    if (offset === assembly.contiguous) {
      assembly.bytes.set(chunk, offset);
      assembly.contiguous = end;
      assembly.received += chunk.byteLength;
      if (assembly.outOfOrder !== null) {
        while (assembly.outOfOrder.length > 0) {
          const next = assembly.outOfOrder[0];
          if (!next || next[0] > assembly.contiguous) break;
          if (next[0] < assembly.contiguous) {
            this.#delete(messageId);
            throw new Error("The WebRTC payload fragments overlap.");
          }
          assembly.contiguous = next[1];
          assembly.outOfOrder.shift();
        }
        if (assembly.outOfOrder.length === 0) assembly.outOfOrder = null;
      }
    } else if (offset > assembly.contiguous) {
      let ranges = assembly.outOfOrder;
      if (!ranges) {
        ranges = [];
        assembly.outOfOrder = ranges;
      }
      let insertAt = 0;
      while (insertAt < ranges.length) {
        const range = ranges[insertAt];
        if (!range) break;
        if (end <= range[0]) break;
        if (offset < range[1]) {
          this.#delete(messageId);
          throw new Error("The WebRTC payload fragments overlap.");
        }
        insertAt += 1;
      }
      assembly.bytes.set(chunk, offset);
      assembly.received += chunk.byteLength;
      ranges.splice(insertAt, 0, [offset, end]);
    } else {
      this.#delete(messageId);
      throw new Error("The WebRTC payload fragments overlap.");
    }
    assembly.updatedAt = now;
    if (assembly.received !== totalBytes) return undefined;
    const result = assembly.bytes;
    this.#delete(messageId);
    if (type === FRAME_TYPE_TEXT) return utf8Decoder.decode(result);
    return result.buffer;
  }

  reset(): void {
    this.#assemblies.clear();
    this.#bufferedBytes = 0;
  }

  /**
   * Drops the payloads that the sender gave up. The payload of `current` stays, also after a long pause:
   * its next fragment is here, so the network was slow and the sender did not give up. Without it, the
   * rest of the fragments never complete, and the payload is lost with no error.
   */
  #prune(now: number, current: number): void {
    for (const [messageId, assembly] of this.#assemblies) {
      if (messageId !== current && now - assembly.updatedAt >= ASSEMBLY_EXPIRY_MILLISECONDS) this.#delete(messageId);
    }
  }

  #delete(messageId: number): void {
    const assembly = this.#assemblies.get(messageId);
    if (!assembly) return;
    this.#bufferedBytes -= assembly.bytes.byteLength;
    this.#assemblies.delete(messageId);
  }
}

function normalizedMaximumMessageSize(maximumMessageSize: number): number {
  if (!Number.isFinite(maximumMessageSize) || maximumMessageSize <= 0) return TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES;
  return Math.min(Math.floor(maximumMessageSize), TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES);
}
