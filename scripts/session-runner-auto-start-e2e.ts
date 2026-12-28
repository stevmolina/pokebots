// Real home, database and runner client with a stand-in provider and controlled heartbeat.
import assert from "node:assert/strict";
import { existsSync, unlinkSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import { runnerSessionId, SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  type Home,
  installStandIn,
  isAlive,
  MEMBER,
  pass,
  releaseFile,
  releaseTurn,
  root,
  runCauseEffect,
  SERVER,
  serverRunnerId,
  sourceText,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

await installStandIn();
const pairingDir = join(root, "pairing");
let h = await createHome({ pairingDir });
const runnerId = serverRunnerId("build-server", SERVER);
const sessionId = runnerSessionId(runnerId);
const sender = { id: MEMBER, name: "Test member" };
const heartbeat = (busy: boolean) => {
  assert.ok(
    h.host.setState(
      MEMBER,
      sessionId,
      {
        runnerId,
        machineName: "Build server",
        kind: "server",
        available: true,
        providers: ["claude"],
        busy,
        readiness: { claude: true, codex: false, github: true },
        load: { cpuPercent: 10, memoryAvailableBytes: 4e9, diskFreeBytes: 8e9, runningThreads: 0, maxThreads: 1 },
      },
      { paired: true },
    ),
  );
};
function connect() {
  h.addRunner({ runnerId: "build-server", machineName: "Build server", sessionId });
  heartbeat(false);
}
async function checkHeadlessPollRecovery(home: Home): Promise<void> {
  const agent = await createAgent(home, "Headless reconnect test");
  const { startHeadlessRunner } = await import("../src/main/headless-runner");
  const { ensureRunnerDir, homeServerId, readRunnerId } = await import("../src/main/headless-runner-store");
  const { routeSessionRunnerV2 } = await import("../src/main/team-api/route-session-runner-v2");
  const pairing = home.host.runnerPairing();
  assert.ok(pairing);
  const routes = {
    pairing: pairing.store,
    dialOut: pairing.dialOut,
    host: home.host,
    agentsOnlyFor: () => [agent.id],
    singleOwner: () => MEMBER,
  };
  let losePoll = false;
  let refuseOutput = false;
  let unauthorized = false;
  const polls: { current?: ServerResponse; retry?: ServerResponse } = {};
  const recoveryRequests: string[] = [];
  let checkRequests = false;
  const http = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === SESSION_RUNNER_V2_ROUTES.poll) {
      if (losePoll) {
        polls.retry = response;
        return;
      }
      polls.current = response;
    } else if (refuseOutput && url.pathname === SESSION_RUNNER_V2_ROUTES.out) {
      request.once("end", () => {
        response.writeHead(503).end();
        refuseOutput = false;
      });
      request.resume();
      return;
    } else if (checkRequests) recoveryRequests.push(url.pathname);
    void routeSessionRunnerV2({ request, response, method: request.method ?? "POST", url }, routes).catch(() => {
      response.destroy();
    });
  });
  const codexPath = process.env.OPENBOT_CODEX_PATH;
  const antigravityPath = process.env.OPENBOT_ANTIGRAVITY_PATH;
  // This scenario only uses the stand-in Claude.
  process.env.OPENBOT_CODEX_PATH = join(root, "no-codex");
  process.env.OPENBOT_ANTIGRAVITY_PATH = join(root, "no-antigravity");
  let runner: Awaited<ReturnType<typeof startHeadlessRunner>> | undefined;
  try {
    await new Promise<void>((listening) => http.listen(0, "127.0.0.1", listening));
    const address = http.address();
    assert.ok(address && typeof address !== "string");
    const homeUrl = `http://127.0.0.1:${address.port}`;
    const dir = ensureRunnerDir(join(root, "headless"));
    const id = serverRunnerId(readRunnerId(dir), homeServerId(homeUrl));
    home.host.attach({
      send: (session, event) => session === runnerSessionId(id) && home.host.sendPaired(id, event),
      agentsOnlyFor: (memberId) => (routes.singleOwner() === memberId ? routes.agentsOnlyFor() : []),
    });
    const code = await pairing.store.issuePairingCode({ trust: "owner-server" });
    const name = "Headless reconnect runner";
    const { token } = await pairing.store.consumePairingCode({
      code,
      memberId: MEMBER,
      runnerId: id,
      kind: "server",
      name,
    });
    runner = await startHeadlessRunner({
      dir,
      homeUrl,
      token,
      name,
      kind: "server",
      onUnauthorized: () => {
        unauthorized = true;
      },
    });
    assert.ok(runner.providers().includes("claude"));
    await waitFor("the headless heartbeat", () =>
      home.host.machines(MEMBER, agent.id).find((m) => m.id === id && m.online),
    );

    const task = await runCauseEffect(
      home.service.startTask({ agentId: agent.id, text: "[turn:poll-loss] [wait] Finish after poll loss.", runOn: id }),
    );
    const first = await waitFor("the waiting turn", () => turnLog().find((entry) => entry.tag === "poll-loss"));
    const nextPoll = () =>
      waitFor("the next poll", () => (polls.current && !polls.current.writableEnded ? polls.current : null));
    await waitFor("the host to record the turn", () => home.service.readTask(agent.id, task.id).activeTurnId);
    const inFlight = await nextPoll();
    losePoll = true;
    inFlight.writeHead(503, { "content-type": "application/json" }).end('{"error":"Test poll failure"}');
    const reconnect = await waitFor("the retry poll", () => polls.retry);
    assert.ok(isAlive(first.pid), "A failed poll stopped the provider.");

    checkRequests = true;
    releaseTurn();
    await waitFor("the provider to emit its answer", () => existsSync(join(root, "finished-poll-loss")));
    losePoll = false;
    reconnect.writeHead(200, { "content-type": "application/json" }).end('{"events":[]}');
    await waitFor("the recovered answer on the host", () =>
      home.service.readTask(agent.id, task.id).messages.some((message) => message.text === "Done: poll-loss"),
    );
    assert.equal(recoveryRequests[0], SESSION_RUNNER_V2_ROUTES.state, "Output bypassed the recovery announcement.");

    await waitFor("the recovered turn to finish", () => home.service.readTask(agent.id, task.id).activeTurnId === null);
    const transcript = () => home.service.readTask(agent.id, task.id).messages;
    assert.equal(
      transcript().find((message) => message.text.includes("[turn:poll-loss]"))?.delivery?.status,
      "completed",
    );
    unlinkSync(releaseFile);
    const next = home.send(agent.id, "[turn:poll-followup] [wait] Continue.", task.id);
    await waitFor(
      "the next turn to start",
      () =>
        home.service.readTask(agent.id, task.id).activeTurnId &&
        turnLog().some((entry) => entry.tag === "poll-followup"),
    );
    refuseOutput = true;
    releaseTurn();
    await waitFor("a refused output batch", () => !refuseOutput);
    const retry = await nextPoll();
    delete polls.retry;
    losePoll = true;
    retry.writeHead(503).end();
    const reconnected = await waitFor("recovery after a refused batch", () => polls.retry);
    losePoll = false;
    reconnected.writeHead(200, { "content-type": "application/json" }).end('{"events":[]}');
    const followup = await next;
    assert.equal(transcript().filter((message) => message.text === "Done: poll-loss").length, 1);
    assert.equal(followup.status, "completed", followup.error ?? "");
    assert.equal(turnLog().filter((entry) => entry.tag === "poll-loss").length, 1);
    assert.equal(turnLog().find((entry) => entry.tag === "poll-followup")?.pid, first.pid);
    assert.equal(transcript().filter((message) => message.text === "Done: poll-followup").length, 1);
    pass("a failed headless poll keeps the provider, announces on recovery and delivers its answer once");
    pass("a refused output batch reaches the host once on the same provider");
    const revoked = await nextPoll();
    revoked.writeHead(401).end();
    await waitFor("revocation to stop the provider", () => unauthorized && !isAlive(first.pid));
    pass("a revoked headless runner stops the provider without a grace period");
  } finally {
    try {
      await runner?.stop();
    } finally {
      if (codexPath === undefined) delete process.env.OPENBOT_CODEX_PATH;
      else process.env.OPENBOT_CODEX_PATH = codexPath;
      if (antigravityPath === undefined) delete process.env.OPENBOT_ANTIGRAVITY_PATH;
      else process.env.OPENBOT_ANTIGRAVITY_PATH = antigravityPath;
      await new Promise<void>((closed) => {
        http.close(() => closed());
        http.closeAllConnections();
      });
    }
  }
}

