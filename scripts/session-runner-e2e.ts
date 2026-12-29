// Checks "Run on" step 1: a session of a bot runs on a member's own computer, and the home keeps the
// history. The home is the real agent service on a temporary profile. The runner is the real
// `SessionRunnerClient` with the real Claude client on a stand-in `claude` executable. The Team API in
// between is a direct link (an event goes to `handleCall`, an answer to `setState` and `receive` of
// `SessionRunnerHost`), as `remote-computer-use-e2e.ts` does.
//
// It checks: a side thread started with `runOn` runs the provider in the work folder of the runner, not
// in the agent workspace; the answer is stored on the home; `listSessionPlacements` names the runner;
// the own chat moves to the runner and runs there; an offline runner fails the next turn with the
// "offline" sentence, shows it on the thread and runs nothing on the home; a runner without the provider of
// the chat refuses the start and the move; Stop ends a running turn and refuses later calls; a
// runner of another member, an unknown runner and a state from another member are refused.
// `bun run test:session-runner`. Writes .openbot-build/session-runner-e2e/report.json.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  SESSION_RUNNER_CALL_EVENT,
  type SessionRunnerCallEvent,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { registerSecretValue } from "@pokebots/logging";
import { Effect } from "effect";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  installStandIn,
  isAlive,
  MEMBER,
  OTHER_MEMBER,
  pass,
  releaseTurn,
  runCauseEffect,
  SERVER,
  sessionWorkFolder,
  settle,
  sourceText,
  startLog,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-e2e";
const RUNNER = "runner-main-0001";
const MACHINE = "Test Desktop";

