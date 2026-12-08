// Frozen optional voice-dictionary-v1 wire contract.
// A member reads the host voice dictionary and its workspace terms. Only the owner changes
// the dictionary, learns from an edit, or runs cleanup on the host. No key leaves the host.
import { isDynamicRecord } from "../runtime-values";
import { normalizeVoiceDictionarySnapshot, type VoiceDictionarySnapshot } from "../voice-dictionary";
import { adminRoute, boolean, count, empty, fields, list, type OptionalRouteCodec, oneOf, string } from "./admin-wire";

export const VOICE_DICTIONARY_CAPABILITY = "voice-dictionary-v1";

export const VOICE_DICTIONARY_ROUTES = {
  get: "/v1/voice-dictionary",
  set: "/v1/voice-dictionary",
  learn: "/v1/voice-dictionary/learn",
  cleanup: "/v1/voice-dictionary/cleanup",
} as const;

const entry = fields(
  { term: string(64), aliases: list(string(64), 12), source: oneOf("manual", "auto"), count },
  { updatedAt: count },
);
const dictionary = fields({ version: count, autoLearn: boolean, aiCleanup: boolean, entries: list(entry, 200) });
const snapshot = fields({ dictionary, workspaceTerms: list(string(128), 80), aiCleanupAvailable: boolean });

const getOrSetRequest = (value: unknown) => {
  if (isDynamicRecord(value) && value.dictionary !== undefined) return fields({ dictionary })(value);
  return empty(value);
};

export const VOICE_DICTIONARY_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [VOICE_DICTIONARY_ROUTES.get, adminRoute(getOrSetRequest, snapshot)],
  [VOICE_DICTIONARY_ROUTES.learn, adminRoute(fields({ raw: string(100_000), edited: string(100_000) }), snapshot)],
  [VOICE_DICTIONARY_ROUTES.cleanup, adminRoute(fields({ text: string(100_000) }), fields({ text: string(100_000) }))],
]);

export function decodeVoiceDictionarySnapshotResponse(value: unknown): VoiceDictionarySnapshot {
  return normalizeVoiceDictionarySnapshot(value);
}

export function decodeVoiceDictionaryCleanupResponse(value: unknown): { text: string } {
  if (!isDynamicRecord(value) || typeof value.text !== "string") throw new Error("Invalid voice cleanup response.");
  return { text: value.text };
}
