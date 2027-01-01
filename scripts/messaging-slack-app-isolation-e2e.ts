import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sealSlackWorkspaceGrant } from "@pokebots/contracts/slack-workspace-grant";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { type MessagingCredentials, MessagingService } from "../src/backend/messaging/messaging-service";
import type { MessagingIngress } from "../src/backend/messaging/messaging-types";
import { slackDriver } from "../src/backend/messaging/slack/slack-driver";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";

const teamId = "TTEST1";
const newApp = "ANEW1";
const oldApp = "AOLD1";
/** Polls a state of the services until it holds, or fails after the deadline. */
async function waitFor<T>(what: string, read: () => T | null | undefined, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

const ingress: MessagingIngress = {
  acquire: () => () => {},
  state: () => "online",
  onState: () => () => {},
  handle: () => {},
  telegram: { available: () => false, call: unused, download: unused, upload: unused },
  reconnect: () => {},
  discord: unused,
  onDiscordRoutes: () => () => {},
  onLinkedRoutes: (_platform, listener) => {
    listener(new Set([teamId, `${newApp}:${teamId}`]));
    return () => {};
  },
};

function memoryCredentials(): MessagingCredentials {
  const values = new Map<string, Record<string, string>>();
  return {
    keys: () => [...values.keys()],
    status: (connectionId) => (values.has(connectionId) ? "saved" : "missing"),
    get: (connectionId) => values.get(connectionId) ?? null,
    set: (connectionId, value) => Effect.sync(() => void values.set(connectionId, value)),
    clear: (connectionId) => Effect.sync(() => void values.delete(connectionId)),
    retain: (connectionIds) =>
      Effect.sync(() => {
        for (const key of values.keys()) if (!connectionIds.has(key)) values.delete(key);
      }),
  };
}

const root = await mkdtemp(join(tmpdir(), "openbot-slack-isolation-"));
const userData = join(root, "user-data");
const hostDatabase = new PokebotsDatabase(userData);
const hostStore = new AgentStore(userData, join(root, "home"), hostDatabase);
const mailbox = new MailboxStore(userData, hostStore.sharedRoot, hostDatabase);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar.json"));
await runCauseEffect(sidebar.initialize());
await runCauseEffect(hostStore.initialize());
await runCauseEffect(mailbox.initialize());
const agents = new AgentService({ store: hostStore, mailbox, browser, sidebarLayout: sidebar });
const configured = await runCauseEffect(
  agents.createAgentProfile({
    name: "Dedicated Slack agent",
    description: "",
    avatarSeed: "dedicated",
    avatarHue: null,
  }),
);
const credentials = memoryCredentials();
const hostRecords = agents.messaging.store;
const legacyRecord = hostRecords.ensureConnection("slack", teamId, "Synthetic workspace");
hostRecords.updateConnection(legacyRecord.connectionId, { enabled: true, appId: oldApp });
await runCauseEffect(credentials.set(legacyRecord.connectionId, { botToken: "fixture-legacy-token" }));

const posts: { appId: string; thread: string | null; text: string | null }[] = [];
const server = createServer(async (request, response) => {
  const reply = (
    value: {
      ok: boolean;
      error?: string;
      ts?: string;
      team_id?: string;
      user_id?: string;
      bot_id?: string;
      bot?: { app_id: string };
    },
    headers?: Record<string, string>,
  ) => {
    response.writeHead(200, { "content-type": "application/json", ...headers });
    response.end(JSON.stringify(value));
  };
  const method = request.url?.split("/").at(-1);
  const token = request.headers.authorization;
  if (token !== "Bearer fixture-legacy-token" && token !== "Bearer fixture-additional-token")
    return reply({ ok: false, error: "invalid_auth" });
  const additional = token === "Bearer fixture-additional-token";
  if (method === "auth.test") {
    return reply(
      { ok: true, team_id: teamId, user_id: additional ? "UADDITIONAL" : "ULEGACY", bot_id: "BTEST" },
      { "x-oauth-scopes": "app_mentions:read,chat:write" },
    );
  }
  if (method === "bots.info")
    return reply(additional ? { ok: false, error: "missing_scope" } : { ok: true, bot: { app_id: oldApp } });
  if (method === "auth.revoke") return reply({ ok: true });
  if (method === "chat.postMessage") {
    request.setEncoding("utf8");
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = new URLSearchParams(text);
    posts.push({ appId: additional ? newApp : oldApp, thread: body.get("thread_ts"), text: body.get("text") });
    return reply({ ok: true, ts: "1700000009.000100" });
  }
  return reply({ ok: false, error: "missing_scope" });
});
await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
const unlinked: { team: string; app?: string | undefined }[] = [];
const messaging = new MessagingService({
  threads: agents.messaging,
  agents: {
    listAgents: () => agents.listAgents(),
    respondToApproval: (input) => agents.respondToApproval(input),
    onEvent: () => () => {},
    createAgentProfile: (input) => agents.createAgentProfile(input),
    createMemory: (input) => agents.createMemory(input),
    ensureDeletable: (agentId) => agents.ensureAgentDeletable(agentId),
    deleteAgent: (agentId) => agents.deleteAgent(agentId),
    sidebarChatIds: () => agents.sidebarChatIds(),
  },
  credentials,
  drivers: [slackDriver({ ingress, origin })],
  downloadsRoot: join(root, "downloads"),
  sidebar,
  ingress,
  slackConnectAppId: newApp,
  slackAppAgents: new Map([[`${newApp}:${teamId}`, configured.id]]),
  slackOrigin: origin,
  slackApp: {
    authorize: (input) =>
      Effect.succeed(
        `https://example.test/authorize?${new URLSearchParams({ key: input.hostPublicKey, app: input.appId ?? "" })}`,
      ),
    unlink: (team, app) =>
      Effect.sync(() => {
        unlinked.push({ team, app });
      }),
    openExternal: async () => {},
  },
});

try {
  await runCauseEffect(messaging.start());
  const orchestrator = await runCauseEffect(messaging.addOrchestrator("slack", { workspaceId: teamId }));
  const page = await runCauseEffect(messaging.connectSlackWorkspace(false));
  assert.ok(page.nonce);
  const install = new URL(page.url).searchParams;
  assert.equal(install.get("app"), newApp);
  const key = install.get("key");
  assert.ok(key);
  const grant = await sealSlackWorkspaceGrant(key, page.nonce, {
    appId: newApp,
    workspaceId: teamId,
    workspaceName: "Synthetic workspace",
    botUserId: "UADDITIONAL",
    botToken: "fixture-additional-token",
    additionalApp: true,
  });
  assert.equal(await runCauseEffect(messaging.completeSlackWorkspace(page.nonce, grant)), true);
  const added = hostRecords.connectionForWorkspace("slack", `${newApp}:${teamId}`);
  assert.ok(added);
  assert.equal(hostRecords.connectionForWorkspace("slack", teamId)?.connectionId, legacyRecord.connectionId);

  const channel = "CTEST1";
  const thread = "1700000001.000100";
  const mention = "1700000002.000100";
  for (const [appId, botUserId] of [
    [oldApp, "ULEGACY"],
    [newApp, "UADDITIONAL"],
  ]) {
    const delivery = await runCauseEffect(
      messaging.deliver(teamId, {
        platform: "slack",
        kind: "events",
        retryNum: null,
        body: new TextEncoder().encode(
          JSON.stringify({
            type: "event_callback",
            team_id: teamId,
            api_app_id: appId,
            event_id: "E-SAME",
            event: {
              type: "app_mention",
              channel,
              channel_type: "channel",
              user: "UUSER",
              ts: mention,
              thread_ts: thread,
              text: `<@${botUserId}> reply here`,
            },
          }),
        ),
      }),
    );
    assert.equal(delivery.status, 200);
  }

  for (const { record, agentId, appId } of [
    { record: legacyRecord, agentId: orchestrator.agentId, appId: oldApp },
    { record: added, agentId: configured.id, appId: newApp },
  ]) {
    const delivery = await waitFor("mention mailbox", () =>
      mailbox.deliveryForKey(`messaging:${record.connectionId}:${channel}:${mention}`),
    );
    const link = hostRecords.linkByKey(record.connectionId, channel, thread);
    assert.ok(link);
    assert.equal(link.agentId, agentId);
    const turnId = `test-turn-${appId}`;
    await runCauseEffect(mailbox.markStarting(delivery.delivery.id));
    await runCauseEffect(mailbox.markRunning(delivery.delivery.id, turnId));
    const answer = `Answer from ${appId}`;
    hostDatabase.persistConversationChanges({
      agentId,
      threadId: link.threadId,
      activeTurnId: turnId,
      changedMessages: [
        {
          id: `answer-${appId}`,
          turnId,
          author: "assistant",
          source: "assistant",
          text: answer,
          status: "completed",
          createdAt: new Date().toISOString(),
        },
      ],
      eventType: "test.slack-answer",
    });
    agents.messaging.deliverySettled(delivery.delivery.id, "completed");
    assert.deepEqual(await waitFor("Slack thread reply", () => posts.find((post) => post.text === answer)), {
      appId,
      thread,
      text: answer,
    });
  }

  await runCauseEffect(messaging.disconnectSlackWorkspace(added.workspaceId));
  assert.deepEqual(unlinked, [{ team: teamId, app: newApp }]);
  assert.equal(messaging.slackOverview().connections.length, 1);
  assert.ok(agents.listAgents().some((agent) => agent.id === configured.id));
} finally {
  await runCauseEffect(messaging.stop());
  await runCauseEffect(agents.stop());
  hostDatabase.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}

const checks = [
  "Both mentions in the same Slack thread reach their own agents",
  "The real Slack driver posts each answer in the thread with that app's token",
  "Disconnecting the additional app preserves the original connection and dedicated agent",
];
const out = resolve(".openbot-build/messaging-slack-app-isolation-e2e");
await mkdir(out, { recursive: true });
await writeFile(resolve(out, "report.json"), JSON.stringify({ passed: true, checks }, null, 2));
for (const check of checks) process.stdout.write(`PASS ${check}\n`);
