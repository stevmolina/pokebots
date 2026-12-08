// Optional Gemini Flash Lite cleanup of a final transcript. It never breaks dictation:
// each failure gives the input text back unchanged. The key goes only in a header.

import { Option, Schema } from "effect";

export function voiceAiCleanupAvailable(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function voiceCleanupModel(): string {
  return process.env.POKEBOTS_VOICE_CLEANUP_MODEL?.trim() || "gemini-3.5-flash-lite";
}

export async function cleanupTranscriptWithGemini(
  fetcher: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  apiKey: string,
  text: string,
  terms: readonly string[],
): Promise<string> {
  const clean = text.trim();
  if (!clean || !apiKey.trim()) return text;
  const model = voiceCleanupModel();
  const vocab = terms.slice(0, 80).join(", ");
  const prompt = [
    "Fix only misheard custom words and proper nouns from the vocabulary list, and obvious speech-to-text homophones.",
    "Preserve the exact language of the text (English, Spanish, or code-switch), its meaning and its tone.",
    "Return only the cleaned text, with no quotes and no explanation.",
    vocab ? `Vocabulary: ${vocab}` : "",
    `Text: ${clean}`,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return text;
    const body = await response.json();
    const out = extractText(body).trim();
    if (!out) return text;
    if (out.length > Math.max(clean.length * 2, clean.length + 240)) return text;
    // The model must answer with text only. Quotes around the whole answer are not text.
    if ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("`") && out.endsWith("`"))) return text;
    return out;
  } catch {
    return text;
  }
}

const GeminiPart = Schema.Struct({ text: Schema.optionalKey(Schema.String) });
const GeminiReply = Schema.Struct({
  candidates: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        content: Schema.optionalKey(Schema.Struct({ parts: Schema.optionalKey(Schema.Array(GeminiPart)) })),
      }),
    ),
  ),
});
const decodeGeminiReply = Schema.decodeUnknownOption(GeminiReply);

/** The text of the first candidate, or "" when the reply has another shape. */
function extractText(body: unknown): string {
  const reply = Option.getOrUndefined(decodeGeminiReply(body));
  const parts = reply?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((part) => part.text ?? "").join("");
}
