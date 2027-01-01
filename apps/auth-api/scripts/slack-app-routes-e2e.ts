import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createSlackWorkspaceKeyPair, openSlackWorkspaceGrant } from "@pokebots/contracts/slack-workspace-grant";
import { Effect } from "effect";
import { installReturnPage } from "../src/server/canonical-redirect";
import { sha256 } from "../src/server/crypto";
import { DiscordAppService } from "../src/server/discord-app";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { SlackAppService } from "../src/server/slack-app";
import type { AuthUser } from "../src/server/types";
import { migratedDatabase, migration } from "../test/sqlite-d1";
import { sqliteD1 } from "./sqlite-d1";

const teamId = "TTEST1";
const newApp = "ANEW1";
const oldApp = "AOLD1";
const machineToken = "synthetic-machine-token";
const redirectUri = "https://example.test/v2/slack/callback";
assert.equal(
  installReturnPage("/slack/connect", new URL(redirectUri), "https://app.example.test").origin,
  "https://app.example.test",
);
const database = migratedDatabase("0061_pokebots_integration_link_flows.sql");
const owner: AuthUser = {
  id: "owner",
  email: "owner@example.test",
  name: null,
  avatarUrl: null,
  analyticsEnabled: null,
  chatColor: null,
};

database.exec(`
  INSERT INTO users (id, identity_key, email, created_at, updated_at)
  VALUES ('owner', 'email:owner', 'owner@example.test', 1, 1),
         ('other', 'email:other', 'other@example.test', 1, 1);
`);
for (const [hostId, accountId] of [
  ["legacy", "owner"],
  ["additional", "owner"],
  ["other-host", "other"],
] as const) {
  database
    .prepare(
      "INSERT INTO remote_hosts (host_id, owner_user_id, name, machine_token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)",
    )
    .run(hostId, accountId, hostId, await Effect.runPromise(sha256(hostId === "legacy" ? machineToken : hostId)));
}
const legacyWrite = `INSERT INTO slack_workspace_routes (team_id, host_id, account_id, app_id, bot_user_id, connected_at)
  VALUES (?, 'legacy', 'owner', ?, 'ULEGACY', ?)
  ON CONFLICT(team_id) DO UPDATE SET connected_at = excluded.connected_at`;
database.prepare(legacyWrite).run(teamId, oldApp, 1);
database.exec(migration("0062_additional_slack_apps.sql"));
database.prepare(legacyWrite).run(teamId, oldApp, 2);

let now = 2;
const bindings = { DB: sqliteD1(database) };
const config = {
  ...bindings,
  SLACK_CLIENT_ID: "legacy-client",
  SLACK_CLIENT_SECRET: "legacy-secret",
  SLACK_STATE_SECRET: "test-state-secret-with-at-least-32-bytes",
  SLACK_ADDITIONAL_APPS_SECRET: JSON.stringify({
    [newApp]: { clientId: "additional-client", clientSecret: "additional-secret", teamId },
  }),
};
const slack = new SlackAppService(config, {
  now: () => now,
  fetch: async (_url, init) => {
    const body = new URLSearchParams(String(init?.body));
    const legacy = body.get("code") === "legacy";
    const credentials = legacy ? "legacy-client:legacy-secret" : "additional-client:additional-secret";
    assert.equal(new Headers(init?.headers).get("Authorization"), `Basic ${btoa(credentials)}`);
    return Response.json({
      ok: true,
      token_type: "bot",
      access_token: legacy ? "fixture-legacy-token" : "fixture-additional-token",
      app_id: body.get("code") === "wrong-app" || legacy ? oldApp : newApp,
      bot_user_id: legacy ? "ULEGACY" : "UADDITIONAL",
      team: { id: body.get("code") === "wrong-team" ? "TOTHER" : teamId, name: "Synthetic workspace" },
    });
  },
});
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const publicJwk = await crypto.subtle.exportKey("jwk", publicKey);
const remote = new RemoteControlPlane(
  {
    ...bindings,
    REMOTE_TICKET_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)),
    REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify({
      keys: ["fixture", "test-slack-route"].map((kid) => ({ ...publicJwk, kid })),
    }),
    REMOTE_TICKET_KEY_ID: "fixture",
    SLACK_ROUTE_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)),
    SLACK_ROUTE_KEY_ID: "test-slack-route",
  },
  { now: () => now },
);
const route = (appId: string) => remote.routeHost({ platform: "slack", appId, teamId });

async function connect(hostId: string, appId?: string, code = "additional", user = owner) {
  now += 1;
  const nonce = "synthetic-install-nonce";
  const { publicKey, privateKey } = await createSlackWorkspaceKeyPair();
  const url = new URL(
    await Effect.runPromise(
      slack.authorizeUrl(user, {
        hostId,
        hostNonce: nonce,
        hostPublicKey: publicKey,
        redirectUri,
        ...(appId ? { appId } : {}),
      }),
    ),
  );
  assert.equal(url.searchParams.get("client_id"), appId ? "additional-client" : "legacy-client");
  if (appId) assert.equal(url.searchParams.get("scope"), "app_mentions:read,chat:write");
  const state = url.searchParams.get("state");
  assert.ok(state);
  const completed = await Effect.runPromise(slack.complete({ state, code, redirectUri }));
  return openSlackWorkspaceGrant(privateKey, nonce, completed.grant);
}

