import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANAGED_VOICE_DICTATION_TIMEOUT_MS, MANAGED_VOICE_MAX_WAV } from "@pokebots/contracts/managed-voice";
import { createManagedVoiceClient } from "@pokebots/team-client/managed-voice";
import { Effect } from "effect";
import { openSelfHostedD1 } from "../../apps/auth-api/src/self-hosted/d1-sqlite";
import { managedVoice } from "../../apps/auth-api/src/server/managed-voice";
import { dictationDraft } from "../../apps/mobile/src/features/chat/model/dictation-text";
import {
  ManagedDictationRecording,
  withDictationDeadline,
} from "../../apps/mobile/src/features/chat/model/managed-dictation";
import {
  clearPendingDictations,
  deleteServerDictations,
  removePendingDictation,
  savePendingDictation,
  usePendingDictations,
} from "../../apps/mobile/src/features/chat/model/managed-dictation-recovery";

const now = Date.now();
let currentTime = now;
const providerKey = "synthetic-dictation-key";
const fingerprint = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(providerKey))).toString(
  "hex",
);
const dir = await mkdtemp(join(tmpdir(), "pokebots-dictation-"));
const database = openSelfHostedD1(
  join(dir, "auth.sqlite"),
  new URL("../../apps/auth-api/migrations", import.meta.url).pathname,
);
const uploads: Buffer[] = [];
const providerDeadlines: number[] = [];
let liveTokens = 0;
let providerHold: { entered: () => void; finished: Promise<void> } | null = null;
const transcript = "First.";
let nextOutcome: "ok" | "timeout" | "blank" = "timeout";
let abortProvider: () => void = () => undefined;
const timeout = AbortSignal.timeout;
AbortSignal.timeout = (duration) => {
  if (duration !== MANAGED_VOICE_DICTATION_TIMEOUT_MS && duration !== 10_000) return timeout(duration);
  providerDeadlines.push(duration);
  const controller = new AbortController();
  abortProvider = () => controller.abort(new DOMException("Test provider deadline", "TimeoutError"));
  return controller.signal;
};

const client = createManagedVoiceClient((path, init) =>
  Effect.runPromise(
    managedVoice(
      new Request(new URL(path, "https://test.invalid"), init),
      "test-account",
      {
        DB: database.d1,
        MANAGED_VOICE_GEMINI_KEY: providerKey,
        MANAGED_VOICE_GEMINI_FREE_VERIFIED: `${now + 86_400_000} ${fingerprint}`,
      },
      async (_url, providerInit) => {
        if (typeof providerInit.body !== "string") throw new Error("Missing provider JSON");
        const providerBody = JSON.parse(providerInit.body);
        if (providerBody.uses === 1) {
          liveTokens += 1;
          return Response.json({ name: "auth_tokens/test" });
        }
        const wav = Buffer.from(providerBody.contents[0].parts.at(-1).inlineData.data, "base64");
        assert.ok(wav.length <= MANAGED_VOICE_MAX_WAV);
        uploads.push(wav.subarray(44));
        if (providerHold) {
          providerHold.entered();
          await providerHold.finished;
        }
        if (nextOutcome === "timeout") {
          abortProvider();
          providerInit.signal?.throwIfAborted();
        }
        return Response.json({
          candidates: [
            { finishReason: "STOP", content: { parts: [{ text: nextOutcome === "blank" ? "" : transcript }] } },
          ],
        });
      },
      () => currentTime,
    ),
  ),
);

function recording(seconds: number) {
  const raw = Buffer.alloc(seconds * 32_000);
  for (let offset = 0; offset < raw.length; offset += 2) raw.writeInt16LE(1_000 + ((offset / 2) % 200), offset);
  const audio = new ManagedDictationRecording(true, "en-US", undefined);
  for (let offset = 0; offset < raw.length; offset += 3_200)
    audio.append(raw.subarray(offset, offset + 3_200).toString("base64"));
  return { audio, raw };
}

async function recognize(audio: ManagedDictationRecording) {
  const signal = new AbortController().signal;
  return await audio.transcribe(
    async (wav) => ({ ...(await client.transcribe(wav, [], signal)), cloud: true }),
    signal,
  );
}

