// Run only against disposable stores. The native service uses the actual app-server
// adapter. The independent listener invokes the exec side of the same offline fixture.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { AGENT_PROVIDERS } from "@pokebots/contracts/ipc";
import { IndependentClient, IndependentSession } from "@pokebots/team-client/independent";
import { gc } from "bun";
import { Effect } from "effect";
import { IndependentServer } from "../src/main/independent/server";
import { browser, finish, home, pass, root, runCauseEffect, userData, waitFor } from "./session-runner-e2e-support";

if (process.argv.includes("--ui")) {
  const { buildFixture } = await import("./independent-ui-build");
  await buildFixture();
}
const executable = join(root, "codex");
process.env.OPENBOT_CODEX_PATH = executable;
process.env.CODEX_HOME = join(home, ".codex");
process.env.PATH = root + ":/usr/bin:/bin";
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");

writeFileSync(
  executable,
  `#!${process.execPath}
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
} else if (process.argv.includes("exec")) {
  const prompt = fs.readFileSync(0, "utf8");
  if (!prompt.includes("The field notes are in notes.txt.")) process.exit(1);
  process.stdout.write(fs.readFileSync("notes.txt", "utf8"));
  fs.appendFileSync("runs.txt", "one\\n");
} else {
  const write = data => process.stdout.write(JSON.stringify(data) + "\\n");
  require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
    const {id,method,params = {}} = JSON.parse(line);
    if (id == null) return;
    const result = result => write({id,result});
    switch (method) {
      case "account/read": return result({account:{type:"chatgpt",email:"test@example.invalid"}});
      case "account/rateLimits/read": return result({rateLimits:{limitId:"codex",primary:null,secondary:null},rateLimitsByLimitId:null});
      case "model/list": return result({data:[{model:"gpt-6-luna",displayName:"Luna"}]});
      case "plugin/list": return result({marketplaces:[]});
      case "config/read": return result({config:{mcp_servers:{}},layers:[]});
      case "thread/read":
      case "thread/resume":
      case "thread/start": return result({thread:{id:params.threadId || randomUUID(),turns:[]}});
      case "thread/unsubscribe": return result({status:"Unsubscribed"});
      case "thread/turns/list":
      case "thread/items/list": return result({data:[],nextCursor:null});
      case "turn/start": {
        const turnId = randomUUID();
        const {threadId} = params;
        result({turn:{id:turnId,status:"inProgress",items:[]}});
        write({method:"turn/started",params:{threadId,turn:{id:turnId}}});
        const item = {type:"agentMessage",id:randomUUID(),text:"The field notes are in notes.txt.",phase:"final_answer"};
        write({method:"item/completed",params:{threadId,turnId,item}});
        return write({method:"turn/completed",params:{threadId,turn:{id:turnId,status:"completed"}}});
      }
      default: return result({});
    }
  });
}
`,
  { mode: 0o700 },
);

async function open() {
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  });
  await runCauseEffect(service.initialize());
  return { service, database, store };
}

async function newAddress() {
  const reservation = createServer();
  await new Promise<void>((ready) => reservation.listen(0, "127.0.0.1", ready));
  const address = reservation.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((ready) => reservation.close(() => ready()));
  return address;
}

