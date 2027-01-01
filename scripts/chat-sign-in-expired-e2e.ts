// Checks what every chat stores when a provider account's own sign-in dies. The real `AgentService`,
// `CodexAppServerClient` and `ClaudeAgentClient` run on a temporary profile. A stand-in `codex`
// executable has an account while `$CODEX_HOME/auth.json` exists and fails a turn with the text a
// prompt names. The stand-in `claude` executable of the "Run on" checks fails a turn as a prompt names.
// The "Run on" checks use the real `SessionRunnerHost` and `SessionRunnerClient`.
// Checks:
//   1. Codex's revoked refresh token stores `signInExpired` in the agent's own chat and in a side
//      session, adds the sign-in note, and marks ChatGPT as waiting for a sign-in.
//   2. A refresh that still reads the old saved account does not mark it connected again.
//   3. A message queued behind the failed turn waits, and runs by itself after a new sign-in.
//   4. A turn error that only says 401, as an MCP server or a tool does, stays as it is.
//   5. A turn that fails after a newer sign-in does not sign ChatGPT out again.
//   6. A second account's revoked token shows only that account as signed out, until its next sign-in.
//   7. On a runner, a failed turn and a refused start name that computer and leave this server signed in.
//      Each note states that computer as a value.
//   8. Codex's `unauthorized` code with a sentence that Pokebots does not know gets the note.
//   9. Claude's `authentication_failed` with a sentence that Pokebots does not know gets the note.
//  10. That code with an API key or with Cloudflare's block page, and a 401 of a tool, get no note.
//  11. A Claude turn on a runner gets a note that names that computer.
//  12. The notes keep their values after a restart of the server.
// Run: bun scripts/chat-sign-in-expired-e2e.ts
// Report: .openbot-build/chat-sign-in-expired-e2e/report.json

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_PROVIDERS, defaultProviderModel, providerSignInFailure } from "@pokebots/contracts/ipc";
import { ProviderAccountStore } from "../src/backend/agent/provider-account-store";
import {
  ClaudeStandIn,
  checks,
  createAgent as createClaudeAgent,
  createHome,
  finish,
  installStandIn,
  MEMBER,
  pass,
  root,
  runCauseEffect,
  settle,
  sourceText,
  waitFor,
} from "./session-runner-e2e-support";

const codexHome = join(root, "codex-home");
const authPath = join(codexHome, "auth.json");
const release = join(root, "release-codex");
const executable = join(root, "codex");
// In a hosted Pokebots these would reserve screens of the live server for the test agents.
delete process.env.OPENBOT_AGENT_SCREEN_BIN;
process.env.CODEX_HOME = codexHome;
process.env.OPENBOT_CODEX_PATH = executable;
// The Claude cases use a Claude account sign-in on Anthropic's own API, whatever runs this check.
for (const name of Object.keys(process.env)) if (/^(ANTHROPIC_|CLAUDE_CODE_)/u.test(name)) delete process.env[name];
process.env.CLAUDE_CONFIG_DIR = join(root, "claude-config");
await installStandIn();
const { CodexAppServerClient } = await import("../src/backend/app-server-client");

const REVOKED =
  "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.";
const MCP_401 = 'MCP server "tracker" failed: HTTP 401 Unauthorized';

