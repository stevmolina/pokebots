// Shared voice dictionary: custom words that dictation must hear and spell in one way.
// Pure and deterministic, so desktop, host and clients clean text in the same way.

import { isDynamicRecord } from "./runtime-values";

export interface VoiceDictionaryEntry {
  term: string;
  aliases: string[];
  source: "manual" | "auto";
  count: number;
  updatedAt: number;
}

export interface VoiceDictionary {
  version: 1;
  autoLearn: boolean;
  aiCleanup: boolean;
  entries: VoiceDictionaryEntry[];
}

export interface VoiceDictionarySnapshot {
  dictionary: VoiceDictionary;
  workspaceTerms: string[];
  aiCleanupAvailable: boolean;
}

export interface VoiceDictionaryLearnInput {
  raw: string;
  edited: string;
  managedAccountId?: string;
}

export interface VoiceDictionaryCleanupInput {
  text: string;
}

export const VOICE_DICTIONARY_LIMITS = {
  maxEntries: 200,
  maxTermLength: 64,
  maxAliasesPerEntry: 12,
  maxAliasLength: 64,
  maxWorkspaceTerms: 80,
} as const;

export const DEFAULT_VOICE_DICTIONARY: VoiceDictionary = { version: 1, autoLearn: true, aiCleanup: false, entries: [] };

const COMMON_WORDS = new Set([
  "deploy",
  "resource",
  "resources",
  "pocket",
  "poker",
  "hello",
  "hola",
  "speech",
  "text",
  "test",
  "check",
  "open",
  "super",
  "alo",
  "halo",
  "the",
  "a",
  "an",
  "and",
  "or",
  "but",
  "for",
  "with",
  "this",
  "that",
  "from",
  "have",
  "has",
  "will",
  "would",
  "can",
  "could",
  "should",
  "please",
  "thanks",
  "thank",
  "yes",
  "no",
  "ok",
  "okay",
  "now",
  "then",
  "when",
  "what",
  "where",
  "which",
  "there",
  "here",
  "about",
  "general",
  "default",
  "assistant",
  "chat",
  "new",
  "main",
  "home",
  "work",
  "team",
  "group",
  "channel",
  "direct",
  "message",
  "hola",
  "gracias",
  "por",
  "favor",
  "para",
  "con",
  "una",
  "uno",
  "los",
  "las",
  "del",
  "que",
  "esto",
  "esta",
  "como",
  "cuando",
  "openbot",
  "bot",
  "bots",
  "app",
  "web",
  "api",
  "url",
  "file",
  "code",
  "data",
  "user",
  "users",
  "time",
  "day",
  "today",
  "is",
  "are",
  "was",
  "were",
  "it",
  "its",
  "in",
  "at",
  "to",
  "of",
  "an",
  "the",
  "and",
  "or",
  "on",
  "for",
  "with",
  "this",
  "that",
  "i",
  "you",
  "he",
  "she",
  "we",
  "they",
  "my",
  "your",
  "our",
  "me",
  "him",
  "her",
  "us",
  "them",
  "be",
  "been",
  "am",
  "do",
  "does",
  "did",
  "so",
  "if",
  "as",
  "by",
]);

const GENERIC_WORKSPACE = new Set(["general", "default", "assistant", "chat", "home", "main", "inbox", "support"]);
const FUNCTION_WORDS = new Set([
  "is",
  "are",
  "was",
  "were",
  "it",
  "its",
  "in",
  "at",
  "to",
  "of",
  "an",
  "the",
  "and",
  "or",
  "for",
  "with",
  "this",
  "that",
  "i",
  "you",
  "he",
  "she",
  "we",
  "they",
  "my",
  "your",
  "our",
  "me",
  "him",
  "her",
  "us",
  "them",
  "be",
  "been",
  "am",
  "do",
  "does",
  "did",
  "so",
  "if",
  "as",
  "by",
  "a",
]);

export function normalizeVoiceText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function isVoiceDictionaryEntry(value: unknown): value is VoiceDictionaryEntry {
  return (
    isDynamicRecord(value) &&
    typeof value.term === "string" &&
    value.term.length > 0 &&
    value.term.length <= VOICE_DICTIONARY_LIMITS.maxTermLength &&
    Array.isArray(value.aliases) &&
    value.aliases.every((a) => typeof a === "string" && a.length <= VOICE_DICTIONARY_LIMITS.maxAliasLength) &&
    (value.source === "manual" || value.source === "auto") &&
    typeof value.count === "number" &&
    Number.isFinite(value.count) &&
    value.count >= 0 &&
    typeof value.updatedAt === "number" &&
    Number.isFinite(value.updatedAt)
  );
}

