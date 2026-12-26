// Run as part of test:shiply in the auth service's own runtime and type environment.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Effect } from "effect";
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { openSelfHostedD1 } from "../src/self-hosted/d1-sqlite";
import { randomToken, sha256 } from "../src/server/crypto";
import { exchangeIntegrationGrant, issueIntegrationToken } from "../src/server/integration-token";
import { RemoteControlPlane } from "../src/server/remote-control-plane";

const { privateKey, publicKey } = await generateKeyPair("EdDSA", { extractable: true });
const accounts = openSelfHostedD1(":memory:", resolve(import.meta.dirname, "../migrations"));
const pem = await exportPKCS8(privateKey);
const bindings = { DB: accounts.d1, POKEBOTS_SHIPLY_INCLUDED_PRIVATE_KEY: pem };
for (const [member, registeredAt] of [
  ["first", Date.now() - 172_800_000],
  ["second", Date.now() - 172_800_000],
  ["new", Date.now()],
] as const) {
  accounts.database
    .prepare("INSERT INTO users (id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(member, member, `${member}@example.com`, registeredAt, registeredAt);
}
const proofRequest = () =>
  new Request("https://api.pokebots.xyz/v1/me/integrations/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ audience: "shiply:included", sub: "wrong", workspace: "wrong" }),
  });

try {
  const desktop = randomToken();
  const local = await Effect.runPromise(issueIntegrationToken(proofRequest(), "first", bindings, undefined, desktop));
  assert.ok("accessToken" in local);
  const proof = local.accessToken;
  const { payload } = await jwtVerify(proof, publicKey, {
    issuer: "https://api.pokebots.xyz",
    audience: "shiply:included",
    algorithms: ["EdDSA"],
  });
  assert.ok(payload.sub && payload.sub !== "wrong");
  assert.ok(payload.jti && payload.iat && payload.exp);
  assert.equal(payload.exp - payload.iat, 60);
  assert.equal(payload.scope, "devices control replays");
  assert.equal(payload.tier, "free");
  assert.equal(payload.verified, true);
  assert.equal(payload.workspace, `desktop:${await Effect.runPromise(sha256(`shiply:desktop:${desktop}`))}`);
  const other = await Effect.runPromise(
    issueIntegrationToken(proofRequest(), "first", bindings, undefined, randomToken()),
  );
  assert.ok("accessToken" in other);
  const otherClaims = (await jwtVerify(other.accessToken, publicKey)).payload;
  assert.equal(otherClaims.sub, payload.sub);
  assert.notEqual(otherClaims.workspace, payload.workspace);
  await assert.rejects(Effect.runPromise(issueIntegrationToken(proofRequest(), "first", bindings)));
  assert.equal(payload.sub, "first");
  await assert.rejects(
    Effect.runPromise(issueIntegrationToken(proofRequest(), "new", bindings, undefined, randomToken())),
    /24 hours/u,
  );
  await assert.rejects(
    Effect.runPromise(
      issueIntegrationToken(
        proofRequest(),
        "first",
        {
          ...bindings,
          AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
        },
        undefined,
        desktop,
      ),
    ),
    /Included devices are off/u,
  );
  const now = Date.now();
  const sessionExpiresAt = now + 30_000;
  const hostId = randomUUID();
  const sessionId = randomUUID();
  const membershipId = randomUUID();
  const accountToken = randomToken();
  const machineToken = randomToken();
  const accountHash = await Effect.runPromise(sha256(accountToken));
  const machineHash = await Effect.runPromise(sha256(machineToken));
  accounts.database
    .prepare(
      "INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(randomUUID(), "second", accountHash, sessionExpiresAt, now, now);
  accounts.database
    .prepare(
      "INSERT INTO remote_hosts (host_id, owner_user_id, name, machine_token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(hostId, "first", "Fixture host", machineHash, now, now);
  accounts.database
    .prepare(
      "INSERT INTO remote_memberships (membership_id, host_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(membershipId, hostId, "second", "member", now, now);
  accounts.database
    .prepare(
      "INSERT INTO remote_sessions (session_id, host_id, user_id, membership_id, started_at, expires_at, auth_session_hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(sessionId, hostId, "second", membershipId, now, sessionExpiresAt, accountHash);
  const grantResult = await Effect.runPromise(
    issueIntegrationToken(
      new Request("https://api.pokebots.xyz/v1/me/integrations/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "grant", remoteSessionId: sessionId }),
      }),
      "second",
      { ...bindings, POKEBOTS_INTEGRATION_PRIVATE_KEY: "fixture" },
      undefined,
      accountToken,
    ),
  );
  assert.ok("grant" in grantResult);
  const remoteKeys = await generateKeyPair("ES256", { extractable: true });
  const remote = new RemoteControlPlane({
    DB: accounts.d1,
    REMOTE_TICKET_KEY_ID: "fixture",
    REMOTE_TICKET_PRIVATE_JWK: JSON.stringify(await exportJWK(remoteKeys.privateKey)),
    REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify({
      keys: [{ ...(await exportJWK(remoteKeys.publicKey)), kid: "fixture" }],
    }),
  });
  const exchange = (credential: string) =>
    exchangeIntegrationGrant(
      new Request("https://api.pokebots.xyz/v2/remote/integrations/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          audience: "shiply:included",
          grant: grantResult.grant,
          machineToken: credential,
          workspace: "fake",
          sub: "first",
        }),
      }),
      hostId,
      remote,
      bindings,
    );
  await assert.rejects(Effect.runPromise(exchange(randomToken())), /host credential is invalid/u);
  const joinedProof = await Effect.runPromise(exchange(machineToken));
  const joined = await jwtVerify(joinedProof.accessToken, publicKey, {
    issuer: "https://api.pokebots.xyz",
    audience: "shiply:included",
    algorithms: ["EdDSA"],
  });
  assert.equal(joined.payload.sub, "second");
  assert.equal(joined.payload.workspace, hostId);
  assert.ok(joinedProof.expiresAt <= sessionExpiresAt);
  accounts.database.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ?").run(now, accountHash);
  await assert.rejects(Effect.runPromise(exchange(machineToken)), /integration token request is invalid/iu);

  console.log("Shiply issuer passed local, age, development, joined host and revocation checks.");
} finally {
  accounts.database.close();
}
