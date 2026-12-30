import { MANAGED_VOICE_MAX_SECONDS } from "@pokebots/contracts/managed-voice";
import { encodeVoiceServerWav } from "@pokebots/contracts/voice-server";
import { base64Bytes } from "./base64-bytes";
import { joinSegments } from "./voice-dictation";

const SAMPLE_RATE = 16_000;
const MAX_PCM_BYTES = MANAGED_VOICE_MAX_SECONDS * SAMPLE_RATE * 2;
const FRAME_BYTES = SAMPLE_RATE * 2 * 0.1;

/** Choose a quiet 100 ms within the last four seconds when possible. Keep every PCM sample. */
function splitAt(pcm: Uint8Array, length: number): number {
  const samples = new DataView(pcm.buffer, pcm.byteOffset, length);
  for (let end = length; end > length - 40 * FRAME_BYTES; end -= FRAME_BYTES) {
    let peak = 0;
    for (let index = end - FRAME_BYTES; index < end; index += 2) {
      peak = Math.max(peak, Math.abs(samples.getInt16(index, true)));
    }
    if (peak < 256) return end - FRAME_BYTES / 2;
  }
  return length;
}

export class ManagedDictationRecording {
  private readonly chunks: Uint8Array[] = [];
  private readonly partial = new Uint8Array(MAX_PCM_BYTES);
  private length = 0;
  private readonly transcripts: string[] = [];
  usedCloud = false;
  limited = false;

  constructor(
    readonly cloud: boolean,
    readonly locale: string,
    readonly language: string | undefined,
  ) {}

  get hasAudio(): boolean {
    return this.length > 0 || this.chunks.length > 0;
  }

  append(encoded: string): void {
    const pcm = base64Bytes(encoded);
    let offset = 0;
    while (offset < pcm.byteLength) {
      if (this.length === MAX_PCM_BYTES) {
        const end = splitAt(this.partial, this.length);
        this.chunks.push(this.partial.slice(0, end));
        this.partial.copyWithin(0, end, this.length);
        this.length -= end;
      }
      const count = Math.min(pcm.byteLength - offset, MAX_PCM_BYTES - this.length);
      this.partial.set(pcm.subarray(offset, offset + count), this.length);
      this.length += count;
      offset += count;
    }
  }

  async transcribe(
    recognize: (wav: Uint8Array) => Promise<{ text: string; cloud: boolean }>,
    signal: AbortSignal,
  ): Promise<string> {
    if (this.length) {
      this.chunks.push(this.partial.slice(0, this.length));
      this.length = 0;
    }
    for (let index = this.transcripts.length; index < this.chunks.length; index += 1) {
      signal.throwIfAborted();
      const chunk = this.chunks[index];
      if (!chunk) break;
      // Zero PCM is silence. If a recognizer returns blank for recorded sound, retain it for retry.
      if (!chunk.some((byte) => byte !== 0)) {
        this.transcripts.push("");
        continue;
      }
      const result = await recognize(encodeVoiceServerWav(chunk, SAMPLE_RATE));
      signal.throwIfAborted();
      if (!result.text.trim()) throw new Error("Empty dictation transcript");
      this.transcripts.push(result.text);
      this.usedCloud ||= result.cloud;
    }
    return joinSegments(this.transcripts);
  }
}

/** Each operation has its own deadline. The enclosing recording can take as long as its parts need. */
export async function withDictationDeadline<T>(
  parent: AbortSignal,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, timeoutMs);
  try {
    const result = await run(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timeout);
    parent.removeEventListener("abort", abort);
  }
}
