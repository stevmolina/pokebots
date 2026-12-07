/**
 * Text checks of a Gemini Live call, ported from Voice Lab (`stevmolina/voice-lab`, src/fronts/gemini-live.ts and
 * src/session.ts). They read the transcripts that Gemini sends with the audio, so the call can catch a reply that
 * promised a lookup but did not call the agent, a result that was not spoken, a reworded copy of a running request,
 * and the language that the caller speaks now.
 */

/** Words that Gemini says when it promises to look something up. */
const PROMISE =
  /\b(let me (check|look|see|find|inspect|take a look|pull)|i'?ll (check|look|find|ask)|checking (that|now|your|on)|one (sec|second|moment)|d[eé]jame (revisar|ver|chequear|buscar)|voy a (revisar|ver|chequear|buscar|consultar)|un momento|reviso|deixa eu (ver|verificar)|je (vais )?v[eé]rifie|einen moment|ich (schaue|sehe) nach)\b/i;

/** A promise to look something up, and nothing more: "Let me check that." but not "Let me see, it is four." */
export function promisesLookup(spoken: string): boolean {
  const text = spoken.trim();
  return text.length > 0 && text.length <= 60 && PROMISE.test(text);
}

const STOP = new Set([
  "that",
  "this",
  "there",
  "they",
  "their",
  "with",
  "from",
  "have",
  "your",
  "about",
  "which",
  "were",
  "what",
  "when",
  "into",
  "also",
  "most",
  "some",
  "than",
  "then",
  "them",
  "these",
  "those",
  "would",
  "could",
  "should",
  "been",
  "being",
  "here",
  "just",
  "only",
  "inside",
  "currently",
  "files",
  "file",
]);

function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]{4,}|\d+/gu)
      ?.filter((word) => !STOP.has(word)) ?? [],
  );
}

/** True when the spoken turn carries the agent result: two of its distinctive words, or one for a very short result. */
export function turnCoversResult(spoken: string, result: string): boolean {
  const want = contentWords(result);
  if (want.size === 0) return true;
  const have = contentWords(spoken);
  let hits = 0;
  for (const word of want) if (have.has(word)) hits++;
  return hits >= Math.min(2, want.size);
}

const FILLER = new Set([
  "can",
  "you",
  "the",
  "for",
  "and",
  "please",
  "tell",
  "what",
  "how",
  "many",
  "much",
  "are",
  "inside",
  "local",
  "check",
  "look",
  "find",
  "list",
  "show",
  "give",
  "about",
  "with",
  "this",
  "that",
  "from",
  "into",
  "its",
  "ask",
  "agent",
  "repo",
  "repos",
  "repository",
  "repositories",
  "folder",
  "directory",
  "project",
  "projects",
  "workspace",
  "user",
  "user's",
  "my",
]);

function requestWords(request: string): Set<string> {
  const words = request.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(words.filter((word) => !FILLER.has(word)));
}

/** Two agent requests ask for the same thing when most of their words are the same. */
export function similarRequests(a: string, b: string): boolean {
  const left = requestWords(a);
  const right = requestWords(b);
  if (left.size === 0 || right.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let both = 0;
  for (const word of left) if (right.has(word)) both++;
  return both / Math.max(left.size, right.size) >= 0.75;
}

const LATIN: readonly [string, RegExp][] = [
  [
    "Spanish",
    /\b(hola|gracias|qué|cuál|cuáles|cuándo|dónde|cómo|está|están|es|son|los|las|una|uno|con|por|para|pero|eso|esto|del|podés|puedes|decir|frase|cambiemos|español|y|el|la)\b|[ñ¿¡]/giu,
  ],
  ["Portuguese", /\b(olá|obrigad[oa]|você|não|está|são|uma|um|com|para|mas|isso|isto|do|da|eu|meu|minha)\b|[ãõç]/giu],
  ["French", /\b(bonjour|merci|vous|est|sont|une|avec|pour|mais|cela|ceci|du|je|mon|ma|les|des|qu'est|c'est)\b/giu],
  ["German", /\b(hallo|danke|sie|ist|sind|eine|ein|mit|für|aber|das|ich|mein|meine|nicht|und|der|die)\b|[ß]/giu],
  ["Italian", /\b(ciao|grazie|sono|una|uno|con|per|ma|questo|questa|io|mio|mia|non|gli|che|della)\b/giu],
  [
    "English",
    /\b(hey|hi|hello|thanks|the|is|are|a|an|with|for|but|that|this|of|i|my|you|your|what|how|can|tell|me|and|please)\b/giu,
  ],
];

const SCRIPTS: readonly [string, RegExp][] = [
  ["Japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["Korean", /\p{Script=Hangul}/u],
  ["Chinese", /\p{Script=Han}/u],
  ["Russian", /\p{Script=Cyrillic}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Hebrew", /\p{Script=Hebrew}/u],
];

/**
 * The language of what the caller said, by its script or its most common words, or null when the text is too
 * short to tell. A Spanish caller gets Spanish even after an English agent result: Voice Lab found that "the user's
 * language" alone let the model drift, so the call names the language.
 */
export function callerLanguage(heard: string): string | null {
  const text = heard.trim();
  if (!text) return null;
  for (const [language, script] of SCRIPTS) if (script.test(text)) return language;
  let best: string | null = null;
  let bestHits = 0;
  for (const [language, words] of LATIN) {
    const hits = text.match(words)?.length ?? 0;
    if (hits > bestHits) {
      best = language;
      bestHits = hits;
    }
  }
  return bestHits >= 2 ? best : null;
}
