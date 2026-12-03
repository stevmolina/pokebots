import { timingSafeEqual } from "node:crypto";
import { VOICE_AUDIO_LIMITS } from "@pokebots/contracts/ipc-voice";
import { decodeVoiceServerWav } from "@pokebots/contracts/voice-server";

const GATEWAY = "https://ai-gateway.vercel.sh";
const PROMOTION_END = Date.parse("2027-01-01T00:00:00Z");
const DEFAULT_VOICE = "933563129e564b19a115bedd57b7406a";
const WAV_LIMIT = 44 + 32_000 * VOICE_AUDIO_LIMITS.maximumSeconds;
const REQUEST_LIMIT = WAV_LIMIT + 16_384;
const MAX_INPUT_BYTES = 16_000;

const MODELS = {
  transcription: {
    id: "fish-audio/transcribe-2-pro",
    task: "automatic-speech-recognition",
    price: "transcription_duration_cost_per_second",
  },
  speech: { id: "fish-audio/s3-pro", task: "text-to-speech", price: "speech_input_character_cost" },
};

interface Configuration {
  gatewayKey: string;
  serverKey: string;
  voice: string;
}

interface GatewayResult {
  data?: Array<{ id: string; pricing?: { input?: string; [metric: string]: string | undefined } }>;
  text?: string;
  audio?: string;
}

function fail(status: number, message: string): Response {
  return Response.json({ error: { message } }, { status });
}

function authorized(request: Request, key: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function gatewayCall(
  fetcher: typeof fetch,
  key: string,
  modality: keyof typeof MODELS,
  body: { audio: string; mediaType: "audio/wav" } | { text: string; voice: string; outputFormat: "wav" },
  signal: AbortSignal,
  now: () => number,
): Promise<Response | GatewayResult> {
  const model = MODELS[modality];
  // Recheck the public price before every generation, and stop if the offer cannot be verified.
  const catalog = await fetcher(`${GATEWAY}/v1/models`, { cache: "no-store", redirect: "error", signal });
  if (!catalog.ok) return fail(503, "Fish Audio pricing is unavailable.");
  const list: GatewayResult = await catalog.json();
  const pricing = Array.isArray(list.data) ? list.data.find((entry) => entry?.id === model.id)?.pricing : undefined;
  if (now() >= PROMOTION_END || pricing?.[model.price] !== "0" || pricing.input !== "0") {
    return fail(503, "The free Fish Audio offer is unavailable.");
  }
  const response = await fetcher(`${GATEWAY}/v4/ai/${modality}-model`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "ai-gateway-protocol-version": "0.0.1",
      [`ai-${modality}-model-specification-version`]: "4",
      "ai-model-id": model.id,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal,
  });
  if (!response.ok) return fail(502, "The Fish Audio gateway request failed.");
  const result: GatewayResult = await response.json();
  return result;
}

export function startFishVoiceServer(
  config: Configuration,
  options: { hostname?: string; port?: number; fetcher?: typeof fetch; now?: () => number } = {},
) {
  const { gatewayKey, serverKey, voice } = config;
  if (!gatewayKey || serverKey.length < 32 || serverKey === gatewayKey || !/^[a-f0-9]{32}$/i.test(voice)) {
    throw new Error(
      "Set a Vercel Gateway key, a separate voice server key of at least 32 characters, and a valid Fish Audio voice ID.",
    );
  }
  const { hostname = "127.0.0.1", port = 8788, fetcher = fetch, now = Date.now } = options;
  return Bun.serve({
    hostname,
    port,
    maxRequestBodySize: REQUEST_LIMIT,
    idleTimeout: 120,
    async fetch(request) {
      if (!authorized(request, serverKey)) return fail(401, "The voice server key is invalid.");
      if (now() >= PROMOTION_END) return fail(503, "The free Fish Audio offer has ended.");
      const path = new URL(request.url).pathname;
      if (request.method === "GET" && path === "/v1/models") {
        return Response.json({ data: Object.values(MODELS).map(({ id, task }) => ({ id, task })) });
      }
      if (request.method === "GET" && path === "/v1/audio/voices") return Response.json({ voices: [voice] });
      if (request.method !== "POST") return fail(404, "Voice route not found.");
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]);
      if (path === "/v1/audio/transcriptions") {
        const form = await request.formData().catch(() => null);
        const file = form?.get("file");
        if (!(file instanceof File) || file.size > WAV_LIMIT || form?.get("model") !== MODELS.transcription.id) {
          return fail(400, "A WAV recording and the Fish Audio transcription model are required.");
        }
        const audio = Buffer.from(await file.arrayBuffer());
        if (!isWav(audio)) return fail(400, "A WAV recording is required.");
        const result = await gatewayCall(
          fetcher,
          gatewayKey,
          "transcription",
          {
            audio: audio.toString("base64"),
            mediaType: "audio/wav",
          },
          signal,
          now,
        );
        if (result instanceof Response) return result;
        if (typeof result.text !== "string") return fail(502, "Fish Audio returned an invalid transcript.");
        const transcript = result.text.replace(/<\|speaker:\d+\|>/g, " ").trim();
        return Response.json({ text: transcript });
      }
      if (path === "/v1/audio/speech") {
        const body: { input?: string; model?: string; voice?: string; response_format?: string } | null = await request
          .json()
          .catch(() => null);
        const input = body?.input;
        if (
          typeof input !== "string" ||
          !input.trim() ||
          Buffer.byteLength(input) > MAX_INPUT_BYTES ||
          body?.model !== MODELS.speech.id ||
          body.voice !== voice ||
          body.response_format !== "wav"
        ) {
          return fail(400, "Speech requires text, the Fish Audio speech model, the configured voice, and WAV output.");
        }
        const result = await gatewayCall(
          fetcher,
          gatewayKey,
          "speech",
          { text: input, voice, outputFormat: "wav" },
          signal,
          now,
        );
        if (result instanceof Response) return result;
        if (typeof result.audio !== "string") return fail(502, "Fish Audio returned invalid WAV audio.");
        const audio = Buffer.from(result.audio, "base64");
        if (!decodeVoiceServerWav(audio)) return fail(502, "Fish Audio returned invalid WAV audio.");
        return new Response(audio, { headers: { "Content-Type": "audio/wav" } });
      }
      return fail(404, "Voice route not found.");
    },
    error() {
      return fail(502, "The voice gateway is unavailable.");
    },
  });
}

function isWav(audio: Buffer): boolean {
  return audio.length > 44 && audio.toString("ascii", 0, 4) === "RIFF" && audio.toString("ascii", 8, 12) === "WAVE";
}

if (import.meta.main) {
  const server = startFishVoiceServer({
    gatewayKey: process.env.AI_GATEWAY_API_KEY?.trim() ?? "",
    serverKey: process.env.OPENBOT_FISH_VOICE_KEY?.trim() ?? "",
    voice: process.env.OPENBOT_FISH_VOICE_ID?.trim() || DEFAULT_VOICE,
  });
  process.stdout.write(`Fish Audio voice server listening at ${server.url}v1\n`);
}
