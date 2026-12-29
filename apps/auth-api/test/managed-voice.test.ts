import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeVoiceServerWav } from "@pokebots/contracts/voice-server";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSelfHostedD1 } from "../src/self-hosted/d1-sqlite";
import { managedVoice } from "../src/server/managed-voice";

const date = 1_800_000_000_000;
const provider = "synthetic-not-a-provider-key";
const audio = btoa(String.fromCharCode(...encodeVoiceServerWav(new Uint8Array(32_000), 16_000)));

async function verified(now = date) {
  const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(provider));
  return `${now + 86_400_000} ${Buffer.from(sha).toString("hex")}`;
}

interface TestCommand {
  action: string;
  audio?: string;
  terms?: string[];
  alias?: string;
  term?: string;
}

describe("managed voice with the self-hosted account database", () => {
  let directory: string;
  let database: ReturnType<typeof openSelfHostedD1>;
  let attestation: string;
  let now: number;
  const fetcher = vi.fn<typeof fetch>();
  beforeEach(async () => {
    now = date;
    attestation = await verified();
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

  function call(body: TestCommand, account = "one", notice = true) {
    return Effect.runPromise(
      managedVoice(
        new Request("https://test.invalid/v1/me/voice", {
          method: "POST",
          headers: notice ? { "X-OpenBot-Voice-Notice": "1" } : {},
          body: JSON.stringify(body),
        }),
        account,
        {
          DB: database.d1,
          MANAGED_VOICE_GROQ_KEY: provider,
          MANAGED_VOICE_GROQ_FREE_VERIFIED: attestation,
          MANAGED_VOICE_GEMINI_KEY: provider,
          MANAGED_VOICE_GEMINI_FREE_VERIFIED: attestation,
        },
        fetcher,
        () => now,
      ),
    );
  }

  it("fails closed before provider traffic when notice, expiry or WAV checks fail", async () => {
    expect((await call({ action: "dictation", audio }, "one", false)).status).toBe(403);
    expect((await call({ action: "dictation", audio: btoa("invalid") })).status).toBe(400);
    attestation = "unverified";
    expect((await call({ action: "live" })).status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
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
    expect((await call({ action: "dictation", audio })).status).toBe(429);
  });
});
