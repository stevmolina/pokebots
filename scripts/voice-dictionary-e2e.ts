import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  applyVoiceDictionaryCleanup,
  DEFAULT_VOICE_DICTIONARY,
  extractWorkspaceTerms,
  formatElevenLabsKeyterms,
  formatLiveVoiceVocabularyNote,
  formatWhisperPrompt,
  learnVoiceDictionaryFromEdit,
  rankVoiceVocabulary,
  type VoiceDictionary,
} from "@pokebots/contracts/voice-dictionary";
import { Effect } from "effect";
import { cleanupTranscriptWithGemini } from "../src/main/voice-ai-cleanup";
import { VoiceDictionaryStore } from "../src/main/voice-dictionary-store";

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

const checks: CheckResult[] = [];

function assertCheck(name: string, condition: boolean, detail: string): void {
  checks.push({ name, passed: condition, detail });
  if (!condition) throw new Error(`Check failed (${name}): ${detail}`);
}

const workDir = await mkdtemp(join(tmpdir(), "pokebots-voice-dict-e2e-"));
try {
  const store = VoiceDictionaryStore.inUserData(workDir);
  await Effect.runPromise(store.load());

  // 1. Persist custom entries and reload from disk.
  const seeded: VoiceDictionary = {
    version: 1,
    autoLearn: true,
    aiCleanup: false,
    entries: [
      { term: "Pokebots", aliases: ["pocket butts", "poker butts"], source: "manual", count: 3, updatedAt: Date.now() },
      { term: "Resorsi", aliases: ["resourcey"], source: "manual", count: 2, updatedAt: Date.now() },
      { term: "OnPaice", aliases: ["on pace"], source: "manual", count: 2, updatedAt: Date.now() },
      { term: "HaloRx", aliases: ["halo rx"], source: "manual", count: 1, updatedAt: Date.now() },
      { term: "Dokploy", aliases: [], source: "manual", count: 1, updatedAt: Date.now() },
    ],
  };
  await Effect.runPromise(store.set(seeded));
  const reloaded = VoiceDictionaryStore.inUserData(workDir);
  await Effect.runPromise(reloaded.load());
  assertCheck(
    "store-roundtrip",
    reloaded.get().entries.length === 5 && reloaded.get().entries[0]?.term === "Pokebots",
    `entries=${reloaded.get().entries.length}`,
  );

  // 2. Deterministic cleanup on real Parakeet-like transcripts and URL/code protection.
  const workspaceTerms = extractWorkspaceTerms(["General", "Supertonic", "Empirical", "HaloRx"]);
  const cleaned1 = applyVoiceDictionaryCleanup(
    "Open PocketButts and check the resourcey and on pace updates on https://onpace.example.com and `docploy`.",
    reloaded.get().entries,
    workspaceTerms,
  );
  assertCheck(
    "cleanup-aliases-and-protection",
    cleaned1 === "Open Pokebots and check the Resorsi and OnPaice updates on https://onpace.example.com and `docploy`.",
    cleaned1,
  );

  const cleaned2 = applyVoiceDictionaryCleanup(
    "Deploy Halo RX on Docploy and check Pokébots.",
    reloaded.get().entries,
    workspaceTerms,
  );
  assertCheck("cleanup-bigram-fuzzy-accent", cleaned2 === "Deploy HaloRx on Dokploy and check Pokebots.", cleaned2);

  // 3. Pre-send edit learning: teaching a brand-new alias automatically.
  const editOutcome = await Effect.runPromise(
    reloaded.learnFromEdit(
      "Check the updates for empirical and resourcey.",
      "Check the updates for Empirical and Resorsi.",
    ),
  );
  assertCheck("learn-from-edit", editOutcome.learned.length >= 1, `learned=${JSON.stringify(editOutcome.learned)}`);

  const learnedFresh = learnVoiceDictionaryFromEdit(
    "Open poker butts right now",
    "Open Pokebots right now",
    DEFAULT_VOICE_DICTIONARY,
  );
  assertCheck(
    "learn-new-term-from-scratch",
    learnedFresh.learned.includes("Pokebots") &&
      learnedFresh.dictionary.entries.some((e) => e.term === "Pokebots" && e.aliases.includes("poker butts")),
    JSON.stringify(learnedFresh),
  );

  // 4. Engine hint formatters.
  const vocab = rankVoiceVocabulary(reloaded.get(), workspaceTerms);
  const whisperPrompt = formatWhisperPrompt(vocab);
  const elevenKeyterms = formatElevenLabsKeyterms(vocab);
  const liveNote = formatLiveVoiceVocabularyNote(vocab);
  assertCheck(
    "hint-formatters",
    whisperPrompt.includes("Pokebots") &&
      elevenKeyterms.includes("OnPaice") &&
      liveNote.includes("Resorsi") &&
      liveNote.includes("Supertonic"),
    JSON.stringify({ whisperPrompt, elevenKeytermsCount: elevenKeyterms.length, liveNote }),
  );

  // 5. Gemini AI cleanup fallback safety + mock happy path.
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Open Pokebots for OnPaice." }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  const aiCleaned = await cleanupTranscriptWithGemini(mockFetch, "test-key", "Open poker butts for on pace.", vocab);
  assertCheck("ai-cleanup-success", aiCleaned === "Open Pokebots for OnPaice.", aiCleaned);

  const failingFetch = async () => new Response("error", { status: 503 });
  const aiFallback = await cleanupTranscriptWithGemini(failingFetch, "test-key", "Keep original text.", vocab);
  assertCheck("ai-cleanup-fallback", aiFallback === "Keep original text.", aiFallback);

  const reportDir = resolve(".openbot-build/voice-dictionary-e2e");
  await mkdir(reportDir, { recursive: true });
  const reportPath = join(reportDir, "report.json");
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        passed: true,
        checksCount: checks.length,
        parakeetModelPresent: existsSync(
          "/Users/usuario/Library/Application Support/Pokebots/runtimes/parakeet-tdt-0.6b-v3-int8",
        ),
        checks,
      },
      null,
      2,
    ),
  );
  process.stdout.write(`voice-dictionary-e2e passed (${checks.length} checks). Report: ${reportPath}\n`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
