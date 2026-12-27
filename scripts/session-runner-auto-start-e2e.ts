// Real home, database and runner client with a stand-in provider and controlled heartbeat.
import assert from "node:assert/strict";
import { join } from "node:path";
import { AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import { runnerSessionId } from "@pokebots/contracts/team-protocol/session-runner-v2";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  installStandIn,
  MEMBER,
  pass,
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
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish("session-runner-auto-start-e2e", { passed: error === undefined, ...(error ? { error } : {}) });
}