export function isVoiceDictionary(value: unknown): value is VoiceDictionary {
  return (
    isDynamicRecord(value) &&
    value.version === 1 &&
    typeof value.autoLearn === "boolean" &&
    typeof value.aiCleanup === "boolean" &&
    Array.isArray(value.entries) &&
    value.entries.every(isVoiceDictionaryEntry)
  );
}

export function isVoiceDictionarySnapshot(value: unknown): value is VoiceDictionarySnapshot {
  return (
    isDynamicRecord(value) &&
    isVoiceDictionary(value.dictionary) &&
    Array.isArray(value.workspaceTerms) &&
    value.workspaceTerms.every((t) => typeof t === "string") &&
    typeof value.aiCleanupAvailable === "boolean"
  );
}

export function normalizeVoiceDictionary(value: unknown): VoiceDictionary {
  if (!isDynamicRecord(value)) return { ...DEFAULT_VOICE_DICTIONARY, entries: [] };
  const entries: VoiceDictionaryEntry[] = [];
  const seen = new Map<string, VoiceDictionaryEntry>();
  if (Array.isArray(value.entries)) {
    for (const raw of value.entries) {
      if (!isVoiceDictionaryEntry(raw)) continue;
      const term = raw.term.trim().slice(0, VOICE_DICTIONARY_LIMITS.maxTermLength);
      if (!term) continue;
      const key = normalizeVoiceText(term);
      const aliases: string[] = [];
      for (const alias of raw.aliases) {
        const clean = alias.trim().slice(0, VOICE_DICTIONARY_LIMITS.maxAliasLength);
        if (!clean || normalizeVoiceText(clean) === key) continue;
        if (!aliases.some((a) => normalizeVoiceText(a) === normalizeVoiceText(clean))) aliases.push(clean);
        if (aliases.length >= VOICE_DICTIONARY_LIMITS.maxAliasesPerEntry) break;
      }
      const existing = seen.get(key);
      if (existing) {
        for (const a of aliases)
          if (!existing.aliases.some((x) => normalizeVoiceText(x) === normalizeVoiceText(a))) existing.aliases.push(a);
        existing.aliases = existing.aliases.slice(0, VOICE_DICTIONARY_LIMITS.maxAliasesPerEntry);
        existing.count = Math.max(existing.count, Math.floor(raw.count));
        existing.updatedAt = Math.max(existing.updatedAt, raw.updatedAt);
        if (raw.source === "manual") existing.source = "manual";
        continue;
      }
      const entry: VoiceDictionaryEntry = {
        term,
        aliases,
        source: raw.source,
        count: Math.max(0, Math.floor(raw.count)),
        updatedAt: raw.updatedAt,
      };
      seen.set(key, entry);
      entries.push(entry);
      if (entries.length >= VOICE_DICTIONARY_LIMITS.maxEntries) break;
    }
  }
  return {
    version: 1,
    autoLearn: typeof value.autoLearn === "boolean" ? value.autoLearn : DEFAULT_VOICE_DICTIONARY.autoLearn,
    aiCleanup: typeof value.aiCleanup === "boolean" ? value.aiCleanup : DEFAULT_VOICE_DICTIONARY.aiCleanup,
    entries,
  };
}

