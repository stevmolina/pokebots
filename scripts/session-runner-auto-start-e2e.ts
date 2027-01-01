// Real home, database, queue and runner client with a stand-in provider, controlled heartbeat and home room.

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import { runnerSessionId, SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import type { HostMemory } from "../src/backend/host-memory";
import { RUNNER_IDLE_CLOSED_MESSAGE } from "../src/backend/session-runner/session-runner-port";
import { accountDigest } from "../src/main/session-runner-account";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  HEALTHY_MACHINE,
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
  settle,
  sourceText,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

await installStandIn();
const pairingDir = join(root, "pairing");

/** The home's resources, as a server's memory guard reads them. */
let room = Number.POSITIVE_INFINITY;
/** The time of the host is this far ahead, so a wait of the host ends without the wait. */
let clockOffset = 0;
let homeSignedIn = true;
let runnerMemory = 8 * 1_073_741_824;
const samples = new Set<() => void>();
const memory: HostMemory = {
  hostedPlan: false,
  level: () => "ok",
  startRoom: () => room,
  reserveTurn: () => () => {},
  subscribe: (listener) => {
    samples.add(listener);
    return () => samples.delete(listener);
  },
};
/** As the memory sample of a server does: the queue tries the chats that wait again. */
const sample = () => {
  for (const listener of samples) listener();
};
const open = (agentIds?: Set<string>) =>
  createHome({
    pairingDir,
    memory,
    ...(agentIds ? { agentIds } : {}),
    hostOptions: {
      pairingDir,
      now: () => Date.now() + clockOffset,
      autoHomeServer: true,
      autoHomeProviders: () => (homeSignedIn ? ["claude"] : []),
      homeStartRoom: () => room,
    },
  });
let h = await open();
const runnerId = serverRunnerId("build-server", SERVER);
const sessionId = runnerSessionId(runnerId);
const sender = { id: MEMBER, name: "Test member" };

const heartbeat = (busy: boolean, signedIn = true, github = true, sharedWorkspaces = false) => {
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
        sharedWorkspaces,
        readiness: { claude: signedIn, codex: false, github },
        load: { cpuPercent: 10, memoryAvailableBytes: 8e9, diskFreeBytes: 8e9, runningThreads: 0, maxThreads: 999 },
      },
      { paired: true },
    ),
  );
};
function connect() {
  // The timers of the runner run by hand, so the check does not wait for a sample or a heartbeat.
  const timers: Array<{ run: () => void; ms: number }> = [];
  const { setInterval: realSetInterval } = globalThis;
  Reflect.set(globalThis, "setInterval", (run: () => void, ms: number) => {
    timers.push({ run, ms });
    return realSetInterval(run, ms);
  });
  const clients: EventEmitter[] = [];
  try {
    const link = h.addRunner({
      runnerId: "build-server",
      machineName: "Build server",
      sessionId,
      v2: true,
      now: () => Date.now() + clockOffset,
      wrapClient: (client) => {
        assert.ok(client instanceof EventEmitter);
        clients.push(client);
        return client;
      },
      metricsDeps: {
        readMachine: async () => ({
          cpuPercent: 10,
          memoryAvailableBytes: runnerMemory,
          diskFreeBytes: 40 * 1_073_741_824,
        }),
        checkReadiness: HEALTHY_MACHINE.checkReadiness,
      },
    });
    heartbeat(false);
    const tick = (ms: number) => {
      const timer = timers.find((candidate) => candidate.ms === ms);
      assert.ok(timer, `The runner has no ${ms} ms timer.`);
      timer.run();
    };
    /** What the provider of each session says on its own. */
    const say = (method: string) => {
      for (const client of clients) client.emit("notification", { method, params: {} });
    };
    return { link, say, readMemory: () => tick(30_000), beat: () => tick(45_000) };
  } finally {
    Reflect.set(globalThis, "setInterval", realSetInterval);
  }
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
      metricsDeps: HEALTHY_MACHINE,
      onUnauthorized: () => {
        unauthorized = true;
      },
    });
    assert.ok(runner.providers().includes("claude"));
    await waitFor("the headless heartbeat", () =>
      home.host.machines(MEMBER, agent.id).find((m) => m.id === id && m.online),
    );

    const drafts = await runCauseEffect(
      home.service.prepareImportedAttachments(
        [],
        [{ name: "runner-proof.txt", mimeType: "text/plain", bytes: Buffer.from("proof of delivery") }],
      ),
    );
    const task = await runCauseEffect(
      home.service.startTask({
        agentId: agent.id,
        text: "[turn:poll-loss] [wait] Finish after poll loss.",
        runOn: id,
        attachmentDraftIds: drafts.map((draft) => draft.id),
      }),
    );
    const first = await waitFor("the waiting turn", () => turnLog().find((entry) => entry.tag === "poll-loss"));
    const localFile = first.blocks.join("\n").match(/runner-proof\.txt: ([^\n]+runner-proof\.txt)/u)?.[1];
    assert.ok(localFile?.includes("pokebots-attachments-"), "The provider needs the runner copy");
    assert.equal(readFileSync(localFile ?? "", "utf8"), "proof of delivery");
    pass("a managed attachment crosses the paired Team API and the provider reads the runner copy");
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
    // Completing a turn announces the new load. Keep the retry poll open until the host gets the answer.
    await waitFor("the answer while the retry poll is pending", () =>
      home.service.readTask(agent.id, task.id).messages.some((message) => message.text === "Done: poll-loss"),
    );
    losePoll = false;
    reconnect.writeHead(200, { "content-type": "application/json" }).end('{"events":[]}');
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
const turns = (tag: string) => turnLog().filter((turn) => turn.tag === tag);