let native = await open();
async function close() {
  await runCauseEffect(native.service.stop());
  native.database.close();
}
async function check() {
  const { service } = native;
  const agent = await runCauseEffect(
    service.createAgent({
      name: "Chief",
      description: "Field notes",
      avatarSeed: "chief",
      avatarHue: null,
      provider: "codex",
      model: "gpt-6-luna",
      initialMessage: "Save the field notes in this workspace.",
    }),
  );
  const idle = () => service.listQueue(agent.id).deliveries.every((d) => d.status === "completed");
  await waitFor("main chat", idle);
  const task = await runCauseEffect(service.startTask({ agentId: agent.id, text: "Review the field notes." }));
  await waitFor(
    "task answer",
    () =>
      service.readTask(agent.id, task.id).messages.length === 2 &&
      !native.service.listTasks(agent.id).tasks.some((t) => t.activeTurnId || t.state === "running") &&
      idle(),
  );
  const source = native.store.list().find((a) => a.id === agent.id);
  assert(source?.threadId);
  const original = native.database.readConversation(agent.id, source.threadId).messages;
  const side = service.readTask(agent.id, task.id).messages;
  assert.equal(original.length, 2);
  pass("Native Codex main and task conversations completed on the synthetic service");
  writeFileSync(join(source.workspacePath, "notes.txt"), "Three cranes at the north pier.");
  const address = await newAddress();
  const url = "http://127.0.0.1:" + address.port;
  const token = randomBytes(32).toString("base64url");
  const directory = join(userData, "independent");
  mkdirSync(directory, { mode: 0o700 });
  const config = {
    machineId: "Contabo",
    port: address.port,
    url,
    ownerMemberId: "owner",
    ownerHash: createHash("sha256").update(token).digest("hex"),
    publishAgents: [agent.id],
    peer: null,
    webOrigins: ["http://127.0.0.1:19813"],
  };
  writeFileSync(join(directory, "pair.json"), JSON.stringify(config), { mode: 0o600 });
  let interrupt = false;
  let committed = false;
  const listener = () => {
    return new IndependentServer(
      directory,
      () => "owner",
      async () => ({
        name: "Chief",
        model: "gpt-6-luna",
        instructions: "Take notes.",
        workspace: source.workspacePath,
        memories: [],
      }),
      (agentId, taskId, stage) => {
        const id = native.service.migrateIndependentThread(agentId, taskId, stage);
        if (interrupt) {
          committed = true;
          throw new Error("Stopped after the native commit");
        }
        return id;
      },
    );
  };
  let server = listener();
  let listening = true;
  await Effect.runPromise(server.listen());
  const client = new IndependentClient(url, token);
  try {
    await waitFor("published", () => server.servers("owner", agent.id).length > 0);
    assert((await client.state()).canMigrate);
    const preflight = (origin: string) => fetch(url + "/threads/migrate", { method: "OPTIONS", headers: { origin } });
    assert.equal((await preflight("https://untrusted.invalid")).status, 403);
    assert.equal((await preflight("http://127.0.0.1:19813")).status, 204);
    await assert.rejects(new IndependentClient(url, randomBytes(32).toString("base64url")).migrate(agent.id, null));
    await assert.rejects(client.migrate(agent.id, randomUUID()));
    if (!process.argv.includes("--ui")) {
      const unsupported = await runCauseEffect(
        service.startTask({ agentId: agent.id, text: "Read the system entry." }),
      );
      await waitFor(
        "second task",
        () =>
          service.readTask(agent.id, unsupported.id).messages.length === 2 &&
          !service.listTasks(agent.id).tasks.some((t) => t.activeTurnId || t.state === "running") &&
          idle(),
      );
      assert(unsupported.threadId && original[0]);
      const snapshot = native.database.readConversation(agent.id, unsupported.threadId);
      native.database.persistConversation(
        {
          ...snapshot,
          messages: [
            ...snapshot.messages,
            {
              id: randomUUID(),
              author: "system",
              source: "system",
              status: "completed",
              createdAt: new Date().toISOString(),
              text: "Retain this entry.",
            },
          ],
        },
        "synthetic.entry",
      );
      await assert.rejects(client.migrate(agent.id, unsupported.id));
      assert.equal(native.database.readConversation(agent.id, unsupported.threadId).messages.length, 3);
      pass("Refused system content and retained all messages in the original conversation");
    }
    const unsafe = join(source.workspacePath, ".env");
    writeFileSync(unsafe, "synthetic");
    await assert.rejects(client.migrate(agent.id, null));
    assert.deepEqual((await client.state()).threads, []);
    renameSync(unsafe, join(source.workspacePath, "safe.txt"));
    pass("Refused unknown origin, wrong login, unknown task and unsafe workspace before activation");
    if (process.argv.includes("--ui")) {
      const { captureNative } = await import("./independent-ui-e2e");
      await captureNative(url, agent.id, token);
      pass("Production desktop IPC, Run on migration and send, cold web access and second send");
      return;
    }
    const refused = async (taskId?: string) => {
      await assert.rejects(
        runCauseEffect(
          native.service.sendMessage({
            agentId: agent.id,
            ...(taskId === undefined ? {} : { taskId }),
            text: "A stale write",
          }),
        ),
      );
      await assert.rejects(
        runCauseEffect(
          native.service.updateSessionPlacement({ agentId: agent.id, taskId: taskId ?? null, runOn: null }),
        ),
      );
    };
    interrupt = true;
    await assert.rejects(client.migrate(agent.id, null));
    assert.deepEqual((await client.state()).origins, []);
    assert(committed, "The native commit must precede the simulated interruption");
    assert.deepEqual((await client.state()).threads, []);
    await refused();
    await Effect.runPromise(server.close());
    listening = false;
    await close();
    // Release Bun SQLite statements before reopening the exclusive database in this process.
    gc(true);
    native = await open();
    interrupt = false;
    server = listener();
    await Effect.runPromise(server.listen());
    listening = true;
    await waitFor("publication after restart", () => server.servers("owner", agent.id).length > 0);
    await refused();
    const main = await client.migrate(agent.id, null);
    assert.equal((await client.migrate(agent.id, null)).id, main.id);
    assert.equal((await client.state()).threads.length, 1);
    const imported = await client.history(main.id);
    assert.deepEqual(
      imported.map((e) => e.text),
      original.map((e) => e.text),
    );
    assert.deepEqual(
      imported.map((e) => e.role),
      original.map((e) => e.author),
    );
    pass("Native fence survived a restart before activation. Retry restored one copy with the full main chat");
    const moved = await client.migrate(agent.id, task.id);
    assert.deepEqual(
      (await client.history(moved.id)).map((e) => e.text),
      side.map((e) => e.text),
    );
    await refused(task.id);
    const reopened = new IndependentSession(client);
    await reopened.open(agent.id, task.id);
    assert.equal(reopened.read().thread?.id, moved.id);
    assert.deepEqual(
      reopened.read().entries.map((e) => e.text),
      side.map((e) => e.text),
    );
    pass("Opening the same native task resolved its activated thread without a new migration");
    pass("Existing task migrated independently and native send and placement were blocked");
    const requestId = randomUUID();
    await client.send(main.id, "Read the field notes.", requestId);
    await client.send(main.id, "Read the field notes.", requestId);
    const deadline = Date.now() + 10000;
    while ((await client.history(main.id)).length < 4) {
      assert(Date.now() < deadline, "Local execution did not complete");
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const replies = await client.history(main.id);
    assert.equal(replies.length, 4);
    assert.equal(replies.at(-1)?.text, "Three cranes at the north pier.");
    assert.equal(native.database.readConversation(agent.id, source.threadId).messages.length, 2);
    pass("The local command used original history and files. Duplicate send did not run twice");

    // Exercise a migrated native chat through the peer protocol, not only
    // a thread created directly on an independent listener.
    const remote = join(userData, "second");
    mkdirSync(remote, { mode: 0o700 });
    const second = await newAddress();
    const peerUrl = `http://127.0.0.1:${second.port}`;
    const login = randomBytes(32).toString("base64url");
    const inbound = randomBytes(32).toString("base64url");
    const outbound = randomBytes(32).toString("base64url");
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    writeFileSync(
      join(remote, "pair.json"),
      JSON.stringify({
        machineId: "OVH",
        port: second.port,
        url: peerUrl,
        ownerMemberId: "owner",
        ownerHash: digest(login),
        peer: { id: "Contabo", url, inboundHash: digest(outbound), outboundToken: inbound },
      }),
      { mode: 0o600 },
    );
    writeFileSync(
      join(directory, "pair.json"),
      JSON.stringify({
        ...config,
        peer: { id: "OVH", url: peerUrl, inboundHash: digest(inbound), outboundToken: outbound },
      }),
      { mode: 0o600 },
    );
    const owner = new IndependentServer(remote, () => "owner");
    await Effect.runPromise(owner.listen());
    try {
      await waitFor("published agent on peer", () => owner.servers("owner", agent.id).length > 0);
      await client.transfer(main.id, "OVH");
      await assert.rejects(client.send(main.id, "Stale owner", randomUUID()));
      await refused();
      await Effect.runPromise(server.close());
      listening = false;
      const cold = new IndependentClient(peerUrl, login);
      assert.deepEqual(await cold.history(main.id), replies);
      await cold.send(main.id, "Use the copied notes with home offline.", randomUUID());
      const limit = Date.now() + 10000;
      while ((await cold.history(main.id)).length < 6) {
        assert(Date.now() < limit, "No local reply on the peer");
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      assert.equal((await cold.history(main.id)).at(-1)?.text, "Three cranes at the north pier.");
      await refused();
      gc(true);
      server = listener();
      await Effect.runPromise(server.listen());
      listening = true;
      await cold.transfer(main.id, "Contabo");
      const returned = new IndependentSession(client);
      await returned.open(agent.id, null);
      assert.equal(returned.read().thread?.id, main.id);
      assert.equal(returned.read().entries.length, 6);
      await refused();
      pass(
        "Transferred native chat and files, read and ran locally with home listener down, returned to the original chat with six entries",
      );
    } finally {
      await Effect.runPromise(owner.close());
    }
  } finally {
    if (listening) await Effect.runPromise(server.close());
  }
}
let error: string | undefined;
try {
  await check();
} catch (cause) {
  error = cause instanceof Error ? cause.stack : "Native check failed";
} finally {
  await close();
  await finish("independent-native", { passed: !error, ...(error === undefined ? {} : { error }) });
}
