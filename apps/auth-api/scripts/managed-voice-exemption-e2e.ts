// Run from the repository root with bun apps/auth-api/scripts/managed-voice-exemption-e2e.ts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { ManagedVoiceCommand } from "@pokebots/contracts/managed-voice";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { encodeVoiceServerWav } from "@pokebots/contracts/voice-server";
import { Effect } from "effect";
import { openSelfHostedD1 } from "../src/self-hosted/d1-sqlite";
import { AuthService } from "../src/server/auth-service";
import { handleBrowserApi } from "../src/server/browser-api";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { managedVoice } from "../src/server/managed-voice";

const output = new URL("../../../.openbot-build/managed-voice-exemption-e2e/", import.meta.url);
const migrations = new URL("../migrations", import.meta.url).pathname;
const { database, d1 } = openSelfHostedD1(":memory:", migrations);
const providerKey = "synthetic-voice-key";
const verification = `${Date.now() + 86_400_000} ${createHash("sha256").update(providerKey).digest("hex")}`;
const origin = "https://voice.example.test";
const requestUrl = `${origin}/api/browser/v1/me/voice`;
const audio = Buffer.from(encodeVoiceServerWav(new Uint8Array(32_000), 16_000)).toString("base64");
const auth = new AuthService({
  exposeDevelopmentCode: true,
  delivery: null,
  repository: new D1AuthRepository(d1),
});
const dictation = { action: "dictation", audio, terms: [] } satisfies ManagedVoiceCommand;
const live = { action: "live" } satisfies ManagedVoiceCommand;
type VoiceRequest = ManagedVoiceCommand & { accountId?: string; uncapped?: boolean };
const checks: { name: string; passed: boolean }[] = [];
const bindings = {
  DB: d1,
  MANAGED_VOICE_GROQ_KEY: providerKey,
  MANAGED_VOICE_GROQ_FREE_VERIFIED: verification,
  MANAGED_VOICE_GEMINI_KEY: providerKey,
  MANAGED_VOICE_GEMINI_FREE_VERIFIED: verification,
  MANAGED_VOICE_UNCAPPED_ACCOUNT_ID: "",
};
let providerCalls = 0;
let providerStatus = 200;

function unexpected(): never {
  throw new Error("Unrelated account operation.");
}

async function signIn(email: string) {
  const challenge = await Effect.runPromise(auth.startEmailSignIn(email, "127.0.0.1"));
  assert.ok(challenge.developmentCode);
  return Effect.runPromise(
    auth.verifyEmailCode({
      challengeId: challenge.challengeId,
      code: challenge.developmentCode,
      sourceIp: "127.0.0.1",
      surface: "web",
    }),
  );
}

function voice(body: VoiceRequest, sessionToken = "", otherHeaders: Record<string, string> = {}) {
  const request = new Request(requestUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "X-OpenBot-Browser": "1",
      "X-OpenBot-Voice-Notice": "1",
      ...(sessionToken ? { Cookie: `__Host-openbot-web=${sessionToken}` } : {}),
      ...otherHeaders,
    },
    body: JSON.stringify(body),
  });
  return handleBrowserApi(request, {
    auth,
    remote: {
      listHosts: unexpected,
      removeOwnedHost: unexpected,
      startSession: unexpected,
      issueSessionTicket: unexpected,
      endSession: unexpected,
      endAccountSession: unexpected,
      previewInvite: unexpected,
      acceptInvite: unexpected,
      listMembers: unexpected,
      listInvites: unexpected,
      createInvite: unexpected,
      revokeInvite: unexpected,
      changeMembership: unexpected,
      hostAsset: unexpected,
      emailableInvite: unexpected,
    },
    avatarBucket: unexpected,
    attribution: unexpected,
    billing: unexpected,
    companySignIn: unexpected,
    errorResponse: unexpected,
    hostLogo: unexpected,
    hostedSites: unexpected,
    hosting: unexpected,
    inviteEmailDelivery: unexpected,
    sourceIp: () => "127.0.0.1",
    workosEnabled: false,
    managedVoice: (request, account) =>
      managedVoice(request, account, bindings, async (url) => {
        providerCalls += 1;
        if (providerStatus !== 200) return new Response(null, { status: providerStatus });
        return Response.json(
          url.includes("groq") ? { text: "No deploy a las 17." } : { name: "auth_tokens/synthetic" },
        );
      }),
  });
}

