import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { decodeVoiceServerWav, encodeVoiceServerWav, voiceServerModelLists } from "@pokebots/contracts/voice-server";
import { startFishVoiceServer } from "./fish-voice-server";

const voice = "933563129e564b19a115bedd57b7406a";
const serverKey = "smoke-test-server-key-32-characters";
const gatewayKey = "smoke-test-gateway-key";
const transcription = "fish-audio/transcribe-2-pro";
const speech = "fish-audio/s3-pro";
const wav = encodeVoiceServerWav(new Uint8Array(32_000), 16_000);
const payload = Buffer.from(wav).toString("base64");
let now = Date.parse("2026-12-03T00:00:00Z");
let speechPrice = "0";
let catalogCalls = 0;
const submitted: string[] = [];
const fetcher: typeof fetch = Object.assign(
  async (url: string | URL | Request, options?: RequestInit) => {
    const request = new Request(url, options);
    const path = new URL(request.url).pathname;
    assert.equal(new URL(request.url).origin, "https://ai-gateway.vercel.sh");
    if (path === "/v1/models") {
      catalogCalls += 1;
      assert.equal(request.headers.get("authorization"), null);
      return Response.json({
        data: [
          { id: transcription, pricing: { input: "0", transcription_duration_cost_per_second: "0" } },
          { id: speech, pricing: { input: speechPrice, speech_input_character_cost: speechPrice } },
        ],
      });
    }
    const model = request.headers.get("ai-model-id");
    submitted.push(model ?? "missing model");
    assert.equal(request.headers.get("authorization"), `Bearer ${gatewayKey}`);
    assert.equal(request.headers.get("ai-gateway-protocol-version"), "0.0.1");
    assert.equal(request.method, "POST");
    if (model === transcription) {
      assert.equal(path, "/v4/ai/transcription-model");
      assert.equal(request.headers.get("ai-transcription-model-specification-version"), "4");
      assert.deepEqual(await request.json(), { audio: payload, mediaType: "audio/wav" });
      return Response.json({ text: "<|speaker:0|>Hello." });
    }
    assert.equal(model, speech);
    assert.equal(path, "/v4/ai/speech-model");
    assert.equal(request.headers.get("ai-speech-model-specification-version"), "4");
    assert.deepEqual(await request.json(), { text: "Hello.", voice, outputFormat: "wav" });
    return Response.json({ audio: payload });
  },
  { preconnect: fetch.preconnect },
);

const server = startFishVoiceServer({ gatewayKey, serverKey, voice }, { port: 0, fetcher, now: () => now });
const send = (path: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${serverKey}`);
  return fetch(new URL(`v1/${path}`, server.url), { ...init, headers });
};
const synthesize = () =>
  send("audio/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: speech, input: "Hello.", voice, response_format: "wav" }),
  });
try {
  assert.equal((await fetch(new URL("v1/models", server.url))).status, 401);
  assert.deepEqual(voiceServerModelLists(await (await send("models")).json()), {
    transcription: [transcription],
    speech: [speech],
  });
  assert.deepEqual(await (await send("audio/voices")).json(), { voices: [voice] });

  const recording = new FormData();
  recording.append("file", new File([new Uint8Array(wav)], "audio.wav"));
  recording.append("model", transcription);
  const transcript = await send("audio/transcriptions", { method: "POST", body: recording });
  assert.equal(transcript.status, 200);
  assert.deepEqual(await transcript.json(), { text: "Hello." });

  const speechResponse = await synthesize();
  assert.equal(speechResponse.status, 200);
  assert.equal(speechResponse.headers.get("content-type"), "audio/wav");
  assert.equal(decodeVoiceServerWav(new Uint8Array(await speechResponse.arrayBuffer()))?.sampleRate, 16_000);

  speechPrice = "0.00005";
  assert.equal((await synthesize()).status, 503);
  now = Date.parse("2027-01-01T00:00:00Z");
  assert.equal((await synthesize()).status, 503);
  assert.equal((await send("models")).status, 503);
  assert.equal(catalogCalls, 3);
  assert.deepEqual(submitted, [transcription, speech]);

  const report = {
    passed: [
      "authentication",
      "model discovery",
      "voice discovery",
      "WAV transcription",
      "WAV speech",
      "paid price blocked",
      "expired promotion blocked",
    ],
    gateway: "simulated",
  };
  await mkdir(".openbot-build/fish-voice-server", { recursive: true });
  await writeFile(".openbot-build/fish-voice-server/report.json", JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  await server.stop(true);
}
