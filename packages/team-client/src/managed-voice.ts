import {
  decodeManagedVoiceStatus,
  decodeManagedVoiceText,
  MANAGED_VOICE_DICTATION_TIMEOUT_MS,
  MANAGED_VOICE_NOTICE_VERSION,
  MANAGED_VOICE_PATH,
  type ManagedVoiceCommand,
  type ManagedVoiceCorrection,
  managedVoiceTerms,
} from "@pokebots/contracts/managed-voice";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { geminiLiveField } from "@pokebots/contracts/team-protocol/gemini-live-v1";
import { sourceText } from "@pokebots/i18n/source";
import { bytesToBase64 } from "./base64";

export function managedVoiceRequest(body?: ManagedVoiceCommand, signal?: AbortSignal): RequestInit {
  const notice = { "X-OpenBot-Voice-Notice": MANAGED_VOICE_NOTICE_VERSION };
  return body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json", ...notice },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      }
    : { method: "GET", headers: notice };
}

export function managedVoiceToken(value: unknown) {
  if (
    !isDynamicRecord(value) ||
    typeof value.expiresAt !== "number" ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.taskSetup !== true
  )
    throw new Error(sourceText("error.voice.live.disconnected"));
  return {
    token: geminiLiveField(value, "token"),
    taskSetup: true,
    expiresAt: value.expiresAt,
    terms: managedVoiceTerms(value.terms),
  };
}

export function createManagedVoiceClient(
  fetcher: (path: string, init: RequestInit) => Promise<Response>,
  path = MANAGED_VOICE_PATH,
) {
  async function request<T>(init: RequestInit, decode: (value: unknown) => T, timeoutMs = 12_000): Promise<T> {
    const response = await fetcher(path, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
    if (!response.ok)
      throw new Error(
        sourceText(response.status === 429 ? "error.voice.managedLimit" : "error.voice.managedUnavailable"),
      );
    return decode(await response.json());
  }

  return {
    status: () => request(managedVoiceRequest(), decodeManagedVoiceStatus),
    transcribe: (audio: Uint8Array, terms: readonly string[], signal?: AbortSignal, language?: string) =>
      request(
        managedVoiceRequest(
          {
            action: "dictation",
            audio: bytesToBase64(audio),
            terms: managedVoiceTerms(terms),
            ...(language ? { language } : {}),
          },
          signal,
        ),
        decodeManagedVoiceText,
        MANAGED_VOICE_DICTATION_TIMEOUT_MS + 15_000,
      ),
    token: () => request(managedVoiceRequest({ action: "live" }), managedVoiceToken),
    learn: (correction: ManagedVoiceCorrection) =>
      request(managedVoiceRequest({ action: "learn", ...correction }), () => undefined),
  };
}
