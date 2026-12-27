// Checks that a turn of a server's bot that runs on a member's computer continues after a restart into an
// update, on both sides (`session-runner-pause-v1`). The home, the runner and the link between them are
// those of `session-runner-e2e.ts`: the real agent service, `SessionRunnerHost`, `SessionRunnerClient` and
// Claude client, on a stand-in `claude`. A `[wait]` turn never ends, so only a restart stops it.
//
// It checks: a computer that leaves for its update and comes back gets its turn one time, in the same
// provider session and folder, only after it names the provider; a message sent meanwhile runs after it; a
// computer whose provider ends late, or that leaves while a session opens, loses nothing; a
// computer that does not come back gives the offline error and runs nothing; a home with no capability, a
// home that does not answer and an app with no pause end the turn as before, and the first holds the
// quit; a home that restarts into an update continues the turn on the computer one time.
// `bun run test:session-runner-pause`. Writes .openbot-build/session-runner-pause-e2e/report.json.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  createAgent,
  createHome,
  finish,
  type Home,
  installStandIn,
  isAlive,
  pass,
  type RunnerLink,
  root,
  runCauseEffect,
  settle,
  startLog,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-pause-e2e";
const MACHINE = "Test Desktop";
const NOTE = "Pokebots restarted to install an update";
/** Three minutes in the app. */
const AWAY_MS = 3_000;
const storePath = join(root, "session-runners.json");

await installStandIn();
let h: Home = await createHome({ awayMs: AWAY_MS, storePath });
let sessions = 0;

type RunnerOptions = Partial<Parameters<Home["addRunner"]>[0]>;
/** Each start of the app is a new client on a new session, with the same computer id and work folder. */
const startApp = (runnerId: string, options: RunnerOptions = {}): RunnerLink =>
  h.addRunner({ runnerId, machineName: MACHINE, sessionId: `app-${++sessions}`, pause: true, ...options });

/** The processes that started in a work folder or a workspace. A title is written by one in this folder. */
const workStarts = () => startLog().filter((entry) => entry.cwd !== process.cwd()).length;
const notes = () => turnLog().filter((turn) => turn.blocks.some((block) => block.includes(NOTE)));
const threadTexts = (agentId: string, taskId: string) =>
  h.service.readTask(agentId, taskId).messages.map((message) => message.text);
/** The request of the stopped turn waits to continue when its computer returns. */
const waitsToContinue = (deliveryId: string) =>
  waits(deliveryId) && h.mailbox.getDelivery(deliveryId)?.planContinuation?.restarted === true;
const systemLines = (agentId: string, taskId: string) =>
  h.service.readTask(agentId, taskId).messages.filter((message) => message.author === "system").length;

/** Starts a side thread on the runner whose turn never ends by itself. */
async function startWork(agentId: string, runner: RunnerLink, tag: string) {
  const task = await runCauseEffect(
    h.service.startTask({ agentId, text: `[turn:${tag}] [wait] Long work.`, runOn: runner.runnerId }),
  );
  const turn = await waitFor(`${tag} to run`, () => turnLog().find((entry) => entry.tag === tag));
  const delivery = await waitFor(`the delivery of ${tag}`, () =>
    h.mailbox
      .unresolvedDeliveries()
      .map((context) => context.delivery)
      .find((candidate) => candidate.text.includes(`[turn:${tag}]`) && candidate.status === "running"),
  );
  return { task, turn, deliveryId: delivery.id };
}

const statusOf = (deliveryId: string) => h.mailbox.getDelivery(deliveryId)?.delivery.status;
/** A waiting turn shows as queued or as running, and has no end. */
const waits = (deliveryId: string) =>
  !["completed", "failed", "interrupted"].includes(statusOf(deliveryId) ?? "failed");
const ended = (deliveryId: string) =>
  waitFor(`delivery ${deliveryId} to end`, () => {
    const status = statusOf(deliveryId);
    return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
  });

