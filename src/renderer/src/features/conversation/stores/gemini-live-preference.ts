import { createSignal } from "solid-js";

// The storage keys keep their first names, so a choice saved in a browser before stays.
const GEMINI_STORAGE_KEY = "pokebots:web-gemini-live";
const GEMINI_TIMINGS_STORAGE_KEY = "pokebots:web-gemini-live-timings";

/**
 * Gemini 4 Live is the main live voice: a browser or a desktop app that never chose uses it on each host that
 * serves it (`gemini-live-v1`, which needs the host's own `POKEBOTS_GEMINI_LIVE=1` and Gemini key). It became the default
 * after it passed the Voice Lab clips in `scripts/gemini-live-voice-e2e.ts`. A saved choice wins.
 */
const GEMINI_LIVE_DEFAULT = true;

function readStoredSwitch(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "true";
  } catch {
    return fallback;
  }
}

function writeStoredSwitch(key: string, enabled: boolean): void {
  try {
    window.localStorage.setItem(key, String(enabled));
  } catch {
    // When storage is blocked, the choice applies to this page.
  }
}

const [geminiEnabled, setGeminiEnabled] = createSignal(readStoredSwitch(GEMINI_STORAGE_KEY, GEMINI_LIVE_DEFAULT));
export const useGeminiLive = geminiEnabled;

export function setGeminiLive(enabled: boolean): void {
  setGeminiEnabled(enabled);
  writeStoredSwitch(GEMINI_STORAGE_KEY, enabled);
}

const [geminiTimings, setGeminiTimings] = createSignal(readStoredSwitch(GEMINI_TIMINGS_STORAGE_KEY, false));
/** Whether a Gemini Live call shows its timings and cost under the voice pill. Off until the user turns it on. */
export const useGeminiLiveTimings = geminiTimings;

export function setGeminiLiveTimings(enabled: boolean): void {
  setGeminiTimings(enabled);
  writeStoredSwitch(GEMINI_TIMINGS_STORAGE_KEY, enabled);
}
