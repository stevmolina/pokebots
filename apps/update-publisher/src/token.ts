// Checks the OIDC token that GitHub Actions gives to one job. All checks must pass.
import { Effect, Option, Schema } from "effect";

const ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE = "pokebots-updates";
/** `stevmolina/pokebots`. The ID stays the same when the repository gets a new name. */
const REPOSITORY_ID = "1444599877";
const REF = "refs/heads/main";
const ENVIRONMENT = "pokebots-updates";
const EVENTS = new Set(["push", "workflow_dispatch"]);
const WORKFLOW = `stevmolina/pokebots/.github/workflows/update-manifest.yml@${REF}`;
const CLOCK_TOLERANCE_SECONDS = 60;
const KEY_CACHE_MS = 5 * 60 * 1000;
/** An unknown `kid` loads the keys again, but not more often than this. */
const KEY_REFRESH_MS = 30 * 1000;
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

export class TokenRefused extends Schema.TaggedError<TokenRefused>()("TokenRefused", {
  status: Schema.Literals([401, 403]),
  /** The name of the check that failed, for the log. Never a value from the token. */
  claim: Schema.String,
}) {}

const Header = Schema.fromJsonString(Schema.Struct({ alg: Schema.Literal("RS256"), kid: Schema.String }));
const Claims = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const Jwks = Schema.Struct({
  keys: Schema.Array(Schema.Struct({ kty: Schema.String, kid: Schema.String, n: Schema.String, e: Schema.String })),
});

// Only loaded keys stay between requests. A pending fetch must not: it belongs to one request.
let cache = { url: "", loadedAt: 0, refreshedAt: 0, keys: new Map<string, CryptoKey>() };

const loadKeys = Effect.fn("UpdatePublisher.loadKeys")(function* (url: string) {
  const body = yield* Effect.tryPromise(async (signal) => {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!response.ok) throw new Error(`The key server answered ${response.status}.`);
    return response.json();
  });
  const keys = new Map<string, CryptoKey>();
  for (const { kid, kty, n, e } of (yield* Schema.decodeUnknownEffect(Jwks)(body)).keys) {
    if (kty !== "RSA") continue;
    keys.set(
      kid,
      yield* Effect.tryPromise(() => crypto.subtle.importKey("jwk", { kty, n, e }, RSA, false, ["verify"])),
    );
  }
  return keys;
});

const signingKey = Effect.fn("UpdatePublisher.signingKey")(function* (url: string, kid: string) {
  const now = Date.now();
  const stale = cache.url !== url || now - cache.loadedAt > KEY_CACHE_MS;
  if (!stale) {
    if (cache.keys.has(kid) || now - cache.refreshedAt < KEY_REFRESH_MS) return cache.keys.get(kid);
    cache.refreshedAt = now;
  }
  const keys = yield* loadKeys(url);
  cache = { url, loadedAt: now, refreshedAt: cache.refreshedAt, keys };
  return keys.get(kid);
});

const base64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));

export const verifyToken = Effect.fn("UpdatePublisher.verifyToken")(function* (
  authorization: string | null,
  jwksUrl: string,
) {
  const refuse = (claim: string, status: 401 | 403 = 401) => new TokenRefused({ status, claim });
  const parts = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(authorization ?? "");
  if (!parts) return yield* refuse("format");
  const [, head = "", payload = "", signature = ""] = parts;
  const decode = (part: string) => Effect.try(() => new TextDecoder().decode(base64Url(part)));
  const header = yield* decode(head).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Header)),
    Effect.mapError(() => refuse("header")),
  );
  const key = yield* signingKey(jwksUrl, header.kid);
  if (!key) return yield* refuse("kid");
  const valid = yield* Effect.tryPromise(() =>
    crypto.subtle.verify(RSA, key, base64Url(signature), new TextEncoder().encode(`${head}.${payload}`)),
  ).pipe(Effect.option);
  if (!Option.getOrElse(valid, () => false)) return yield* refuse("signature");
  const claims = yield* decode(payload).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Claims)),
    Effect.mapError(() => refuse("payload")),
  );

  const now = Date.now() / 1000;
  const past = (value: unknown) => typeof value === "number" && value <= now + CLOCK_TOLERANCE_SECONDS;
  if (claims.iss !== ISSUER) return yield* refuse("iss");
  if (claims.aud !== AUDIENCE) return yield* refuse("aud");
  if (typeof claims.exp !== "number" || claims.exp <= now - CLOCK_TOLERANCE_SECONDS) return yield* refuse("exp");
  if (!past(claims.nbf)) return yield* refuse("nbf");
  if (!past(claims.iat)) return yield* refuse("iat");
  if (claims.repository_id !== REPOSITORY_ID) return yield* refuse("repository_id", 403);
  if (claims.ref !== REF) return yield* refuse("ref", 403);
  if (claims.environment !== ENVIRONMENT) return yield* refuse("environment", 403);
  if (typeof claims.event_name !== "string" || !EVENTS.has(claims.event_name)) return yield* refuse("event_name", 403);
  if (claims.job_workflow_ref !== WORKFLOW) return yield* refuse("job_workflow_ref", 403);
});