let error: string | undefined;
try {
  const agent = await createAgent(h, "Runner Bot");

  // ---- the computer leaves for its update and comes back ----
  {
    const app = startApp("runner-return-0001");
    const work = await startWork(agent.id, app, "r1");
    const before = notes().length;
    assert.equal(app.client.runsWorkWithoutPause(), false, "The home keeps this turn.");
    await app.client.dispose({ returnsAfterUpdate: true });
    await waitFor("the process of the computer to stop", () => !isAlive(work.turn.pid));
    assert.ok(!app.out.some((message) => message.kind === "exit"), "The home hears no exit.");
    await waitFor("the turn to wait", () => waitsToContinue(work.deliveryId));
    const later = await runCauseEffect(
      h.service.sendMessage({ agentId: agent.id, text: "[turn:r2] Next message.", taskId: work.task.id }),
    );
    const laterId = later.deliveries[0]?.id;
    assert.ok(laterId);
    const starts = workStarts();
    // The app is back before its providers are: the turn still waits.
    let providers: string[] = [];
    const again = startApp("runner-return-0001", { providers: () => providers });
    await settle();
    assert.equal(workStarts(), starts, "Nothing runs, on the home or on the computer.");
    providers = ["claude"];
    again.client.reconcile();
    assert.equal(await ended(work.deliveryId), "completed");
    assert.equal(await ended(laterId), "completed");
    const continued = notes().slice(before);
    assert.equal(continued.length, 1, "The turn continues one time.");
    assert.equal(continued[0]?.resume, work.turn.sessionId, "In the same provider session.");
    assert.equal(continued[0]?.cwd, work.turn.cwd, "In the same work folder of the computer.");
    assert.equal(turnLog().filter((turn) => turn.tag === "r1").length, 1, "The request does not run again.");
    const order = turnLog();
    assert.ok(
      order.findIndex((turn) => turn.pid === continued[0]?.pid) < order.findIndex((turn) => turn.tag === "r2"),
      "The later message runs after the turn.",
    );
    assert.equal(systemLines(agent.id, work.task.id), 0, "The thread shows no line about the restart.");
    assert.ok(threadTexts(agent.id, work.task.id).includes("Done: r2"));
    pass("a computer that restarts into an update continues its turn one time, in the same session");
    await again.client.dispose();
  }

  // ---- a provider that ends its turn when it stops, on a home that hears each change of the runner ----
  {
    const app = startApp("runner-late-state-0006", {
      v2: true,
      endsTurnLate: true,
    });
    const work = await startWork(agent.id, app, "s1");
    const before = notes().length;
    // The first machine reading sends a state of its own.
    await settle();
    const states = app.states.length;
    await app.client.dispose({ returnsAfterUpdate: true });
    await settle();
    assert.equal(app.states.length, states, "The computer says nothing after its pause.");
    assert.equal(systemLines(agent.id, work.task.id), 0);
    assert.ok(waits(work.deliveryId), "The turn waits.");
    const again = startApp("runner-late-state-0006", { v2: true });
    assert.equal(await ended(work.deliveryId), "completed");
    assert.equal(notes().length, before + 1, "The turn continues one time.");
    pass("a provider that ends its turn while the computer leaves does not bring the computer back early");
    await again.client.dispose();
  }

  // ---- the computer leaves while a session opens on it ----
  {
    const app = startApp("runner-opening-0007", { ignores: (event) => event.operation === "open" });
    await runCauseEffect(h.service.startTask({ agentId: agent.id, text: "[turn:p1] Opens.", runOn: app.runnerId }));
    const delivery = await waitFor("the message to start", () =>
      h.mailbox
        .unresolvedDeliveries()
        .map((context) => context.delivery)
        .find((candidate) => candidate.text.includes("[turn:p1]")),
    );
    await settle();
    await app.client.dispose({ returnsAfterUpdate: true });
    await settle();
    assert.ok(waits(delivery.id), "The message waits for the computer.");
    const again = startApp("runner-opening-0007");
    assert.equal(await ended(delivery.id), "completed");
    assert.equal(turnLog().filter((turn) => turn.tag === "p1").length, 1);
    pass("a message whose session was opening when the computer left runs one time after its return");
    await again.client.dispose();
  }

  // ---- the computer does not come back ----
  {
    const app = startApp("runner-lost-0002");
    const work = await startWork(agent.id, app, "l1");
    const starts = workStarts();
    const leftAt = Date.now();
    await app.client.dispose({ returnsAfterUpdate: true });
    await waitFor("the turn to wait", () => waitsToContinue(work.deliveryId));
    assert.equal(await ended(work.deliveryId), "failed");
    assert.ok(Date.now() - leftAt >= AWAY_MS - 100, "The home waited for the computer.");
    const reason = h.mailbox.getDelivery(work.deliveryId)?.delivery.error ?? "";
    assert.match(reason, /offline/iu);
    assert.ok(reason.includes(MACHINE));
    const late = startApp("runner-lost-0002");
    await settle();
    assert.equal(workStarts(), starts, "A late return runs nothing.");
    pass("a computer that does not come back in time ends the turn with the offline error");
    await late.client.dispose();
  }

  // ---- a home without the capability, or one that does not answer ----
  for (const [name, options] of [
    ["a home without the capability", { pause: false }],
    ["a home that does not answer the pause", { pauseFails: true }],
  ] as const) {
    const id = options === undefined ? "" : `runner-old-home-${"pause" in options ? "a" : "b"}`;
    const app = startApp(id, options);
    const work = await startWork(agent.id, app, "pause" in options ? "o1" : "o2");
    const before = notes().length;
    assert.equal(app.client.runsWorkWithoutPause(), "pause" in options, "Only an old home holds the quit.");
    await app.client.dispose({ returnsAfterUpdate: true });
    assert.notEqual(await ended(work.deliveryId), "completed");
    assert.ok(
      app.out.some((message) => message.kind === "exit"),
      "The home hears the exit.",
    );
    assert.equal(app.states.at(-1)?.available, false);
    const again = startApp(id);
    await settle();
    assert.equal(notes().length, before);
    pass(`${name} ends the turn as before`);
    await again.client.dispose();
  }

  // ---- an app with no pause ----
  {
    const app = startApp("runner-old-app-0004");
    const work = await startWork(agent.id, app, "a1");
    const before = notes().length;
    await app.client.dispose();
    assert.notEqual(await ended(work.deliveryId), "completed");
    const again = startApp("runner-old-app-0004");
    await settle();
    assert.equal(notes().length, before);
    pass("an app that leaves with no pause ends the turn as before");
    await again.client.dispose();
  }

  // ---- the home restarts into an update ----
  {
    const app = startApp("runner-home-restart-0005");
    const work = await startWork(agent.id, app, "h1");
    const before = notes().length;
    const agentIds = h.agentIds;
    await h.close({ restarts: true });
    await waitFor("the process of the computer to stop", () => !isAlive(work.turn.pid));
    const starts = workStarts();
    h = await createHome({ awayMs: AWAY_MS, storePath, continueTurns: true, agentIds });
    await waitFor("the turn to wait", () => waitsToContinue(work.deliveryId));
    await settle();
    assert.equal(workStarts(), starts, "The home waits for the computer.");
    startApp("runner-home-restart-0005");
    assert.equal(await ended(work.deliveryId), "completed");
    const continued = notes().slice(before);
    assert.equal(continued.length, 1, "The turn continues one time.");
    assert.equal(continued[0]?.resume, work.turn.sessionId, "In the same provider session.");
    assert.equal(continued[0]?.cwd, work.turn.cwd, "On the same computer.");
    assert.equal(turnLog().filter((turn) => turn.tag === "h1").length, 1);
    pass("a home that restarts into an update continues the turn on the computer one time");
  }
} catch (failure) {
  error = failure instanceof Error ? (failure.stack ?? failure.message) : String(failure);
} finally {
  await h.close().catch(() => {});
  await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
}