await writeFile(
  executable,
  `#!${process.execPath}
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 99.0.0\\n");
  process.exit(0);
}
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
// Each account has its own folder, so its own saved sign-in.
const authFile = require("node:path").join(process.env.CODEX_HOME, "auth.json");
const signedIn = () => fs.existsSync(authFile);
const email = () => JSON.parse(fs.readFileSync(authFile, "utf8")).email ?? "codex@example.com";
if (process.argv.includes("login")) {
  fs.writeFileSync(authFile, JSON.stringify({ email: "second@example.com", tokens: { refresh_token: "rt-again" } }));
  process.exit(0);
}
const end = (threadId, id, status) => write({ method: "turn/completed", params: { threadId, turn: { id, status } } });
const fail = (threadId, turnId, message) => {
  write({ method: "error", params: { threadId, turnId, willRetry: false, error: { message } } });
  end(threadId, turnId, "failed");
};
// OpenBot saves a placeholder for each of its MCP servers and reads it back.
const servers = {};
const run = (threadId, turnId, text) => {
  if (text.includes("[mcp401]")) return fail(threadId, turnId, ${JSON.stringify(MCP_401)});
  if (text.includes("[wait-revoked]")) {
    const timer = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(release)})) return;
      clearInterval(timer);
      fail(threadId, turnId, ${JSON.stringify(REVOKED)});
    }, 20);
    return;
  }
  if (text.includes("[unauthorized]")) {
    const error = { message: "The seat key evaporated.", codexErrorInfo: "unauthorized" };
    write({ method: "error", params: { threadId, turnId, willRetry: false, error } });
    return end(threadId, turnId, "failed");
  }
  if (text.includes("[revoked]")) return fail(threadId, turnId, ${JSON.stringify(REVOKED)});
  write({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: randomUUID(), text: "Done." } } });
  end(threadId, turnId, "completed");
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined || !message.method) return;
  const reply = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "account/read":
      return reply({ account: signedIn() ? { type: "chatgpt", email: email() } : null, requiresOpenaiAuth: true });
    case "account/rateLimits/read": return reply({ rateLimits: null, rateLimitsByLimitId: null });
    case "model/list": return reply({ data: [{ model: ${JSON.stringify(defaultProviderModel("codex"))}, displayName: "Codex" }] });
    case "plugin/list": return reply({ marketplaces: [] });
    case "config/read":
      return reply({
        config: { mcp_servers: servers },
        layers: [{ name: { type: "user", file: "config.toml" }, version: "1", config: { mcp_servers: servers } }],
      });
    case "config/batchWrite":
      for (const edit of message.params.edits) servers[edit.keyPath.split(".").slice(1).join(".").replaceAll('"', "")] = edit.value;
      return reply({});
    case "thread/start":
    case "thread/resume":
    case "thread/fork":
      return reply({ thread: { id: message.params.threadId ?? randomUUID() } });
    case "turn/start": {
      const turnId = randomUUID();
      reply({ turn: { id: turnId } });
      const text = (message.params.input ?? []).map((part) => part.text ?? "").join("\\n");
      // Only the prompt of this turn: a history handoff can quote an older one.
      // As a real turn, it ends after the reply to turn/start has arrived, also through a runner.
      write({ method: "turn/started", params: { threadId: message.params.threadId, turn: { id: turnId, status: "inProgress" } } });
      return setTimeout(() => run(message.params.threadId, turnId, text.slice(text.lastIndexOf("say "))), 250);
    }
    // A message sent during a turn stays in the queue, not in the running turn.
    case "turn/steer": return write({ id: message.id, error: { code: -32601, message: "No steer." } });
    default: return reply({});
  }
});
process.stdin.on("end", () => process.exit(0));
`,
  { mode: 0o755 },
);
await mkdir(codexHome, { recursive: true });
let generation = 0;
/** A sign-in writes the file again, as a Connect or `codex login` does. */
const signIn = () => writeFileSync(authPath, JSON.stringify({ tokens: { refresh_token: `rt-${++generation}` } }));
signIn();

const newCodexClient = (accountEnvironment: Readonly<Record<string, string>> = {}) =>
  new CodexAppServerClient(executable, 5_000, { CODEX_HOME: codexHome, ...accountEnvironment });
const accounts = new ProviderAccountStore(join(root, "provider-accounts.json"), join(root, "provider-accounts"));
await runCauseEffect(accounts.load());
const second = await runCauseEffect(accounts.create("codex"));
assert.ok(second);
await writeFile(
  join(accounts.home(second), "auth.json"),
  JSON.stringify({ email: "second@example.com", tokens: { refresh_token: "rt-second" } }),
);
let h = await createHome({
  serviceOptions: {
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    clientFactory: (_provider, _cli, _confinement, accountEnvironment) => newCodexClient(accountEnvironment),
    providerAccounts: accounts,
  },
});