await installStandIn();
const h = await createHome();
let error: string | undefined;
try {
  let exitFailure: Promise<void> | null = null;
  const lostExits = new Set<string>();
  const runner = h.addRunner({
    runnerId: RUNNER,
    machineName: MACHINE,
    rejectOut: (batch) => {
      if (!exitFailure) return null;
      for (const message of batch) {
        if (message.kind === "exit" && message.sessionKey) lostExits.add(message.sessionKey);
      }
      return exitFailure;
    },
  });
  // The id that this server knows the runner by.
  const RUNNER_ID = runner.runnerId;
  await waitFor(
    "the runner to announce itself",
    () => h.host.machines(MEMBER, "x").length === 1 || runner.states.length > 0,
  );
  const agent = await createAgent(h, "Runner Bot");
  await waitFor("the runner to be online", () =>
    h.host.machines(MEMBER, agent.id).some((m) => m.id === RUNNER_ID && m.online),
  );
  const machines = h.host.machines(MEMBER, agent.id);
  assert.deepEqual(
    machines.map((machine) => [machine.kind, machine.online]),
    [
      ["home", true],
      ["computer", true],
    ],
  );
  assert.equal(h.host.machines(OTHER_MEMBER, agent.id).length, 1, "Another member sees only the home.");
  pass("the runner announces itself, and only its member sees it for the agent");

  // ---- a side thread that starts on the runner ----
  const homeTurns = turnLog().length;
  const homeSecret = "synthetic-runner-redaction-fixture";
  registerSecretValue(homeSecret);
  const task = await runCauseEffect(
    h.service.startTask({
      agentId: agent.id,
      text: `[turn:t1] Work on the runner. ${homeSecret}`,
      runOn: RUNNER_ID,
    }),
  );
  const answered = await waitFor("the thread answer", () =>
    h.service.readTask(agent.id, task.id).messages.find((message) => message.text === "Done: t1"),
  );
  assert.ok(answered);
  const threadFolder = sessionWorkFolder(runner.workRoot, SERVER, agent.id, task.threadId ?? "");
  const t1 = turnLog().find((entry) => entry.tag === "t1");
  assert.ok(t1, "The stand-in saw no turn t1.");
  assert.equal(t1.cwd, threadFolder, "The provider ran in the work folder of the runner.");
  assert.ok(t1.blocks.some((block) => block.includes("[redacted]")));
  assert.ok(t1.blocks.every((block) => !block.includes(homeSecret)));
  assert.notEqual(t1.cwd, agent.workspacePath);
  assert.equal(turnLog().length, homeTurns + 1, "Exactly one turn ran.");
  assert.ok(
    runner.client.sessions().some((session) => session.workFolder === threadFolder && session.serverId === SERVER),
    "The runner lists the session with its work folder.",
  );
  pass("a thread started with runOn runs in the work folder of the runner, not in the agent workspace");

  const placements = h.service.listSessionPlacements(agent.id);
  assert.equal(placements.chat, null);
  assert.deepEqual(placements.threads, [{ taskId: task.id, runOn: RUNNER_ID }]);
  const stored = h.service.readTask(agent.id, task.id).messages.map((message) => message.text);
  assert.ok(
    stored.some((text) => text.includes("[turn:t1]")),
    "The question is stored on the home.",
  );
  assert.ok(stored.includes("Done: t1"), "The answer is stored on the home.");
  pass("the home stores the question and the answer, and listSessionPlacements names the runner");

  const second = await h.send(agent.id, "[turn:t2] Again.", task.id);
  assert.equal(second.status, "completed", second.error ?? "");
  const t2 = turnLog().find((entry) => entry.tag === "t2");
  assert.ok(t2);
  assert.equal(t2.cwd, threadFolder, "The second turn runs in the same work folder.");
  assert.equal(t2.pid, t1.pid, "The second turn uses the same process.");
  pass("a second turn of the thread uses the same process on the runner");

  // ---- the own chat moves to the runner ----
  const moved = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: RUNNER_ID }),
  );
  assert.equal(moved.work, "not-git", "The home workspace is not a git repository.");
  assert.deepEqual(h.service.listSessionPlacements(agent.id).chat, RUNNER_ID);
  const chatTurn = await h.send(agent.id, "[turn:c1] Chat on the runner.");
  assert.equal(chatTurn.status, "completed", chatTurn.error ?? "");
  const c1 = turnLog().find((entry) => entry.tag === "c1");
  assert.ok(c1, `No c1: ${JSON.stringify(turnLog().map((e) => [e.tag, e.cwd]))} ${JSON.stringify(chatTurn)}`);
  const chatFolder = sessionWorkFolder(runner.workRoot, SERVER, agent.id, `chat:${agent.id}`);
  assert.equal(c1.cwd, chatFolder, "The chat runs in its own work folder on the runner.");
  const chat = await runCauseEffect(h.service.readConversation(agent.id));
  const chatTexts = chat.messages.map((message) => message.text);
  assert.ok(chatTexts.includes("Done: hello"), "The history before the move is kept.");
  assert.ok(chatTexts.includes("Done: c1"), "The answer on the runner is stored on the home.");
  assert.ok(chatTexts.indexOf("Done: hello") < chatTexts.indexOf("Done: c1"));
  assert.ok(
    c1.blocks.join("\n").includes("Hello."),
    `The first turn on the runner carries the history handoff of the home: ${JSON.stringify(c1.blocks)}`,
  );
  pass("the own chat moves to the runner, runs there, and keeps its history on the home");

  // ---- refusals ----
  assert.equal(
    h.host.setState(OTHER_MEMBER, "session-intruder", {
      runnerId: RUNNER_ID,
      available: true,
      machineName: "Evil",
      providers: ["claude"],
    }),
    false,
    "Another member cannot take the id of a runner.",
  );
  assert.equal(h.host.machines(MEMBER, agent.id).find((machine) => machine.id === RUNNER_ID)?.name, MACHINE);
  assert.equal(
    h.host.setState(OTHER_MEMBER, "session-intruder", {
      runnerId: RUNNER_ID,
      available: false,
      machineName: "Evil",
      providers: [],
    }),
    false,
    "Another member cannot set it unavailable.",
  );
  assert.equal(h.host.refusal(RUNNER_ID, agent.id), null, "The runner stays available.");
  pass("setState from another member for the same runnerId returns false and changes nothing");

  const OTHER_RUNNER = "runner-other-0001";
  assert.equal(
    h.host.setState(OTHER_MEMBER, "session-other", {
      runnerId: OTHER_RUNNER,
      available: true,
      machineName: "Other PC",
      providers: ["claude"],
    }),
    true,
  );
  const sideThread = await runCauseEffect(h.service.startTask({ agentId: agent.id, text: "[turn:s1] Plain thread." }));
  await waitFor("the plain thread answer", () =>
    h.service.readTask(agent.id, sideThread.id).messages.some((message) => message.text === "Done: s1"),
  );
  const homeThreadTurn = turnLog().find((entry) => entry.tag === "s1");
  assert.equal(homeThreadTurn?.cwd, agent.workspacePath, "A thread with no runOn runs in the agent workspace.");
  const others = await failureOf(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: sideThread.id, runOn: OTHER_RUNNER }),
  );
  assert.ok(others.includes(sourceText("error.agent.runnerNotAllowed")), `Other member runner: ${others}`);
  const unknown = await failureOf(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: sideThread.id, runOn: "no-such-runner" }),
  );
  assert.ok(unknown.includes(sourceText("error.agent.runnerUnknown")), `Unknown runner: ${unknown}`);
  const refusedStart = await failureOf(
    h.service.startTask({ agentId: agent.id, text: "[turn:r1] Refused.", runOn: OTHER_RUNNER }),
  );
  assert.ok(
    refusedStart.includes(sourceText("error.agent.runnerNotAllowed")),
    `Start on another runner: ${refusedStart}`,
  );
  assert.equal(h.service.listSessionPlacements(agent.id).threads.length, 1, "No placement was stored by a refusal.");
  assert.equal(
    turnLog().some((entry) => entry.tag === "r1"),
    false,
    "A refused start ran nothing.",
  );
  pass("a runOn for another member's runner or an unknown id is refused and stores nothing");

  // ---- the runner cannot run the provider of the session ----
  // A headless runner offers Claude and Codex only, so a chat on another provider can never start there.
  const report = (providers: string[]) =>
    h.host.setState(MEMBER, runner.sessionId, {
      runnerId: RUNNER_ID,
      available: true,
      machineName: MACHINE,
      providers,
    });
  const noProvider = sourceText("error.agent.runnerNoProvider", { machine: MACHINE, provider: "Claude" });
  const threadsBefore = h.service.listTasks(agent.id).tasks.length;
  assert.equal(report(["codex"]), true);
  const wrongModel = await failureOf(
    h.service.startTask({ agentId: agent.id, text: "[turn:p1] Wrong machine.", runOn: RUNNER_ID }),
  );
  assert.ok(wrongModel.includes(noProvider), `Start on a runner without the provider: ${wrongModel}`);
  const wrongMove = await failureOf(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: sideThread.id, runOn: RUNNER_ID }),
  );
  assert.ok(wrongMove.includes(noProvider), `Move to a runner without the provider: ${wrongMove}`);
  assert.equal(h.service.listTasks(agent.id).tasks.length, threadsBefore, "A refused start leaves no empty thread.");
  assert.equal(
    turnLog().some((entry) => entry.tag === "p1"),
    false,
  );
  assert.equal(report(["claude"]), true);
  pass("a chat whose provider the runner does not have is refused at once, with the machine and the provider named");

  // ---- the runner goes offline ----
  const before = { turns: turnLog().length, starts: startLog().length };
  assert.equal(
    h.host.setState(MEMBER, runner.sessionId, {
      runnerId: RUNNER_ID,
      available: false,
      machineName: MACHINE,
      providers: ["claude"],
    }),
    true,
  );
  assert.equal(h.host.machines(MEMBER, agent.id).find((machine) => machine.id === RUNNER_ID)?.online, false);
  const offlineText = sourceText("error.agent.runnerOffline", { machine: MACHINE });
  const offlineTurn = await h.send(agent.id, "[turn:o1] While offline.", task.id);
  assert.equal(offlineTurn.status, "failed", "A turn for an offline runner must fail.");
  assert.ok(offlineTurn.error?.includes(offlineText), `Offline error: ${offlineTurn.error}`);
  const silent = h.service.listTasks(agent.id).tasks.find((candidate) => candidate.id === task.id);
  assert.equal(silent?.outcome, "failed", "A message that did not start marks its thread as failed.");
  assert.ok(silent?.error?.includes(offlineText), `The thread shows why its message did not start: ${silent?.error}`);
  const offlineChat = await h.send(agent.id, "[turn:o2] Chat while offline.");
  assert.equal(offlineChat.status, "failed");
  assert.ok(offlineChat.error?.includes(offlineText), `Offline chat error: ${offlineChat.error}`);
  await settle();
  assert.equal(turnLog().length, before.turns, "Nothing ran while the runner was offline.");
  assert.equal(startLog().length, before.starts, "No provider process started on the home.");
  assert.equal(h.service.listSessionPlacements(agent.id).chat, RUNNER_ID, "The placement stays on the runner.");
  pass("an offline runner fails the next turn with the offline sentence and runs nothing on the home");

  // ---- the runner comes back, then Stop ----
  runner.client.reconcile();
  assert.equal(
    h.host.setState(MEMBER, runner.sessionId, {
      runnerId: RUNNER_ID,
      available: true,
      machineName: MACHINE,
      providers: ["claude"],
    }),
    true,
  );
  await waitFor("the runner to be online again", () => h.host.refusal(RUNNER_ID, agent.id) === null);
  const back = await h.send(agent.id, "[turn:b1] Back online.", task.id);
  assert.equal(back.status, "completed", back.error ?? "");
  assert.equal(turnLog().find((entry) => entry.tag === "b1")?.cwd, threadFolder);
  const recovered = h.service.listTasks(agent.id).tasks.find((candidate) => candidate.id === task.id);
  assert.equal(recovered?.outcome, "completed", "A turn that works clears the failure of the thread.");
  assert.equal(recovered?.error, null);
  pass("the runner can run the session again after it comes back");
  await waitFor("an open idle session to allow a restart", () => !runner.client.hasActiveWork());

  const openInput = {
    session: "concurrent-open",
    threadId: "concurrent-open",
    agentId: agent.id,
    agentName: "Runner Bot",
    title: "Concurrent opens",
    provider: "claude" as const,
  };
  const beforeConcurrent = runner.created.count;
  const [first, secondOpen] = await Promise.all([
    Effect.runPromise(h.host.open(RUNNER_ID, openInput)),
    Effect.runPromise(h.host.open(RUNNER_ID, openInput)),
  ]);
  assert.equal(first, secondOpen);
  assert.equal(runner.created.count, beforeConcurrent + 1);
  await runCauseEffect(h.host.close(RUNNER_ID, openInput.session));
  await waitFor("the temporary session to close", () =>
    runner.client.sessions().every((session) => session.title !== openInput.title),
  );
  pass("two concurrent opens for the same session start one provider");

  const active = await runCauseEffect(
    h.service.sendMessage({ agentId: agent.id, taskId: task.id, text: "[turn:drop][wait] Hold until disconnect." }),
  );
  const droppedId = active.deliveries[0]?.id;
  assert.ok(droppedId);
  const disconnected = await waitFor("the turn to reach the runner", () =>
    turnLog().find((entry) => entry.tag === "drop"),
  );
  const beforeDisconnect = runner.out.length;
  runner.flags.connected = false;
  h.host.sessionDisconnected(runner.sessionId);
  runner.client.reconcile();
  await waitFor("the disconnected process to exit", () => !isAlive(disconnected.pid));
  assert.equal(
    runner.out.slice(beforeDisconnect).find((message) => message.kind === "exit")?.payload,
    "This computer is no longer available to run sessions for this server.",
  );
  assert.equal(runner.flags.enabled, true);
  assert.deepEqual(runner.client.sessions(), []);
  await waitFor("the disconnected turn to end", () => {
    const status = h.mailbox.getDelivery(droppedId)?.delivery.status;
    return status === "failed" || status === "interrupted";
  });
  runner.flags.connected = true;
  runner.client.reconcile();
  await waitFor("the runner to announce the reconnection", () => h.host.refusal(RUNNER_ID, agent.id) === null);
  pass("a connection loss stops the local provider and ends the turn without turning the switch off");

  // The runner can lose the return path while the host keeps the same logical session.
  for (const tag of ["early", "late"]) {
    const pending = await runCauseEffect(
      h.service.sendMessage({ agentId: agent.id, taskId: task.id, text: `[turn:${tag}][wait] Hold for reconnect.` }),
    );
    const pendingId = pending.deliveries[0]?.id;
    assert.ok(pendingId);
    const processBeforeLoss = await waitFor("the active return path turn", () =>
      turnLog().find((entry) => entry.tag === tag),
    );
    await waitFor("the host to record the turn", () => h.mailbox.getDelivery(pendingId)?.delivery.turnId);
    const beforeLoss = runner.out.length;
    const failure = Promise.withResolvers<void>();
    lostExits.clear();
    exitFailure = failure.promise;
    if (tag === "early") failure.resolve();
    runner.flags.connected = false;
    runner.client.reconcile();
    await waitFor("the stopped process and lost exit", () => !isAlive(processBeforeLoss.pid) && lostExits.size > 0);
    const announcements = runner.states.length;
    exitFailure = null;
    runner.flags.connected = true;
    runner.client.reconcile();
    await waitFor("a new heartbeat on the same session", () => runner.states.length > announcements);
    if (tag === "late") failure.resolve();
    await waitFor("the host to clear the interrupted turn after the return path recovers", () => {
      const status = h.mailbox.getDelivery(pendingId)?.delivery.status;
      return status === "interrupted" || status === "failed";
    });
    assert.deepEqual(
      runner.out.slice(beforeLoss).map((message) => [message.kind, message.sessionKey]),
      [...lostExits].map((key) => ["exit", key]),
    );
    const next = `after${tag}`;
    assert.equal((await h.send(agent.id, `[turn:${next}] Answer after reconnect.`, task.id)).status, "completed");
    assert.equal(turnLog().filter((entry) => entry.tag === next).length, 1);
    pass(`a lost exit (${tag} failure) ends the old turn on reconnect and the next message runs once`);
  }

  const processesBefore = new Set(startLog().map((entry) => entry.pid));
  const waiting = await runCauseEffect(
    h.service.sendMessage({ agentId: agent.id, taskId: task.id, text: "[turn:w1][wait] Hold." }),
  );
  const waitingId = waiting.deliveries[0]?.id;
  assert.ok(waitingId);
  const held = await waitFor("the held turn to reach the stand-in", () =>
    turnLog().find((entry) => entry.tag === "w1"),
  );
  assert.equal(held.cwd, threadFolder);
  assert.ok(isAlive(held.pid), "The stand-in process runs.");
  await waitFor("the provider to acknowledge turn/start", () =>
    runner.client.sessions().every((session) => !session.busy),
  );
  assert.ok(h.service.hasActiveWork().includes("agent-turn"));
  assert.ok(runner.client.hasActiveWork());
  pass("a quiet side turn blocks updates on both the home and the runner after turn/start returns");
  const beforeStop = runner.out.length;
  await runCauseEffect(runner.client.stop(SERVER));
  assert.equal(runner.flags.enabled, false, "Stop turns the switch off.");
  const ended = await waitFor("the held turn to end", () => {
    const status = h.mailbox.getDelivery(waitingId)?.delivery.status;
    return status === "failed" || status === "interrupted" || status === "completed" ? status : null;
  });
  assert.notEqual(ended, "completed", "A stopped turn must not complete.");
  assert.equal(
    runner.out.slice(beforeStop).find((message) => message.kind === "exit")?.payload,
    "The user stopped sessions on this computer.",
  );
  await waitFor("Stop to release the restart guard", () => !runner.client.hasActiveWork());
  assert.deepEqual(runner.client.sessions(), [], "The runner lists no session after Stop.");
  await waitFor("the stand-in process to exit", () => !isAlive(held.pid));
  assert.ok(processesBefore.size > 0);
  assert.equal(
    turnLog().filter((entry) => entry.tag === "w1").length,
    1,
    "The stopped turn ran once and was not started again.",
  );
  await waitFor("the host to know the runner is gone", () => h.host.refusal(RUNNER_ID, agent.id) !== null);
  pass("Stop ends the running turn, the process and the session list, and the host sees the runner gone");

  // Later calls: the host cannot reach a stopped runner, and the runner refuses a call on its own.
  const afterStop = await h.send(agent.id, "[turn:a1] After Stop.", task.id);
  assert.equal(afterStop.status, "failed");
  assert.ok(afterStop.error?.includes(offlineText), `After Stop: ${afterStop.error}`);
  const homeOnly = turnLog().length;
  const callId = "call-after-stop";
  const event: SessionRunnerCallEvent = {
    type: SESSION_RUNNER_CALL_EVENT,
    callId,
    sessionKey: "key-after-stop",
    operation: "open",
    payload: JSON.stringify({ provider: "claude", agentId: agent.id, threadId: "t", agentName: "x", title: "x" }),
  };
  runner.client.handleCall(SERVER, event);
  const reply = await waitFor("the refusal of the runner", () =>
    runner.out.find((message) => message.callId === callId),
  );
  assert.equal(reply.kind, "reply");
  assert.equal(reply.ok, false);
  assert.equal(JSON.parse(reply.payload).kind, "refused");
  assert.equal(runner.created.count > 0, true);
  const createdBefore = runner.created.count;
  runner.client.handleCall(SERVER, { ...event, callId: "call-after-stop-2" });
  await settle();
  assert.equal(runner.created.count, createdBefore, "A refused open makes no provider client.");
  assert.deepEqual(runner.client.sessions(), []);
  assert.equal(turnLog().length, homeOnly, "Nothing ran after Stop.");
  assert.equal(
    turnLog().some((entry) => entry.tag === "a1"),
    false,
  );
  pass("calls after Stop are refused by the runner and make no provider process");

  // A stopped runner can be turned on again by the user.
  runner.flags.enabled = true;
  runner.client.resume(SERVER);
  await waitFor("the runner to announce again", () => h.host.refusal(RUNNER_ID, agent.id) === null);
  const resumed = await h.send(agent.id, "[turn:r2] After resume.", task.id);
  assert.equal(resumed.status, "completed", resumed.error ?? "");
  assert.equal(turnLog().find((entry) => entry.tag === "r2")?.cwd, threadFolder);
  releaseTurn();
  pass("turning the switch on again lets the runner take sessions again");

  // Access that changes while a session is open ends it at the next call, not only at the next turn.
  const openClient = h.host.client(RUNNER_ID, task.threadId ?? "");
  assert.ok(openClient?.running, "The thread session is open on the runner.");
  // Methods outside a session, such as the provider's sign-in or configuration, never reach the runner.
  const outBefore = runner.out.length;
  const refusedMethod = await Effect.runPromise(
    openClient.request("config/read", { includeLayers: true }, (value) => value).pipe(Effect.flip),
  );
  assert.ok(String(refusedMethod.cause).includes("does not run on a member's computer"), String(refusedMethod.cause));
  assert.equal(runner.out.length, outBefore, "The runner got no call.");
  pass("a method outside a session is refused on the home");
  h.agentIds.delete(agent.id);
  const refusedCall = await Effect.runPromise(
    openClient.request("thread/read", { threadId: "x" }, (value) => value).pipe(Effect.flip),
  );
  assert.ok(String(refusedCall.cause).includes(sourceText("error.agent.runnerNotAllowed")), String(refusedCall.cause));
  await waitFor("the runner to close the session", () => runner.client.sessions().length === 0);
  assert.equal(openClient.running, false, "The home sees the session end.");
  h.agentIds.add(agent.id);
  pass("an access change ends an open session at its next call");

  // The work folder stays under the server id and the session.
  assert.ok(threadFolder.startsWith(join(runner.workRoot, SERVER)));
  pass("work folders are under the server id");

  await Effect.runPromise(h.host.open(RUNNER_ID, openInput));
  const beforeShutdown = runner.out.length;
  await runner.client.dispose();
  assert.equal(
    runner.out.slice(beforeShutdown).find((message) => message.kind === "exit")?.payload,
    "The session runner is shutting down.",
  );
  assert.equal(runner.flags.enabled, true);
  pass("shutdown reports its own reason and leaves the switch enabled");
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
}