assert.equal(await Effect.runPromise(route(oldApp)), "legacy");
assert.equal((await connect("additional", newApp)).additionalApp, true);
assert.equal(await Effect.runPromise(route(oldApp)), "legacy");
assert.equal(await Effect.runPromise(route(newApp)), "additional");
await assert.rejects(connect("additional", newApp, "wrong-app"), /Slack did not accept/);
await assert.rejects(connect("additional", newApp, "wrong-team"), /Slack did not accept/);
await assert.rejects(connect("other-host", newApp, "additional", { ...owner, id: "other" }), {
  code: "slack_workspace_taken",
});

const legacy = await connect("legacy", undefined, "legacy");
assert.equal(legacy.additionalApp, undefined);
assert.equal(legacy.botUserId, "ULEGACY");
assert.equal(await Effect.runPromise(route(newApp)), "additional");

// The install names the scheme of the app that started it, and the signed state carries it to the
// callback. An app that names none, such as a released one, gets none.
async function returnScheme(service: "slack" | "discord", appScheme?: "pokebots") {
  const { publicKey: hostPublicKey } = await createSlackWorkspaceKeyPair();
  const input = {
    hostId: "legacy",
    hostNonce: "synthetic-install-nonce",
    hostPublicKey,
    redirectUri,
    ...(appScheme ? { appScheme } : {}),
  };
  const app = service === "slack" ? slack : discord;
  const authorizeUrl =
    app instanceof SlackAppService
      ? await Effect.runPromise(app.authorizeUrl(owner, input))
      : await Effect.runPromise(app.authorizeUrl(owner, input));
  const state = new URL(authorizeUrl).searchParams.get("state");
  assert.ok(state);
  const completed =
    app instanceof SlackAppService
      ? await Effect.runPromise(app.complete({ state, code: "legacy", redirectUri }))
      : await Effect.runPromise(app.complete({ state, code: "discord", redirectUri }));
  return completed.appScheme;
}
const discord = new DiscordAppService(
  {
    ...bindings,
    DISCORD_CLIENT_ID: "discord-client",
    DISCORD_CLIENT_SECRET: "discord-secret",
    DISCORD_STATE_SECRET: "test-state-secret-with-at-least-32-bytes",
  },
  { now: () => now, fetch: async () => Response.json({ guild: { id: "123456789012345678", name: "Synthetic" } }) },
);
for (const service of ["slack", "discord"] as const) {
  assert.equal(await returnScheme(service, "pokebots"), "pokebots");
  assert.equal(await returnScheme(service), undefined);
}

const legacyClaim = { id: teamId, appId: oldApp, linkedAt: now };
await connect("legacy", newApp);
const newClaim = { id: teamId, appId: newApp, linkedAt: now };
const both = { hostId: "legacy", teams: [legacyClaim, newClaim] };
assert.deepEqual((await Effect.runPromise(remote.issueSlackRoute("legacy", machineToken))).installations, [
  teamId,
  `${newApp}:${teamId}`,
]);
assert.deepEqual(await Effect.runPromise(remote.validateSlackRoute(both)), {
  teams: [teamId],
  installations: [`${oldApp}:${teamId}`, `${newApp}:${teamId}`],
});
await Effect.runPromise(remote.disconnectSlackWorkspace("legacy", machineToken, teamId, newApp));
assert.equal(await Effect.runPromise(route(newApp)), null);
assert.equal(await Effect.runPromise(route(oldApp)), "legacy");
assert.deepEqual(await Effect.runPromise(remote.validateSlackRoute(both)), {
  teams: [],
  installations: [`${oldApp}:${teamId}`],
});
await connect("legacy", newApp);
await Effect.runPromise(remote.disconnectSlackWorkspace("legacy", machineToken, teamId));
assert.equal(await Effect.runPromise(route(oldApp)), null);
assert.equal(await Effect.runPromise(route(newApp)), "legacy");

const checks = [
  "The self-hosted OAuth callback can return to the web app origin",
  "Legacy route remains readable and writable across the migration",
  "OAuth selects separate credentials and checks Slack app and workspace",
  "Two apps in a workspace route independently across hosts",
  "A different account cannot replace a route it does not own",
  "Route validation and disconnect isolate both apps on one host",
  "Legacy disconnect preserves the additional app",
  "Slack and Discord return in the scheme that the app asked for, and in none for an app that asks for none",
];
const out = resolve(import.meta.dirname, "../../../.openbot-build/slack-app-routes-e2e");
await mkdir(out, { recursive: true });
await writeFile(resolve(out, "report.json"), JSON.stringify({ passed: true, checks }, null, 2));
for (const check of checks) process.stdout.write(`PASS ${check}\n`);
database.close();
