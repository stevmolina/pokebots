import { sourceText } from "@pokebots/i18n/source-english";
import { Effect } from "effect";
import { importPKCS8, SignJWT } from "jose";
import { AuthServiceError } from "./auth-service";
import { sha256 } from "./crypto";
import { D1AuthRepository } from "./d1-auth-repository";
import { requestSourceIp } from "./source-ip";
import type { WorkerBindings } from "./types";

export const SHIPLY_INCLUDED_AUDIENCE = "shiply:included";
const MIN_ACCOUNT_AGE_MS = 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const PROOF_LIFETIME_SECONDS = 60;

export type ShiplyIncludedBindings = Pick<
  WorkerBindings,
  "DB" | "AUTH_EXPOSE_DEVELOPMENT_CODE" | "POKEBOTS_SHIPLY_INCLUDED_PRIVATE_KEY"
>;

const unavailable = () => new AuthServiceError(503, "INCLUDED_DISABLED", sourceText("error.shiply.includedDisabled"));

/** Issue only after the caller has resolved the account from an authenticated session or host grant. */
export const issueShiplyIncludedProof = Effect.fn("ShiplyIncluded.issueProof")(function* (
  request: Request,
  userId: string,
  workspace: string,
  bindings: ShiplyIncludedBindings,
  expiryLimit = Infinity,
) {
  const pem = bindings.POKEBOTS_SHIPLY_INCLUDED_PRIVATE_KEY?.replaceAll("\\n", "\n").trim();
  if (!pem || bindings.AUTH_EXPOSE_DEVELOPMENT_CODE === "true") return yield* unavailable();

  const now = Date.now();
  const issuedAt = Math.floor(now / 1000);
  const expiresAt = Math.min(issuedAt + PROOF_LIFETIME_SECONDS, Math.floor(expiryLimit / 1000));
  if (expiresAt <= issuedAt) return yield* unavailable();
  const repository = new D1AuthRepository(bindings.DB);
  const windowStart = Math.floor(now / RATE_WINDOW_MS) * RATE_WINDOW_MS;
  const ipHash = yield* sha256(`shiply-included:ip:${requestSourceIp(request)}`);
  const userHash = yield* sha256(`shiply-included:user:${userId}`);
  const rates = yield* Effect.all([
    repository.incrementRateLimit(ipHash, windowStart, 600),
    repository.incrementRateLimit(userHash, windowStart, 24),
  ]).pipe(Effect.mapError(unavailable));
  if (rates.some(({ allowed }) => !allowed))
    return yield* new AuthServiceError(
      429,
      "INCLUDED_RATE",
      sourceText("error.shiply.includedRate"),
      Math.ceil((windowStart + RATE_WINDOW_MS - now) / 1000),
    );

  // A production account exists only after the email challenge or trusted identity provider succeeds.
  const account = yield* Effect.tryPromise({
    try: () =>
      bindings.DB.prepare("SELECT created_at FROM users WHERE id = ?").bind(userId).first<{ created_at: number }>(),
    catch: unavailable,
  });
  if (!account || !Number.isSafeInteger(account.created_at) || now - account.created_at < MIN_ACCOUNT_AGE_MS)
    return yield* new AuthServiceError(403, "INCLUDED_ACCOUNT_AGE", sourceText("error.shiply.includedAccountAge"));

  const accessToken = yield* Effect.tryPromise({
    try: async () => {
      const key = await importPKCS8(pem, "EdDSA");
      return new SignJWT({ tier: "free", scope: "devices control replays", verified: true, workspace })
        .setProtectedHeader({ alg: "EdDSA", typ: "JWT" })
        .setIssuer("https://api.pokebots.xyz")
        .setAudience(SHIPLY_INCLUDED_AUDIENCE)
        .setSubject(userId)
        .setIssuedAt(issuedAt)
        .setExpirationTime(expiresAt)
        .setJti(crypto.randomUUID())
        .sign(key);
    },
    catch: unavailable,
  });
  return { accessToken, expiresAt: expiresAt * 1000 };
});