let error: string | undefined;
try {
  const agent = await createAgent(h, "Placement test");
  const agentId = agent.id;
  const store = h.host.runnerPairing()?.store;
  assert.ok(store);
  const code = await store.issuePairingCode({ trust: "owner-server" });
  await store.consumePairingCode({ code, memberId: MEMBER, runnerId, kind: "server", name: "Build server" });
  connect();
  const placement = () => h.service.listSessionPlacements(agentId);
  const input = { agentId, text: "[turn:first] Start.", clientMessageId: crypto.randomUUID(), runOn: AUTO_MACHINE_ID };
  const start = () => runCauseEffect(h.service.startTask(input, sender));
  const [task, concurrent, blocked] = await Promise.all([
    start(),
    start(),
    failureOf(h.service.startTask({ ...input, clientMessageId: crypto.randomUUID() }, sender)),
  ]);
  assert.ok(blocked.includes(sourceText("error.agent.autoUnavailable")), blocked);
  pass("a competing chat cannot claim the last slot before the next heartbeat");
  assert.equal(concurrent.id, task.id);
  await waitFor("runner answer", () =>
    h.service.readTask(agentId, task.id).messages.some((m) => m.text === "Done: first"),
  );
  assert.deepEqual(placement().threads, [{ taskId: task.id, runOn: runnerId }]);
  assert.deepEqual(placement().autoTaskIds, [task.id]);
  const first = turnLog().find((t) => t.tag === "first");
  assert.ok(first);
  assert.notEqual(first.cwd, agent.workspacePath);
  heartbeat(true);
  assert.equal((await start()).id, task.id);
  assert.equal(turnLog().filter((t) => t.tag === "first").length, 1);
  pass("two concurrent sends and a retry after load changed ran once on the selected server");

  const next = { ...input, text: "[turn:manual] Next.", clientMessageId: crypto.randomUUID() };
  const refused = await failureOf(h.service.startTask(next, sender));
  assert.ok(refused.includes(sourceText("error.agent.autoUnavailable")), refused);
  assert.equal(h.service.listTasks(agentId).tasks.length, 1);
  const manual = await runCauseEffect(h.service.startTask({ ...next, runOn: null }, sender));
  await waitFor("manual answer", () =>
    h.service.readTask(agentId, manual.id).messages.some((m) => m.text === "Done: manual"),
  );
  assert.equal(turnLog().find((t) => t.tag === "manual")?.cwd, agent.workspacePath);
  assert.deepEqual(placement().autoTaskIds, [task.id]);
  pass("no eligible target creates no thread, and explicit home can send the same message once");

  const agentIds = h.agentIds;
  await h.close();
  h = await createHome({ pairingDir, agentIds });
  assert.deepEqual(placement().autoTaskIds, [task.id]);
  assert.deepEqual(placement().threads, [{ taskId: task.id, runOn: runnerId }]);
  connect();
  heartbeat(true);
  const reply = await h.send(agentId, "[turn:again] Continue.", task.id);
  assert.equal(reply.status, "completed", reply.error ?? "");
  assert.equal(turnLog().find((t) => t.tag === "again")?.cwd, first.cwd);
  pass("a restart and changed load preserve the original folder and Auto label");
  h.host.sessionDisconnected(sessionId);
  const lost = await h.send(agentId, "[turn:offline] Continue.", task.id);
  assert.equal(lost.status, "failed");
  assert.ok(!turnLog().some((t) => t.tag === "offline"));
  assert.deepEqual(placement().threads, [{ taskId: task.id, runOn: runnerId }]);
  await runCauseEffect(h.service.updateSessionPlacement({ agentId, taskId: task.id, runOn: null }));
  assert.deepEqual(placement().threads, []);
  assert.equal(placement().autoTaskIds?.length ?? 0, 0);
  pass("a lost runner never resends at home and an explicit switch clears Auto");

  heartbeat(false);
  await runCauseEffect(h.store.updateAgent({ agentId, access: "workspace" }));
  const limited = await runCauseEffect(
    h.service.startTask({ agentId, text: "[turn:limited] Local.", runOn: AUTO_MACHINE_ID }, sender),
  );
  await waitFor("workspace answer", () =>
    h.service.readTask(agentId, limited.id).messages.some((m) => m.text === "Done: limited"),
  );
  assert.equal(turnLog().find((t) => t.tag === "limited")?.cwd, agent.workspacePath);
  assert.deepEqual(placement().autoTaskIds, [limited.id]);
  assert.deepEqual(placement().threads, []);
  pass("workspace-only access stays at home even with a ready server");
  await checkHeadlessPollRecovery(h);
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish("session-runner-auto-start-e2e", { passed: error === undefined, ...(error ? { error } : {}) });
}