export function normalizeVoiceDictionarySnapshot(value: unknown): VoiceDictionarySnapshot {
  if (!isDynamicRecord(value))
    return { dictionary: { ...DEFAULT_VOICE_DICTIONARY, entries: [] }, workspaceTerms: [], aiCleanupAvailable: false };
  const workspaceTerms = Array.isArray(value.workspaceTerms)
    ? value.workspaceTerms
        .filter((t): t is string => typeof t === "string")
        .slice(0, VOICE_DICTIONARY_LIMITS.maxWorkspaceTerms)
    : [];
  return {
    dictionary: normalizeVoiceDictionary(value.dictionary),
    workspaceTerms,
    aiCleanupAvailable: value.aiCleanupAvailable === true,
  };
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const above = prev[j] ?? i;
      const left = cur[j - 1] ?? j;
      const diag = prev[j - 1] ?? 0;
      cur.push(Math.min(above + 1, left + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return prev[b.length] ?? Math.max(a.length, b.length);
}

function bigramDice(a: string, b: string): number {
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  let hit = 0;
  for (const [g, n] of ga) hit += Math.min(n, gb.get(g) ?? 0);
  const total = Math.max(1, a.length - 1) + Math.max(1, b.length - 1);
  return (2 * hit) / total;
}

interface WordTok {
  text: string;
  start: number;
  end: number;
  norm: string;
}
function wordsOf(text: string): WordTok[] {
  const out: WordTok[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu))
    out.push({ text: m[0], start: m.index, end: m.index + m[0].length, norm: normalizeVoiceText(m[0]) });
  return out;
}

function cleanSegment(
  text: string,
  entries: readonly VoiceDictionaryEntry[],
  workspaceTerms: readonly string[],
): string {
  if (!text) return text;
  // Build lookup maps.
  const aliasSingle = new Map<string, string>();
  const aliasBigram = new Map<string, string>();
  const termByNorm = new Map<string, string>();
  const terms: { term: string; norm: string; compact: string }[] = [];
  const addTerm = (term: string) => {
    if (!termByNorm.has(normalizeVoiceText(term))) {
      termByNorm.set(normalizeVoiceText(term), term);
      terms.push({ term, norm: normalizeVoiceText(term), compact: normalizeVoiceText(term).replace(/[^a-z0-9]/g, "") });
    }
  };
  for (const e of entries) {
    addTerm(e.term);
    for (const alias of e.aliases) {
      const n = normalizeVoiceText(alias);
      const parts = n.split(" ");
      if (parts.length === 2) {
        aliasBigram.set(n, e.term);
        aliasSingle.set(parts.join(""), e.term);
      } else if (parts.length === 1) aliasSingle.set(n, e.term);
    }
    // Term itself as bigram source for workspace-like? No.
  }
  for (const t of workspaceTerms) addTerm(t);
  // Workspace terms also act as canonical targets with no aliases.
  const toks = wordsOf(text);
  if (!toks.length) return text;
  const replacements = new Map<number, { endTok: number; replacement: string }>();
  // Pass 1: exact bigram alias, exact single alias, accent term, concat fuzzy, single fuzzy. Greedy left to right.
  let i = 0;
  while (i < toks.length) {
    if (replacements.has(i)) {
      i++;
      continue;
    }
    const tok = toks[i];
    if (!tok) {
      i++;
      continue;
    }
    const nextTok = toks[i + 1];
    // bigram exact
    if (nextTok) {
      const bigram = `${tok.norm} ${nextTok.norm}`;
      const hit = aliasBigram.get(bigram);
      if (hit) {
        replacements.set(i, { endTok: i + 1, replacement: hit });
        i += 2;
        continue;
      }
    }
    // single alias exact
    const singleAlias = aliasSingle.get(tok.norm);
    if (singleAlias) {
      replacements.set(i, { endTok: i, replacement: singleAlias });
      i++;
      continue;
    }
    // accent-insensitive exact term
    const exactTerm = termByNorm.get(tok.norm);
    if (exactTerm && exactTerm !== tok.text) {
      replacements.set(i, { endTok: i, replacement: exactTerm });
      i++;
      continue;
    }
    // 2-word concat fuzzy
    if (nextTok && !FUNCTION_WORDS.has(tok.norm) && !FUNCTION_WORDS.has(nextTok.norm)) {
      const concat = `${tok.norm}${nextTok.norm}`.replace(/[^a-z0-9]/g, "");
      let best: { term: string; d: number } | null = null;
      for (const t of terms) {
        if (t.compact.length < 5 || concat.length < 5) continue;
        if (normalizeVoiceText(t.term) === `${tok.norm} ${nextTok.norm}`) continue;
        const d = editDistance(concat, t.compact);
        if (d <= 1 && (!best || d < best.d)) best = { term: t.term, d };
      }
      if (best) {
        replacements.set(i, { endTok: i + 1, replacement: best.term });
        i += 2;
        continue;
      }
    }
    // single fuzzy
    if (!COMMON_WORDS.has(tok.norm) && tok.norm.length >= 3) {
      const tokCompact = tok.norm.replace(/[^a-z0-9]/g, "");
      let best: { term: string; d: number } | null = null;
      for (const t of terms) {
        if (t.compact.length < 5) continue;
        if (t.compact[0] !== tokCompact[0]) continue;
        const d = editDistance(tokCompact, t.compact);
        if (d <= 1 && editDistance(tok.norm, t.norm) <= 1 && (!best || d < best.d)) best = { term: t.term, d };
      }
      if (best && best.term !== tok.text) {
        replacements.set(i, { endTok: i, replacement: best.term });
        i++;
        continue;
      }
    }
    i++;
  }
  if (!replacements.size) return text;
  let out = "";
  let last = 0;
  // Rebuild using token indices.
  const sorted = [...replacements.entries()].sort((a, b) => a[0] - b[0]);
  for (const [startTok, r] of sorted) {
    const startWord = toks[startTok];
    const endWord = toks[r.endTok];
    if (!startWord || !endWord) continue;
    out += text.slice(last, startWord.start) + r.replacement;
    last = endWord.end;
  }
  out += text.slice(last);
  return out;
}

export function applyVoiceDictionaryCleanup(
  text: string,
  entries: readonly VoiceDictionaryEntry[],
  workspaceTerms: readonly string[] = [],
): string {
  if (!text || (!entries.length && !workspaceTerms.length)) return text;
  const parts: { text: string; prot: boolean }[] = [];
  const re = /(https?:\/\/\S+|www\.\S+|`[^`]*`)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start), prot: false });
    parts.push({ text: m[0], prot: true });
    last = start + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), prot: false });
  if (!parts.length) parts.push({ text, prot: false });
  return parts
    .map((p) => {
      if (p.prot) return p.text;
      // Also protect paths inside segment: split on path-like tokens.
      const segs = p.text.split(/((?:[\w.@-]+\/)+[\w./@-]*)/g);
      return segs.map((s) => (/^(?:[\w.@-]+\/)+/.test(s) ? s : cleanSegment(s, entries, workspaceTerms))).join("");
    })
    .join("");
}

function tokenWords(text: string): string[] {
  return wordsOf(text).map((w) => w.text);
}

export function learnVoiceDictionaryFromEdit(
  rawDictated: string,
  sentText: string,
  dictionary: VoiceDictionary,
): { dictionary: VoiceDictionary; learned: string[] } {
  const next = normalizeVoiceDictionary(dictionary);
  if (!next.autoLearn) return { dictionary: next, learned: [] };
  const raw = tokenWords(rawDictated);
  const edited = tokenWords(sentText);
  if (!raw.length || !edited.length) return { dictionary: next, learned: [] };
  // LCS on normalized words.
  const rn = raw.map(normalizeVoiceText);
  const en = edited.map(normalizeVoiceText);
  const dp: number[][] = Array.from({ length: rn.length + 1 }, () => new Array<number>(en.length + 1).fill(0));
  for (let i = rn.length - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = en.length - 1; j >= 0; j--) {
      row[j] = rn[i] === en[j] ? (nextRow[j + 1] ?? 0) + 1 : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const matches: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < rn.length && j < en.length) {
    if (rn[i] === en[j]) {
      matches.push([i, j]);
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) i++;
    else j++;
  }
  matches.push([rn.length, en.length]);
  const learned: string[] = [];
  let prevR = -1;
  let prevE = -1;
  for (const [mr, me] of matches) {
    const rawSpan = raw.slice(prevR + 1, mr);
    const edSpan = edited.slice(prevE + 1, me);
    if (rawSpan.length >= 1 && rawSpan.length <= 2 && edSpan.length >= 1 && edSpan.length <= 2) {
      const sameNorm =
        rawSpan.length === edSpan.length &&
        rawSpan.every((w, k) => normalizeVoiceText(w) === normalizeVoiceText(edSpan[k] ?? ""));
      const firstEd = edSpan[0];
      if (!sameNorm && firstEd) {
        const candidate =
          edSpan.length === 1 ? firstEd : edSpan.join(edSpan.some((w) => /[A-Z]/.test(w.slice(1))) ? "" : " ");
        const existing = next.entries.find(
          (e) =>
            normalizeVoiceText(e.term) === normalizeVoiceText(candidate) ||
            normalizeVoiceText(e.term).replace(/[^a-z0-9]/g, "") ===
              normalizeVoiceText(candidate).replace(/[^a-z0-9]/g, ""),
        );
        const firstIdx = sentText.indexOf(firstEd);
        const sentenceStart = prevE < 0 || (firstIdx >= 0 && /[.!?]\s*$/.test(sentText.slice(0, firstIdx)));
        const isMixed = /[a-z]/.test(candidate) && /[A-Z]/.test(candidate.slice(1));
        const isCap = /^[A-Z]/.test(candidate) && !sentenceStart;
        const rare =
          !!existing || isMixed || isCap || (candidate.length >= 4 && !COMMON_WORDS.has(normalizeVoiceText(candidate)));
        const rawNorm = normalizeVoiceText(rawSpan.join(" ")).replace(/[^a-z0-9]/g, "");
        const candNorm = normalizeVoiceText(candidate).replace(/[^a-z0-9]/g, "");
        const overlap =
          bigramDice(rawNorm, candNorm) >= 0.3 ||
          editDistance(rawNorm, candNorm) <= Math.max(2, Math.floor(candNorm.length / 3));
        if (rare && overlap && candNorm.length >= 3 && !COMMON_WORDS.has(candNorm)) {
          const alias = rawSpan.join(" ");
          if (normalizeVoiceText(alias) !== normalizeVoiceText(candidate)) {
            if (existing) {
              if (!existing.aliases.some((a) => normalizeVoiceText(a) === normalizeVoiceText(alias)))
                existing.aliases.push(alias);
              existing.count++;
              existing.updatedAt = Date.now();
            } else {
              next.entries.push({ term: candidate, aliases: [alias], source: "auto", count: 1, updatedAt: Date.now() });
            }
            learned.push(candidate);
          }
        }
      }
    }
    prevR = mr;
    prevE = me;
  }
  const deduped = [...new Set(learned)];
  return { dictionary: normalizeVoiceDictionary(next), learned: deduped };
}

export function extractWorkspaceTerms(names: readonly string[]): string[] {
  const counts = new Map<string, { term: string; count: number }>();
  for (const name of names) {
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean.length < 3) continue;
    const key = normalizeVoiceText(clean);
    if (GENERIC_WORKSPACE.has(key)) continue;
    if (clean.split(" ").length === 1 && GENERIC_WORKSPACE.has(normalizeVoiceText(clean))) continue;
    const prev = counts.get(key);
    if (prev) prev.count++;
    else counts.set(key, { term: clean, count: 1 });
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || b.term.length - a.term.length || a.term.localeCompare(b.term))
    .map((v) => v.term)
    .slice(0, VOICE_DICTIONARY_LIMITS.maxWorkspaceTerms);
}

export function rankVoiceVocabulary(
  dictionary: VoiceDictionary,
  workspaceTerms: readonly string[] = [],
  limit = 120,
): string[] {
  const sorted = [...dictionary.entries].sort(
    (a, b) =>
      (a.source === b.source ? 0 : a.source === "manual" ? -1 : 1) ||
      b.count - a.count ||
      b.updatedAt - a.updatedAt ||
      a.term.localeCompare(b.term),
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of sorted) {
    const k = normalizeVoiceText(e.term);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e.term);
    }
  }
  for (const t of workspaceTerms) {
    const k = normalizeVoiceText(t);
    if (t && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out.slice(0, limit);
}

export function formatWhisperPrompt(terms: readonly string[]): string {
  let out = "";
  for (const t of terms) {
    const next = out ? `${out}, ${t}` : t;
    if (next.length > 600) break;
    out = next;
  }
  return out;
}

export function formatElevenLabsKeyterms(terms: readonly string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const t of terms) {
    const clean = t.replace(/[<>]/g, "").trim();
    if (!clean) continue;
    if (out.length >= 50 || total + clean.length > 1000) break;
    out.push(clean);
    total += clean.length;
  }
  return out;
}

export function formatLiveVoiceVocabularyNote(terms: readonly string[]): string {
  const top = terms
    .slice(0, 40)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!top.length) return "";
  return `Frequent names and terms the user says (hear and spell them this way): ${top.join(", ")}.`;
}
