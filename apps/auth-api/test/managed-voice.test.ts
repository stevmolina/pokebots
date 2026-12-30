import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANAGED_VOICE_NOTICE_VERSION } from "@pokebots/contracts/managed-voice";
import { encodeVoiceServerWav } from "@pokebots/contracts/voice-server";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSelfHostedD1 } from "../src/self-hosted/d1-sqlite";
import { managedVoice } from "../src/server/managed-voice";

const date = 1_800_000_000_000;
const groqKey = "synthetic-groq-key";
const geminiKey = "synthetic-gemini-key";
const audio = btoa(String.fromCharCode(...encodeVoiceServerWav(new Uint8Array(32_000), 16_000)));

async function verified(key: string, now = date) {
  const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return `${now + 86_400_000} ${Buffer.from(sha).toString("hex")}`;
}

interface TestCommand {
  action: string;
  audio?: string;
  terms?: string[];
  language?: string;
  alias?: string;
  term?: string;
}

describe("managed voice with the self-hosted account database", () => {
  let directory: string;
  let database: ReturnType<typeof openSelfHostedD1>;
  let groqAttestation: string | undefined;
  let geminiAttestation: string | undefined;
  let now: number;
  const fetcher = vi.fn<typeof fetch>();
  beforeEach(async () => {
    now = date;
    [groqAttestation, geminiAttestation] = await Promise.all([verified(groqKey), verified(geminiKey)]);
    directory = mkdtempSync(join(tmpdir(), "managed-voice-test-"));
    database = openSelfHostedD1(join(directory, "auth.sqlite"), new URL("../migrations", import.meta.url).pathname);
    database.database
      .prepare("INSERT INTO users (id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)")
      .run("one", "test-one", "one@example.test");
    database.database
      .prepare("INSERT INTO users (id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)")
      .run("two", "test-two", "two@example.test");
    fetcher.mockReset();
    fetcher.mockImplementation(async (url) =>
      Response.json(
        String(url).includes("groq")
          ? { text: "No voy a deploy Pocket bots a las 17, please." }
          : { name: "auth_tokens/synthetic" },
      ),
    );
  });

  afterEach(() => {
    database.database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function call(body?: TestCommand, account = "one", notice: string | null = MANAGED_VOICE_NOTICE_VERSION) {
    return Effect.runPromise(
      managedVoice(
        new Request("https://test.invalid/v1/me/voice", {
          headers: notice ? { "X-OpenBot-Voice-Notice": notice } : {},
          ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
        }),
        account,
        {
          DB: database.d1,
          MANAGED_VOICE_GROQ_KEY: groqKey,
          ...(groqAttestation ? { MANAGED_VOICE_GROQ_FREE_VERIFIED: groqAttestation } : {}),
          MANAGED_VOICE_GEMINI_KEY: geminiKey,
          ...(geminiAttestation ? { MANAGED_VOICE_GEMINI_FREE_VERIFIED: geminiAttestation } : {}),
        },
        fetcher,
        () => now,
      ),
    );
  }

  it("fails closed before provider traffic when notice, expiry or WAV checks fail", async () => {
    expect((await call({ action: "dictation", audio }, "one", null)).status).toBe(403);
    expect((await call({ action: "dictation", audio: btoa("invalid") })).status).toBe(400);
    geminiAttestation = "unverified";
    expect((await call({ action: "live" })).status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("advertises Gemini dictation only to clients with the new notice and a verified free key", async () => {
    groqAttestation = undefined;
    expect(await (await call()).json()).toEqual({ dictation: true, live: true });
    expect(await (await call(undefined, "one", null)).json()).toEqual({ dictation: false, live: true });
    expect((await call({ action: "dictation", audio }, "one", "1")).status).toBe(403);
    geminiAttestation = await verified(groqKey);
    expect(await (await call()).json()).toEqual({ dictation: false, live: false });
    expect((await call({ action: "dictation", audio })).status).toBe(503);
    geminiAttestation = await verified(geminiKey, date - 86_400_000);
    expect((await call({ action: "dictation", audio })).status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends one WAV with bounded spelling hints and returns mixed speech unchanged", async () => {
    groqAttestation = undefined;
    fetcher.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { thought: true, text: "Internal text." },
                { text: "No lo cambiés a las 17, " },
                { text: "please." },
              ],
            },
          },
        ],
      }),
    );
    const response = await call({
      action: "dictation",
      audio,
      terms: ["Project-Z", "drop! random chat"],
      language: "en",
    });
    expect(await response.json()).toEqual({ text: "No lo cambiés a las 17, please." });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent");
    expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { "x-goog-api-key": geminiKey } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const payload = JSON.parse(String(init?.body));
    expect(payload).toEqual({
      systemInstruction: { parts: [{ text: expect.stringContaining("Rioplatense Spanish voseo") }] },
      contents: [
        {
          parts: [
            { text: 'Active project or agent: "Project-Z"' },
            { text: 'Spelling hints: ["Project-Z"]' },
            { inlineData: { mimeType: "audio/wav", data: audio } },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 2_048, thinkingConfig: { thinkingLevel: "minimal" } },
    });
  });

  it("reserves Gemini attempts before quota or timeout failures and never sends them again", async () => {
    groqAttestation = undefined;
    fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
    fetcher.mockRejectedValueOnce(new DOMException("Test timeout", "TimeoutError"));
    expect((await call({ action: "dictation", audio })).status).toBe(429);
    expect((await call({ action: "dictation", audio }, "two")).status).toBe(503);
    const reservations = database.database
      .prepare("SELECT started_at, ends_at, seconds FROM managed_voice_reservations ORDER BY id")
      .all();
    expect(reservations).toEqual([
      { started_at: date, ends_at: date, seconds: 10 },
      { started_at: date, ends_at: date, seconds: 10 },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reserves the last hourly slot across accounts and keeps the pool when providers change", async () => {
    const seed = database.database.prepare(`
      INSERT INTO managed_voice_reservations (account_id, kind, started_at, ends_at, seconds)
      VALUES (?, 'dictation', ?, ?, ?)
    `);
    for (let index = 0; index < 30; index += 1) {
      const start = date - 3_300_000 + index * 75_000;
      seed.run(`earlier-account-${index}`, start, start + 15_000, index === 29 ? 50 : 60);
    }

    const request = { action: "dictation", audio };
    const results = await Promise.all([call(request, "one"), call(request, "two")]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 429]);
    expect(fetcher).toHaveBeenCalledTimes(1);

    groqAttestation = undefined;
    expect((await call(request, "two")).status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(1);

    now += 300_000;
    fetcher.mockResolvedValueOnce(
      Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "No changes." }] } }] }),
    );
    expect(await (await call(request, "two")).json()).toEqual({ text: "No changes." });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("returns empty text for silence and rejects incomplete or tool responses", async () => {
    groqAttestation = undefined;
    fetcher.mockResolvedValueOnce(
      Response.json({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: "" }] } }],
      }),
    );
    fetcher.mockResolvedValueOnce(
      Response.json({
        candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "Incomplete" }] } }],
      }),
    );
    fetcher.mockResolvedValueOnce(
      Response.json({
        candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { name: "test" } }] } }],
      }),
    );
    expect(await (await call({ action: "dictation", audio })).json()).toEqual({ text: "" });
    expect((await call({ action: "dictation", audio }, "two")).status).toBe(503);
    now += 16_000;
    expect((await call({ action: "dictation", audio })).status).toBe(503);
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.contents[0].parts).toEqual([{ inlineData: { mimeType: "audio/wav", data: audio } }]);
  });

  it("does not switch to Gemini after a verified Groq request fails", async () => {
    fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
    expect((await call({ action: "dictation", audio })).status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect((await call({ action: "dictation", audio }, "two", "1")).status).toBe(200);
  });

  it("reserves Live atomically across accounts, bounds the credential, and has no retry on failure", async () => {
    const attempts = await Promise.all([
      call({ action: "live" }),
      call({ action: "live" }),
      call({ action: "live" }, "two"),
    ]);
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 200, 429]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const init = fetcher.mock.calls[0]?.[1];
    const payload = JSON.parse(String(init?.body));
    expect(payload).toMatchObject({ uses: 1, expireTime: new Date(date + 120_000).toISOString() });
    expect(payload.bidiGenerateContentSetup.model).toBe("models/gemini-4-live");
    now += 121_000;
    fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
    expect((await call({ action: "live" })).status).toBe(503);
    expect((await call({ action: "live" })).status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("keeps corrections account-scoped and preserves bilingual words, digits and negation", async () => {
    expect((await call({ action: "learn", alias: "Pocket bots", term: "PocketBots" })).status).toBe(200);
    expect((await call({ action: "learn", alias: "no", term: "No" })).status).toBe(400);
    const first = await call({ action: "dictation", audio, terms: ["Project-Z", "drop! random chat"] });
    const second = await call({ action: "dictation", audio }, "two");
    expect(await first.json()).toEqual({ text: "No voy a deploy PocketBots a las 17, please." });
    expect(await second.json()).toEqual({ text: "No voy a deploy Pocket bots a las 17, please." });
    const form = fetcher.mock.calls[0]?.[1]?.body;
    if (!(form instanceof FormData)) throw new Error("Missing Groq form.");
    expect(form.get("model")).toBe("whisper-large-v3");
    expect(form.get("language")).toBeNull();
    expect(form.get("prompt")).toBe("Project-Z, PocketBots");
    expect((await call({ action: "dictation", audio })).status).toBe(200);
  });
});
