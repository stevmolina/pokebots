import { isDynamicRecord } from "./runtime-values";
import { DEFAULT_VOICE_DICTIONARY, learnVoiceDictionaryFromEdit, normalizeVoiceText } from "./voice-dictionary";

export const MANAGED_VOICE_PATH = "/v1/me/voice";
export const MANAGED_VOICE_NOTICE_VERSION = "2";
export const MANAGED_VOICE_MAX_SECONDS = 60;
export const MANAGED_VOICE_DICTATION_TIMEOUT_MS = 45_000;
export const MANAGED_VOICE_LIVE_MS = 120_000;
export const MANAGED_VOICE_MAX_WAV = 44 + 32_000 * MANAGED_VOICE_MAX_SECONDS;

export type ManagedVoiceStatus = { dictation: boolean; live: boolean };
export type ManagedVoiceCorrection = { alias: string; term: string };
export type ManagedVoiceChoice = "cloud" | "local";

const CURRENT_CLOUD_CHOICE = `cloud-v${MANAGED_VOICE_NOTICE_VERSION}`;

/** A new disclosure expires cloud consent while retaining a decision to stay on-device. */
export function decodeManagedVoiceChoice(value: string | null): ManagedVoiceChoice | null {
  if (value === "local") return "local";
  return value === CURRENT_CLOUD_CHOICE ? "cloud" : null;
}

export function encodeManagedVoiceChoice(choice: ManagedVoiceChoice): string {
  return choice === "cloud" ? CURRENT_CLOUD_CHOICE : choice;
}

export type ManagedVoiceCommand =
  | { action: "dictation"; audio: string; terms: string[]; language?: string }
  | { action: "live" }
  | ({ action: "learn" } & ManagedVoiceCorrection);

export function decodeManagedVoiceStatus(value: unknown): ManagedVoiceStatus {
  if (isDynamicRecord(value) && typeof value.dictation === "boolean" && typeof value.live === "boolean") {
    return { dictation: value.dictation, live: value.live };
  }
  throw new Error("Invalid managed voice status.");
}

export function decodeManagedVoiceText(value: unknown): { text: string } {
  if (isDynamicRecord(value) && typeof value.text === "string" && value.text.length <= 8_000)
    return { text: value.text };
  throw new Error("Invalid managed voice transcript.");
}

export function managedVoiceTerms(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const terms = value
    .slice(0, 20)
    .filter(
      (term): term is string =>
        typeof term === "string" && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._-]{0,31}$/u.test(term),
    );
  return [...new Set(terms)].slice(0, 12);
}

const PROTECTED = new Set([
  "no",
  "si",
  "yes",
  "not",
  "never",
  "none",
  "nunca",
  "nada",
  "jamas",
  "sin",
  "ni",
  "tampoco",
  "can",
  "cannot",
  "cant",
  "won't",
  "dont",
  "do",
  "did",
  "will",
  "don't",
  "without",
]);

/** Learn spelling and spacing of a term. Edits to words, numbers and negation are left to the user. */
export function managedVoiceCorrection(value: unknown): ManagedVoiceCorrection | null {
  if (!isDynamicRecord(value)) return null;
  const { alias, term } = value;
  const pattern = /^[\p{L}\p{M}]{2,24}(?: [\p{L}\p{M}]{2,24})?$/u;
  if (typeof alias !== "string" || typeof term !== "string" || !pattern.test(alias) || !pattern.test(term)) return null;
  const normalize = (text: string) => normalizeVoiceText(text);
  if (alias === term || !/[\p{Lu}]/u.test(term)) return null;
  if ([...normalize(alias).split(" "), ...normalize(term).split(" ")].some((word) => PROTECTED.has(word))) return null;
  if (normalize(alias).replaceAll(" ", "") !== normalize(term).replaceAll(" ", "")) {
    const distinctive = /[\p{Lu}]/u.test(term.slice(1)) && /[\p{Ll}]/u.test(term);
    if (!distinctive || !learnVoiceDictionaryFromEdit(alias, term, DEFAULT_VOICE_DICTIONARY).learned.includes(term))
      return null;
  }
  return { alias, term };
}

export function inferManagedVoiceCorrection(raw: string, edited: string): ManagedVoiceCorrection | null {
  if (raw === edited || raw.length > 8000 || edited.length > 8000) return null;
  const before = raw.trim().split(/\s+/u);
  const after = edited.trim().split(/\s+/u);
  while (before.length && after.length && before[0] === after[0]) {
    before.shift();
    after.shift();
  }
  while (before.length && after.length && before.at(-1) === after.at(-1)) {
    before.pop();
    after.pop();
  }
  return managedVoiceCorrection({
    alias: before.join(" ").replace(/[,.!?;:]$/u, ""),
    term: after.join(" ").replace(/[,.!?;:]$/u, ""),
  });
}
