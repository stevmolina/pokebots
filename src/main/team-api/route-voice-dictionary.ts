import {
  VOICE_DICTIONARY_CAPABILITY,
  VOICE_DICTIONARY_ROUTES,
} from "@pokebots/contracts/team-protocol/voice-dictionary-v1";
import type { VoiceDictionary, VoiceDictionarySnapshot } from "@pokebots/contracts/voice-dictionary";
import { normalizeVoiceDictionary } from "@pokebots/contracts/voice-dictionary";
import { sourceText } from "@pokebots/i18n/source";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireOwner } from "./request-helpers";

export interface TeamApiVoiceDictionary {
  snapshot(): VoiceDictionarySnapshot | Promise<VoiceDictionarySnapshot>;
  set(dictionary: VoiceDictionary): Promise<VoiceDictionarySnapshot>;
  learn(raw: string, edited: string): Promise<VoiceDictionarySnapshot>;
  cleanup(text: string): Promise<{ text: string }>;
}

/** The host voice dictionary, for members to read and the owner to change. Frozen by `voice-dictionary-v1`. */
export async function routeVoiceDictionary(
  context: TeamApiRequestContext,
  api: TeamApiVoiceDictionary | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member } = context;
  const path = url.pathname;
  const isMain = path === VOICE_DICTIONARY_ROUTES.get;
  const isLearn = path === VOICE_DICTIONARY_ROUTES.learn;
  const isCleanup = path === VOICE_DICTIONARY_ROUTES.cleanup;
  if (!isMain && !isLearn && !isCleanup) return "unmatched";
  if (!api || !capabilities.has(VOICE_DICTIONARY_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.requestFailed"));
  if (isMain && method === "GET") return json(200, await api.snapshot());
  const body = await readJson(request);
  if (isMain) {
    // A POST with no dictionary is the read that the Team API transport sends.
    if (method === "POST" && body.dictionary === undefined) return json(200, await api.snapshot());
    if (method === "PUT" || method === "POST") {
      requireOwner(member);
      if (typeof body.dictionary !== "object" || body.dictionary === null)
        throw new HttpError(400, sourceText("error.team.requestFailed"));
      return json(200, await api.set(normalizeVoiceDictionary(body.dictionary)));
    }
    return "unmatched";
  }
  requireOwner(member);
  if (isLearn) {
    if (method !== "POST" || typeof body.raw !== "string" || typeof body.edited !== "string")
      throw new HttpError(400, sourceText("error.team.requestFailed"));
    return json(200, await api.learn(body.raw, body.edited));
  }
  if (method !== "POST" || typeof body.text !== "string")
    throw new HttpError(400, sourceText("error.team.requestFailed"));
  return json(200, await api.cleanup(body.text));
}
