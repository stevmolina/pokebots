import { isDynamicRecord } from "@pokebots/contracts/runtime-values";

/**
 * The hops of one caller turn, in milliseconds after the caller stopped speaking, as Voice Lab measures them
 * (`stevmolina/voice-lab`, src/session.ts). Null until the hop happens. `bargeInStop` counts from the moment the
 * caller started to speak over a reply to the moment the reply stopped.
 */
export interface GeminiLiveHops {
  turnDetect: number | null;
  firstAudio: number | null;
  toolFired: number | null;
  agentFirstToken: number | null;
  agentDone: number | null;
  finalAudio: number | null;
  bargeInStop: number | null;
}

export const GEMINI_LIVE_HOP_KEYS = [
  "turnDetect",
  "firstAudio",
  "toolFired",
  "agentFirstToken",
  "agentDone",
  "finalAudio",
  "bargeInStop",
] as const satisfies readonly (keyof GeminiLiveHops)[];

export function emptyHops(): GeminiLiveHops {
  return {
    turnDetect: null,
    firstAudio: null,
    toolFired: null,
    agentFirstToken: null,
    agentDone: null,
    finalAudio: null,
    bargeInStop: null,
  };
}

/** Tokens of the call by kind, summed over every usage report of Gemini. */
export interface GeminiLiveUsage {
  textIn: number;
  audioIn: number;
  cachedIn: number;
  textOut: number;
  audioOut: number;
}

export function emptyUsage(): GeminiLiveUsage {
  return { textIn: 0, audioIn: 0, cachedIn: 0, textOut: 0, audioOut: 0 };
}

/**
 * The paid-tier list price of Gemini 4 Live in USD per million tokens. Voice Lab's price table
 * (`stevmolina/voice-lab`, src/pricing.ts) read it from https://aistudio.google.com/docs/pricing on
 * 2026-12-07. The page lists no cached price, so cached tokens cost as text input. A key in a project without
 * billing uses the free tier, which bills $0.
 */
export const GEMINI_LIVE_PRICE = {
  textIn: 0.75,
  audioIn: 3,
  cachedIn: 0.75,
  textOut: 4.5,
  audioOut: 12,
  source: "https://aistudio.google.com/docs/pricing",
  checkedOn: "2026-12-07",
} as const;

function count(...values: unknown[]): number {
  for (const value of values) if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  return 0;
}

function byModality(details: unknown): { text: number; audio: number } {
  const total = { text: 0, audio: 0 };
  if (!Array.isArray(details)) return total;
  for (const detail of details) {
    if (!isDynamicRecord(detail)) continue;
    const tokens = count(detail.tokenCount);
    if (String(detail.modality).toUpperCase() === "AUDIO") total.audio += tokens;
    else total.text += tokens;
  }
  return total;
}

/**
 * Adds one `usageMetadata` of Gemini Live to the call's tokens. Each turn reports its whole prompt, earlier turns
 * included, and is billed for it, so the reports add up. Prompt tokens with no modality split, such as the system
 * instruction, count as text; thinking tokens bill as text output. Ported from Voice Lab's src/usage.ts.
 */
export function addGeminiUsage(total: GeminiLiveUsage, raw: unknown): GeminiLiveUsage {
  if (!isDynamicRecord(raw)) return total;
  const prompt = count(raw.promptTokenCount);
  const response = count(raw.responseTokenCount, raw.candidatesTokenCount);
  const thoughts = count(raw.thoughtsTokenCount);
  const cached = count(raw.cachedContentTokenCount);
  if (!prompt && !response && !thoughts) return total;
  const input = byModality(raw.promptTokensDetails);
  const output = byModality(raw.responseTokensDetails ?? raw.candidatesTokensDetails);
  const known = input.text + input.audio;
  let textIn = input.text + Math.max(0, prompt - (known > 0 ? known : cached));
  let audioIn = input.audio;
  // The modality split already holds the cached tokens: take them from text first, then from audio.
  if (known > 0 && cached) {
    const fromText = Math.min(cached, textIn);
    textIn -= fromText;
    audioIn = Math.max(0, audioIn - (cached - fromText));
  }
  const audioOut = output.audio + Math.max(0, response - output.text - output.audio);
  const totalCount = count(raw.totalTokenCount);
  const thinking = totalCount && totalCount < prompt + response + thoughts ? 0 : thoughts;
  return {
    textIn: total.textIn + textIn,
    audioIn: total.audioIn + audioIn,
    cachedIn: total.cachedIn + cached,
    textOut: total.textOut + output.text + thinking,
    audioOut: total.audioOut + audioOut,
  };
}

/** The list price of the call's tokens in USD. What Google bills is $0 on the free tier. */
export function estimatedUsd(usage: GeminiLiveUsage): number {
  const price = GEMINI_LIVE_PRICE;
  const usd =
    usage.textIn * price.textIn +
    usage.audioIn * price.audioIn +
    usage.cachedIn * price.cachedIn +
    usage.textOut * price.textOut +
    usage.audioOut * price.audioOut;
  return usd / 1_000_000;
}

/** What the timings panel shows: the hops of the latest caller turn and the cost of the whole call. */
export interface GeminiLiveMetrics {
  hops: GeminiLiveHops;
  usage: GeminiLiveUsage;
  /** What Gemini heard in the latest caller turn. */
  heard: string;
  /** What Gemini said since the latest caller turn. */
  said: string;
  /** The language that the replies are pinned to, in English, or null before the caller spoke. */
  language: string | null;
}