try {
  const short = recording(2);
  await assert.rejects(recognize(short.audio));
  assert.equal(short.audio.hasAudio, true);
  nextOutcome = "blank";
  await assert.rejects(recognize(short.audio), /Empty dictation transcript/u);
  nextOutcome = "ok";
  assert.equal(await recognize(short.audio), "First.");
  assert.deepEqual(uploads, [short.raw, short.raw, short.raw]);
  await assert.rejects(recognize(recording(1).audio), /limit/u);
  assert.equal(uploads.length, 3);

  currentTime += 60_001;
  uploads.length = 0;
  const long = recording(181);
  let calls = 0;
  const controller = new AbortController();
  async function transcribeLong(wav: Uint8Array) {
    const result = await client.transcribe(wav, [], controller.signal);
    calls += 1;
    return { text: String(calls) + result.text, cloud: true };
  }
  await assert.rejects(long.audio.transcribe(transcribeLong, controller.signal), /limit/u);
  assert.equal(calls, 3);
  currentTime += 60_001;
  const spoken = await long.audio.transcribe(transcribeLong, controller.signal);
  assert.equal(dictationDraft("Edited draft.", spoken), "Edited draft. 1First. 2First. 3First. 4First.");
  assert.equal(uploads.length, 4);
  assert.deepEqual(Buffer.concat(uploads), long.raw);
  const longUploadChunks = uploads.length;

  const silent = new ManagedDictationRecording(true, "en-US", undefined);
  silent.append(Buffer.alloc(32_000).toString("base64"));
  assert.equal(await recognize(silent), "");
  assert.equal(uploads.length, 4);

  const cancelled = recording(1).audio;
  const cancel = new AbortController();
  await assert.rejects(
    cancelled.transcribe(async () => {
      cancel.abort();
      return { text: "stale", cloud: false };
    }, cancel.signal),
  );
  assert.equal(await cancelled.transcribe(async () => ({ text: "retry", cloud: false }), controller.signal), "retry");

  const pending = recording(1).audio;
  const account = usePendingDictations.getState().generation;
  savePendingDictation("first-chat", "server-a", account, 0, pending);
  assert.equal(usePendingDictations.getState().entries.get("first-chat")?.recording, pending);
  assert.equal(usePendingDictations.getState().entries.has("second-chat"), false);
  deleteServerDictations(new Set(["server-a"]));
  savePendingDictation("first-chat", "server-a", account, 0, pending);
  assert.equal(usePendingDictations.getState().entries.size, 0);
  savePendingDictation("second-chat", "server-b", account, 0, pending);
  removePendingDictation("second-chat", pending);
  assert.equal(usePendingDictations.getState().entries.size, 0);
  clearPendingDictations();
  savePendingDictation("second-chat", "server-b", account, 0, pending);
  assert.equal(usePendingDictations.getState().entries.size, 0);

  currentTime += 60_001;
  const entered = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  providerHold = { entered: entered.resolve, finished: finished.promise };
  const running = recognize(recording(1).audio);
  await entered.promise;
  currentTime += 20_000;
  try {
    await assert.rejects(recognize(recording(1).audio), /limit/u);
  } finally {
    providerHold = null;
    finished.resolve();
  }
  await running;

  const deadline = withDictationDeadline(
    controller.signal,
    1,
    (signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
  );
  await assert.rejects(deadline, /abort/iu);
  await client.token();
  assert.equal(liveTokens, 1);
  assert.deepEqual(providerDeadlines, [...Array<number>(8).fill(MANAGED_VOICE_DICTATION_TIMEOUT_MS), 10_000]);

  const artifact = ".openbot-build/mobile-managed-dictation-e2e.json";
  await mkdir(".openbot-build", { recursive: true });
  await writeFile(
    artifact,
    JSON.stringify(
      {
        shortRetries: 2,
        longRecordingSeconds: 181,
        longUploadChunks,
        allPcmBytesPreserved: true,
        retainedAfterQuota: true,
        retainedAfterCancel: true,
        isolatedByChatAndAccount: true,
        holdsActiveSlotAfter20Seconds: true,
        dictationProviderDeadlineMs: MANAGED_VOICE_DICTATION_TIMEOUT_MS,
        liveTokenDeadlineMs: 10_000,
      },
      null,
      2,
    ),
  );
  process.stdout.write(`${artifact}\n`);
} finally {
  AbortSignal.timeout = timeout;
  database.database.close();
  await rm(dir, { recursive: true, force: true });
}