let error: string | undefined;
try {
  const agent = await createAgent(h, "Placement test");
  const agentId = agent.id;
  const input = (tag: string, extra = "") => ({
    agentId,
    text: `[turn:${tag}]${extra} Work.`,
    clientMessageId: crypto.randomUUID(),
    runOn: AUTO_MACHINE_ID,
  });
  const start = (value: Parameters<typeof h.service.startTask>[0]) =>
    runCauseEffect(h.service.startTask(value, sender));
  const answered = (taskId: string, tag: string) =>
    waitFor(`the answer of ${tag}`, () =>
      h.service.readTask(agentId, taskId).messages.some((message) => message.text === `Done: ${tag}`),
    );
  const waitReason = (taskId: string) =>
    h.service.listQueueWaits().find((wait) => wait.agentId === agentId && wait.taskId === taskId);
  const delivery = (deliveryId: string | undefined) => h.mailbox.getDelivery(deliveryId ?? "")?.delivery;
  const placement = () => h.service.listSessionPlacements(agentId);
  const runsOn = (taskId: string) => placement().threads.find((thread) => thread.taskId === taskId)?.runOn ?? null;
  /** A start that no machine can run now: the chat and its message exist, and nothing ran. */
  const held = async (tag: string, extra = "") => {
    const value = input(tag, extra);
    const task = await start(value);
    await settle();
    assert.equal(delivery(task.firstMessageId)?.status, "queued");
    assert.equal(turns(tag).length, 0);
    return { task, value };
  };

  const active = [];
  for (let index = 1; index <= 6; index += 1) active.push(await start(input(`active${index}`, "[wait]")));
  await waitFor("six held turns", () => turnLog().filter((turn) => turn.tag.startsWith("active")).length === 6);
  const seventh = await start(input("seventh"));
  await answered(seventh.id, "seventh");
  releaseTurn();
  for (const [index, task] of active.entries()) await answered(task.id, `active${index + 1}`);
  rmSync(releaseFile);
  pass("six turns run on a healthy home and a seventh Auto chat starts");

  const store = h.host.runnerPairing()?.store;
  assert.ok(store);
  const code = await store.issuePairingCode({ trust: "owner-server" });
  await store.consumePairingCode({ code, memberId: MEMBER, runnerId, kind: "server", name: "Build server" });
  connect();
  room = 0;
  heartbeat(true);
  const queuedInput = input("queued");
  const [queued, concurrent] = await Promise.all([start(queuedInput), start(queuedInput)]);
  assert.equal(concurrent.id, queued.id);
  await settle();
  assert.equal((await start(queuedInput)).id, queued.id);
  assert.equal(delivery(queued.firstMessageId)?.status, "queued");
  assert.equal(waitReason(queued.id)?.reason, "server-full");
  assert.equal(turns("queued").length, 0);
  assert.deepEqual(placement().autoTaskIds?.includes(queued.id), true);
  pass("with every machine busy the chat and its message are saved once, wait visibly and run nothing");

  const agentIds = h.agentIds;
  await h.close();
  h = await open(agentIds);
  const runner = connect();
  heartbeat(true);
  sample();
  await settle();
  assert.equal(delivery(queued.firstMessageId)?.status, "queued");
  assert.equal((await start(queuedInput)).id, queued.id);
  assert.equal(turns("queued").length, 0);
  heartbeat(false);
  sample();
  await answered(queued.id, "queued");
  assert.equal(turns("queued").length, 1);
  assert.equal(runsOn(queued.id), runnerId);
  pass("a queued chat survives a restart and runs exactly once on the machine that is ready");

  const accountKey = h.host.runnerPairing()?.store.accountDigestKey(runnerId);
  assert.ok(accountKey);
  const identity = "test-account";
  const choice = "claude:chosen";
  h.host.setAccountIdentities(() => new Map([[choice, [identity]]]));
  const request = {
    agentId,
    memberId: MEMBER,
    provider: "claude" as const,
    account: choice,
    homeOnly: false,
    needsGitHub: false,
  };
  const reportAccount = (id: string) => {
    h.host.setState(
      MEMBER,
      sessionId,
      {
        runnerId,
        machineName: "Build server",
        kind: "server",
        available: true,
        accounts: { claude: accountDigest(accountKey, "claude", id) },
        providers: ["claude"],
        readiness: { claude: true, codex: false, github: true },
        load: { cpuPercent: 10, memoryAvailableBytes: 8e9, diskFreeBytes: 8e9, runningThreads: 0, maxThreads: 999 },
      },
      { paired: true },
    );
  };
  reportAccount("another");
  assert.notDeepEqual(h.host.autoPlacement(request), { state: "ready", runOn: runnerId });
  reportAccount(identity);
  assert.deepEqual(h.host.autoPlacement(request), { state: "ready", runOn: runnerId });
  pass("only the runner with the chosen account receives the chat");
  heartbeat(false);
  const implicit = await runCauseEffect(h.service.startTask({ agentId, text: "[turn:implicit] Work." }));
  await answered(implicit.id, "implicit");
  assert.equal(runsOn(implicit.id), runnerId);
  assert.equal(turns("implicit").length, 1);
  pass("a chat without a member or machine starts once on the free runner");

  heartbeat(false, true, true, true);
  sample();
  assert.equal((await h.send(agentId, "[turn:main-auto] Work.")).status, "completed");
  assert.equal(placement().chat, runnerId);
  assert.equal(turns("main-auto").length, 1);
  pass("a main chat starts once on a trusted runner with shared workspaces");
  heartbeat(true);
  const cancelled = await held("cancelled");
  await runCauseEffect(h.service.cancelQueuedMessage(agentId, cancelled.task.firstMessageId ?? ""));
  heartbeat(false);
  sample();
  await settle();
  assert.equal(turns("cancelled").length, 0);
  await runCauseEffect(
    h.service.sendMessage({ agentId, taskId: cancelled.task.id, text: "[turn:after-cancel] Next." }, sender),
  );
  await answered(cancelled.task.id, "after-cancel");
  assert.equal(runsOn(cancelled.task.id), runnerId);
  pass("a cancelled queued message never runs, and the next one is placed and runs");

  heartbeat(true);
  const chosen = await held("chosen");
  await runCauseEffect(h.service.updateSessionPlacement({ agentId, taskId: chosen.task.id, runOn: null }));
  assert.equal(placement().autoTaskIds?.includes(chosen.task.id), false);
  heartbeat(false);
  sample();
  await settle();
  assert.equal(turns("chosen").length, 0, "The chosen home is full, so the free runner does not take the chat.");
  room = Number.POSITIVE_INFINITY;
  sample();
  await answered(chosen.task.id, "chosen");
  assert.equal(runsOn(chosen.task.id), null);
  assert.equal(turns("chosen")[0]?.cwd, agent.workspacePath);
  pass("a choice of a person ends the Auto wait and wins");

  homeSignedIn = false;
  heartbeat(false, false);
  const before = h.service.listTasks(agentId).tasks.length;
  const refused = await failureOf(h.service.startTask(input("signed-out"), sender));
  assert.ok(refused.includes(sourceText("error.agent.autoUnavailable")), refused);
  assert.equal(h.service.listTasks(agentId).tasks.length, before);
  homeSignedIn = true;
  pass("with no sign-in on any machine Auto refuses and makes no chat");

  await runCauseEffect(h.store.updateAgent({ agentId, access: "workspace" }));
  room = 0;
  heartbeat(false);
  const limited = await held("limited");
  room = Number.POSITIVE_INFINITY;
  sample();
  await answered(limited.task.id, "limited");
  assert.equal(turns("limited")[0]?.cwd, agent.workspacePath);
  assert.equal(runsOn(limited.task.id), null);
  await runCauseEffect(h.store.updateAgent({ agentId, access: "full" }));
  pass("a Workspace only agent waits for a busy home and never goes to a runner");

  room = 0;
  heartbeat(true);
  const later = await held("later-need");
  await runCauseEffect(
    h.service.sendMessage({ agentId, taskId: later.task.id, text: "Read github.com/example/project too." }),
  );
  heartbeat(false, true, false);
  sample();
  await settle();
  assert.equal(turns("later-need").length, 0);
  room = Number.POSITIVE_INFINITY;
  sample();
  await answered(later.task.id, "later-need");
  assert.equal(runsOn(later.task.id), null);
  pass("a second message that needs GitHub keeps a waiting chat off a runner without it");

  const pinned = await start({ ...input("pin-first"), runOn: runnerId });
  await answered(pinned.id, "pin-first");
  heartbeat(true);
  const reply = await runCauseEffect(
    h.service.sendMessage({ agentId, taskId: pinned.id, text: "[turn:pin-wait] Continue." }),
  );
  await settle();
  assert.equal(delivery(reply.deliveries[0]?.id)?.status, "queued");
  assert.equal(waitReason(pinned.id)?.reason, "server-full");
  assert.equal(turns("pin-wait").length, 0);
  heartbeat(false);
  sample();
  await answered(pinned.id, "pin-wait");
  assert.equal(turns("pin-wait")[0]?.cwd, turns("pin-first")[0]?.cwd);
  assert.equal(runsOn(pinned.id), runnerId);
  pass("a chat on a busy runner waits and then runs on that same runner");

  // The runner allows one turn, and the home still believes that it has room.
  process.env.POKEBOTS_RUNNER_MAX_THREADS = "1";
  room = Number.POSITIVE_INFINITY;
  const first = await start({ ...input("holds", "[wait]"), runOn: runnerId });
  await waitFor("the held runner turn", () => turns("holds").length === 1);
  heartbeat(false);
  const refusals: string[] = [];
  const refusedAsFull = h.host.turnRefusedAsFull.bind(h.host);
  h.host.turnRefusedAsFull = (runOn) => {
    refusals.push(runOn);
    refusedAsFull(runOn);
  };
  const second = await start({ ...input("full"), runOn: runnerId });
  await waitFor("the refusal of the runner", () => refusals.length > 0);
  await settle();
  assert.deepEqual(refusals, [runnerId]);
  assert.equal(delivery(second.firstMessageId)?.status, "queued");
  assert.equal(turns("full").length, 0);
  releaseTurn();
  await answered(first.id, "holds");
  clockOffset += 31_000;
  heartbeat(false);
  sample();
  await answered(second.id, "full");
  assert.equal(turns("full").length, 1);
  assert.equal(
    h.service.readTask(agentId, second.id).messages.filter((message) => message.text.startsWith("[turn:full]")).length,
    1,
  );
  pass("a runner that refuses a turn as full gets it later, and it runs once");

  delete process.env.POKEBOTS_RUNNER_MAX_THREADS;
  const sessions = () => runner.link.client.sessions().length;
  const runnerBusy = () => runner.link.states.at(-1)?.busy;
  assert.ok(sessions() > 0);
  runnerMemory = 512 * 1_048_576;
  runner.readMemory();
  await waitFor("the runner to report pressure", () => runnerBusy() === true);
  runner.beat();
  assert.ok(sessions() > 0, "A session that just ran a turn is not idle.");
  runner.say("turn/started");
  clockOffset += 301_000;
  runner.beat();
  assert.ok(sessions() > 0, "A turn that the provider started itself is not idle.");
  runner.say("turn/completed");
  runner.beat();
  assert.ok(sessions() > 0, "A session whose turn just ended is not idle.");
  clockOffset += 301_000;
  runner.beat();
  assert.equal(sessions(), 0);
  await settle();
  const exits = runner.link.out.filter((message) => message.kind === "exit");
  assert.ok(exits.length > 0 && exits.every((message) => message.payload === RUNNER_IDLE_CLOSED_MESSAGE));
  runnerMemory = 8 * 1_073_741_824;
  runner.readMemory();
  await waitFor("the runner to recover", () => runnerBusy() === false);
  await runCauseEffect(h.service.sendMessage({ agentId, taskId: pinned.id, text: "[turn:after-idle] Continue." }));
  await answered(pinned.id, "after-idle");
  assert.equal(turns("after-idle").length, 1);
  assert.equal(turns("after-idle")[0]?.cwd, turns("pin-first")[0]?.cwd);
  assert.equal(runsOn(pinned.id), runnerId);
  pass("a runner with low memory closes its idle sessions, and the chat continues there after it");
  rmSync(releaseFile);
  await checkHeadlessPollRecovery(h);
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish("session-runner-auto-start-e2e", { passed: error === undefined, ...(error ? { error } : {}) });
}