const EXPIRED = sourceText("error.provider.signInExpired", { provider: "ChatGPT" });
const CLAUDE_EXPIRED = sourceText("error.provider.signInExpired", { provider: "Claude" });
const claude = () => h.service.getStatus().providers?.find((row) => row.id === "claude");
const HOME_CODEX = { kind: "sign-in-expired", provider: "codex", scope: "home" } as const;
const codex = () => h.service.getStatus().providers?.find((row) => row.id === "codex");
const waitForCodex = (state: string) => waitFor(`ChatGPT to be ${state}`, () => codex()?.state === state);
const notes = async (agentId: string) =>
  (await runCauseEffect(h.service.readConversation(agentId))).messages.filter((message) =>
    message.itemType?.startsWith("sign-in-failure:"),
  );

async function createAgent(name: string): Promise<string> {
  const agent = await runCauseEffect(
    h.service.createAgent({
      name,
      description: "Checks a dead sign-in.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "say hello",
      provider: "codex",
      model: defaultProviderModel("codex"),
    }),
  );
  await waitFor(`${name} to be idle`, () => {
    const { deliveries } = h.service.listQueue(agent.id);
    return deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));
  });
  h.agentIds.add(agent.id);
  return agent.id;
}

let error: string | undefined;
try {
  const writer = await createAgent("Writer");

  /** Starts a turn that fails when `release` exists. */
  const startSlow = async () => {
    await rm(release, { force: true });
    const receipt = await runCauseEffect(h.service.sendMessage({ agentId: writer, text: "say [wait-revoked]" }));
    const id = receipt.deliveries[0]?.id ?? "";
    await waitFor("the slow turn to run", () => h.mailbox.getDelivery(id)?.delivery.status === "running");
    await settle(50);
    return id;
  };
  const failSlow = async (id: string) => {
    writeFileSync(release, "go");
    await waitFor("the slow turn to fail", () => h.mailbox.getDelivery(id)?.delivery.status === "failed");
    await settle();
  };

  const own = await startSlow();
  const waiting = await runCauseEffect(h.service.sendMessage({ agentId: writer, text: "say after sign-in" }));
  const waitingId = waiting.deliveries[0]?.id ?? "";
  await failSlow(own);
  assert.equal(h.mailbox.getDelivery(own)?.delivery.error, EXPIRED);
  await waitForCodex("sign-in-required");
  const [note] = await notes(writer);
  assert.equal(note?.itemType, "sign-in-failure:codex");
  assert.equal(note?.text, EXPIRED);
  assert.deepEqual(note && providerSignInFailure(note), HOME_CODEX);
  pass("the revoked token stores signInExpired in the agent's chat and marks ChatGPT signed out");

  await runCauseEffect(h.service.refreshProviders({ automatic: true }));
  assert.equal(codex()?.state, "sign-in-required", "The old saved account was believed.");
  pass("a refresh that reads the old saved account does not mark ChatGPT connected");

  assert.deepEqual(
    [h.mailbox.getDelivery(waitingId)?.delivery.status, h.mailbox.getDelivery(waitingId)?.delivery.error],
    ["queued", null],
  );
  signIn();
  await waitFor(
    "the waiting message to run by itself",
    () => h.mailbox.getDelivery(waitingId)?.delivery.status === "completed",
  );
  assert.equal(codex()?.state, "available");
  pass("a queued message waits and runs by itself after a new sign-in");

  const task = await runCauseEffect(h.service.startTask({ agentId: writer, text: "say [revoked]" }));
  const stored = () => h.service.listTasks(writer).tasks.find((entry) => entry.id === task.id);
  await waitFor("the side session to fail", () => stored()?.error);
  assert.equal(stored()?.error, EXPIRED);
  const sideNote = h.service.readTask(writer, task.id).messages.find((entry) => providerSignInFailure(entry));
  assert.deepEqual(sideNote && providerSignInFailure(sideNote), HOME_CODEX);
  await waitForCodex("sign-in-required");
  pass("a side session stores signInExpired as its error");
  signIn();
  await waitForCodex("available");

  const tool = await h.send(writer, "say [mcp401]");
  assert.deepEqual(tool, { status: "failed", error: MCP_401 });
  assert.equal(codex()?.state, "available");
  assert.equal((await notes(writer)).length, 1, "A 401 of a tool got a sign-in note.");
  pass("a turn error with a 401 of an MCP server stays unchanged");

  const stale = await startSlow();
  signIn();
  await failSlow(stale);
  assert.equal(h.mailbox.getDelivery(stale)?.delivery.error, EXPIRED);
  assert.equal(codex()?.state, "available", "The old token signed out the new sign-in.");
  pass("a turn that fails after a newer sign-in does not sign ChatGPT out");

  const editor = await createAgent("Editor");
  const accountState = (id: string) => codex()?.accounts?.find((account) => account.id === id)?.state;
  await waitFor("the second account to be connected", () => accountState(second.id) === "connected");
  await runCauseEffect(h.service.updateAgent({ agentId: editor, providerAccountId: second.id }));
  assert.equal((await h.send(editor, "say hello")).status, "completed");
  assert.deepEqual(await h.send(editor, "say [revoked]"), { status: "failed", error: EXPIRED });
  await settle();
  assert.equal(accountState(second.id), "signed-out");
  // Each account is read again when the provider connects, five minutes or more after its last check.
  const realNow = Date.now;
  Date.now = () => realNow() + 10 * 60_000;
  try {
    await rm(authPath);
    await runCauseEffect(h.service.refreshProviders({ automatic: false }));
    await waitForCodex("sign-in-required");
    signIn();
    await runCauseEffect(h.service.refreshProviders({ automatic: false }));
    await waitForCodex("available");
    await settle(1_000);
  } finally {
    Date.now = realNow;
  }
  assert.equal(accountState(second.id), "signed-out", "The old saved account was believed.");
  assert.equal(accountState("default"), "connected");
  assert.equal(codex()?.state, "available");
  await runCauseEffect(h.service.connectProviderAccount("codex", second.id, async () => undefined));
  await waitFor("the second account to be connected again", () => accountState(second.id) === "connected");
  assert.equal((await h.send(editor, "say hello")).status, "completed");
  pass("a revoked token of a second account signs out only that account, until its next sign-in");

  // ---- on a runner ----
  let refuse = false;
  const machine = "Test Desktop";
  const runner = h.addRunner({
    runnerId: "runner-sign-in-0001",
    machineName: machine,
    providers: () => ["codex"],
    wrapClient: () => {
      if (refuse) throw new Error(sourceText("error.provider.cliNotReady", { provider: "ChatGPT" }));
      return newCodexClient();
    },
  });
  await waitFor("the runner to be online", () =>
    h.host.machines(MEMBER, writer).some((entry) => entry.id === runner.runnerId && entry.online),
  );
  const RUNNER_EXPIRED = sourceText("error.agent.runnerSignInExpired", { machine, provider: "ChatGPT" });
  await runCauseEffect(h.service.updateSessionPlacement({ agentId: writer, taskId: null, runOn: runner.runnerId }));
  const homeNotes = (await notes(writer)).length;
  const remote = await h.send(writer, "say [revoked]");
  assert.deepEqual(remote, { status: "failed", error: RUNNER_EXPIRED });
  await settle();
  assert.equal(codex()?.state, "available");
  const runnerNotes = await notes(writer);
  assert.equal(runnerNotes.length, homeNotes + 1);
  const runnerFailure = { kind: "sign-in-expired", provider: "codex", scope: "runner", machineId: runner.runnerId };
  const lastNote = runnerNotes.at(-1);
  assert.deepEqual(lastNote && providerSignInFailure(lastNote), runnerFailure);
  pass("a failed turn on a runner names that computer and leaves this server signed in");

  refuse = true;
  const refused = await runCauseEffect(
    h.service.startTask({ agentId: writer, text: "say hello", runOn: runner.runnerId }),
  );
  const refusedTask = () => h.service.listTasks(writer).tasks.find((entry) => entry.id === refused.id);
  await waitFor("the refused start to fail", () => refusedTask()?.error);
  assert.equal(refusedTask()?.error, RUNNER_EXPIRED);
  const refusedNote = h.service.readTask(writer, refused.id).messages.find((entry) => providerSignInFailure(entry));
  assert.deepEqual(refusedNote && providerSignInFailure(refusedNote), runnerFailure);
  assert.equal(codex()?.state, "available");
  pass("a refused start on a runner names that computer");
  assert.ok(existsSync(authPath));

  // ---- the codes of the provider, with sentences that Pokebots does not know ----
  await runCauseEffect(h.service.updateSessionPlacement({ agentId: writer, taskId: null, runOn: null }));
  const before = (await notes(writer)).length;
  assert.deepEqual(await h.send(writer, "say [unauthorized]"), { status: "failed", error: EXPIRED });
  await settle();
  const coded = await notes(writer);
  assert.equal(coded.length, before + 1);
  const codedNote = coded.at(-1);
  assert.deepEqual(codedNote && providerSignInFailure(codedNote), HOME_CODEX);
  pass("Codex's unauthorized code with a new sentence gets the sign-in note");

  // A home on Claude only, on the same profile, so no other provider takes a failed message over.
  await h.close();
  const claudeHome = () =>
    createHome({ serviceOptions: { clientFactory: (_provider, cli) => new ClaudeStandIn(cli) } });
  h = await claudeHome();
  const reader = (await createClaudeAgent(h, "Reader")).id;
  const homeClaude = { kind: "sign-in-expired", provider: "claude", scope: "home" } as const;
  assert.deepEqual(await h.send(reader, "[turn:dead] [auth-failed]"), { status: "failed", error: CLAUDE_EXPIRED });
  await waitFor("Claude to need a sign-in", () => claude()?.state === "sign-in-required");
  const [claudeNote] = await notes(reader);
  assert.equal(claudeNote?.text, CLAUDE_EXPIRED);
  assert.deepEqual(claudeNote && providerSignInFailure(claudeNote), homeClaude);
  pass("Claude's authentication_failed with a new sentence gets the sign-in note");

  const reconnect = async () => {
    await runCauseEffect(h.service.refreshProviders({ automatic: false }));
    await waitFor("Claude to be connected", () => claude()?.state === "available");
  };
  await reconnect();
  const unchanged = async (label: string, prompt: string) => {
    assert.equal((await h.send(reader, prompt)).status, "failed");
    await settle();
    assert.equal((await notes(reader)).length, 1, `${label} got a sign-in note.`);
    assert.equal(claude()?.state, "available", `${label} signed Claude out.`);
  };
  process.env.ANTHROPIC_API_KEY = "sk-ant-not-a-real-key";
  try {
    await unchanged("A refused API key", "[turn:key] [auth-failed]");
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
  await unchanged("Cloudflare's block page", "[turn:blocked] [auth-blocked]");
  await unchanged("A 401 of a tool", "[turn:tool] [mcp401]");
  pass("an API key, the Cloudflare block and a tool's 401 get no sign-in note");

  const claudeRunner = h.addRunner({ runnerId: "runner-sign-in-0002", machineName: machine });
  await waitFor("the Claude runner to be online", () =>
    h.host.machines(MEMBER, reader).some((entry) => entry.id === claudeRunner.runnerId && entry.online),
  );
  await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: reader, taskId: null, runOn: claudeRunner.runnerId }),
  );
  assert.deepEqual(await h.send(reader, "[turn:far] [auth-failed]"), {
    status: "failed",
    error: sourceText("error.agent.runnerSignInExpired", { machine, provider: "Claude" }),
  });
  await settle();
  assert.equal(claude()?.state, "available");
  const farNote = (await notes(reader)).at(-1);
  const farFailure = {
    kind: "sign-in-expired",
    provider: "claude",
    scope: "runner",
    machineId: claudeRunner.runnerId,
  } as const;
  assert.deepEqual(farNote && providerSignInFailure(farNote), farFailure);
  pass("a Claude turn on a runner gets a note that names that computer");

  const failuresOf = async (agentId: string) => (await notes(agentId)).map((entry) => providerSignInFailure(entry));
  const kept = [await failuresOf(writer), await failuresOf(reader)];
  await h.close();
  h = await claudeHome();
  assert.deepEqual([await failuresOf(writer), await failuresOf(reader)], kept);
  assert.deepEqual(kept[1], [homeClaude, farFailure]);
  pass("the notes keep their values after a restart of the server");
} catch (failure) {
  error = failure instanceof Error ? (failure.stack ?? failure.message) : String(failure);
} finally {
  await h.close();
  await rm(release, { force: true });
  await finish("chat-sign-in-expired-e2e", { passed: !error && checks.length === 14, ...(error ? { error } : {}) });
}