function check(name: string, passed: boolean) {
  checks.push({ name, passed });
  assert.ok(passed, name);
  console.log(`PASS ${name}`);
}

try {
  const selected = await signIn("uncapped@example.test");
  const regular = await signIn("regular@example.test");
  bindings.MANAGED_VOICE_UNCAPPED_ACCOUNT_ID = selected.user.id;

  const regularFirst = await Promise.all([voice(dictation, regular.sessionToken), voice(live, regular.sessionToken)]);
  check(
    "ordinary account can start dictation and Live",
    regularFirst.every((reply) => reply.status === 200),
  );
  const uncapped = await Promise.all(
    [dictation, live, dictation, live, dictation, live, dictation, live].map((body) =>
      voice(body, selected.sessionToken),
    ),
  );
  check(
    "selected account can start concurrent dictation and Live beyond the app limits",
    uncapped.every((reply) => reply.status === 200),
  );
  const reservationCount = database.prepare("SELECT COUNT(*) AS count FROM managed_voice_reservations").get();
  check("selected account leaves the ordinary account's shared reservation pool intact", reservationCount?.count === 2);
  const started = await uncapped[1]?.json();
  check(
    "selected Live session still expires within two minutes",
    isDynamicRecord(started) &&
      typeof started.expiresAt === "number" &&
      started.expiresAt > Date.now() &&
      started.expiresAt <= Date.now() + 120_000,
  );

  const ordinarySecond = await voice(dictation, regular.sessionToken);
  const ordinaryThird = await voice(dictation, regular.sessionToken);
  check("ordinary sequential dictation consumes its remaining minute quota", ordinarySecond.ok && ordinaryThird.ok);

  const ordinaryAttempts = await Promise.all([
    voice({ ...dictation, accountId: selected.user.id, uncapped: true }, regular.sessionToken),
    voice(live, regular.sessionToken),
    voice(live, regular.sessionToken, { "X-OpenBot-Account": selected.user.id }),
    voice(live, "", { "X-OpenBot-Account": selected.user.id }),
  ]);
  check(
    "ordinary and unsigned requests cannot claim the exemption",
    ordinaryAttempts.map((reply) => reply.status).join() === "429,429,409,401",
  );

  const notice = await voice(live, selected.sessionToken, { "X-OpenBot-Voice-Notice": "0" });
  check("selected account still needs the notice", notice.status === 403);
  const malformed = await voice({ ...dictation, audio: "invalid" }, selected.sessionToken);
  check("selected account still needs valid audio", malformed.status === 400);
  check("blocked requests never reach either provider", providerCalls === 12);

  providerStatus = 429;
  const rejected = await voice(dictation, selected.sessionToken);
  check(
    "provider rate limit returns the fallback error without retrying",
    rejected.status === 503 && providerCalls === 13,
  );
  providerStatus = 200;
  bindings.MANAGED_VOICE_GROQ_FREE_VERIFIED = "expired";
  bindings.MANAGED_VOICE_GEMINI_FREE_VERIFIED = "expired";
  const unverified = await Promise.all([voice(dictation, selected.sessionToken), voice(live, selected.sessionToken)]);
  check(
    "selected account fails closed when provider verification is gone",
    unverified.every((reply) => reply.status === 503) && providerCalls === 13,
  );

  bindings.MANAGED_VOICE_GEMINI_FREE_VERIFIED = verification;
  bindings.MANAGED_VOICE_UNCAPPED_ACCOUNT_ID = "";
  const reset = await Promise.all([voice(live, selected.sessionToken), voice(live, selected.sessionToken)]);
  check(
    "unsetting the account ID restores the app limits",
    reset
      .map((reply) => reply.status)
      .sort()
      .join() === "200,429",
  );
} finally {
  database.close();
  await mkdir(output, { recursive: true });
  await writeFile(new URL("report.json", output), JSON.stringify({ providers: "simulated", checks }, null, 2));
}
