import { join } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  DEFAULT_VOICE_DICTIONARY,
  learnVoiceDictionaryFromEdit,
  normalizeVoiceDictionary,
  rankVoiceVocabulary,
  type VoiceDictionary,
  type VoiceDictionarySnapshot,
} from "@pokebots/contracts/voice-dictionary";
import { Effect, Result, Semaphore } from "effect";
import { isMissingFileError } from "../backend/file-errors";
import { type PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "./preference-file";
import { voiceAiCleanupAvailable } from "./voice-ai-cleanup";

/** The user voice dictionary. It is held in memory after `load`, as dictation reads it often. */
export class VoiceDictionaryStore {
  readonly #path: string;
  #dictionary: VoiceDictionary | null = null;
  #writes = Semaphore.makeUnsafe(1);

  constructor(path: string) {
    this.#path = path;
  }

  static inUserData(userData: string): VoiceDictionaryStore {
    return new VoiceDictionaryStore(join(userData, "voice-dictionary.json"));
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* Effect.result(
        readPreferenceFile(this.#path, (parsed): VoiceDictionary | null =>
          isDynamicRecord(parsed) && parsed.version === 1 ? normalizeVoiceDictionary(parsed) : null,
        ),
      );
      if (Result.isSuccess(loaded)) {
        if (loaded.success) this.#dictionary = loaded.success;
      } else if (!isMissingFileError(loaded.failure.cause) && !(loaded.failure.cause instanceof SyntaxError))
        return yield* loaded.failure;
    });
  }

  get(): VoiceDictionary {
    const current = this.#dictionary ?? DEFAULT_VOICE_DICTIONARY;
    return { ...current, entries: current.entries.map((e) => ({ ...e, aliases: [...e.aliases] })) };
  }

  snapshot(workspaceTerms: readonly string[] = []): VoiceDictionarySnapshot {
    return {
      dictionary: this.get(),
      workspaceTerms: [...workspaceTerms],
      aiCleanupAvailable: voiceAiCleanupAvailable(),
    };
  }

  readonly set = Effect.fn("VoiceDictionary.set")(function* (this: VoiceDictionaryStore, dictionary: VoiceDictionary) {
    const normalized = normalizeVoiceDictionary(dictionary);
    yield* this.#writes.withPermit(
      Effect.uninterruptible(
        writePreferenceFile(this.#path, normalized).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              this.#dictionary = normalized;
            }),
          ),
        ),
      ),
    );
    return this.get();
  }).bind(this);

  readonly learnFromEdit = Effect.fn("VoiceDictionary.learnFromEdit")(function* (
    this: VoiceDictionaryStore,
    raw: string,
    edited: string,
  ) {
    const current = this.get();
    if (!current.autoLearn) {
      const learned: string[] = [];
      return { dictionary: current, learned };
    }
    const result = learnVoiceDictionaryFromEdit(raw, edited, current);
    if (result.learned.length) yield* this.set(result.dictionary);
    return result;
  }).bind(this);

  vocabulary(workspaceTerms: readonly string[] = []): string[] {
    return rankVoiceVocabulary(this.get(), workspaceTerms);
  }
}
