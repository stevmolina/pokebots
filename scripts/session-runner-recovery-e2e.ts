// Checks runner loss recovery for a move: a session that has run on a runner cannot move away
// while that runner cannot be reached. The move is refused with the runner refusal, the placement
// and the files stay on the runner, and no turn runs on the new machine. When the runner comes
// back, the session runs there once, and the move can then happen.
// Writes .openbot-build/session-runner-recovery-e2e/report.json.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  installStandIn,
  MEMBER,
  pass,
  runCauseEffect,
  SERVER,
  sessionWorkFolder,
  sourceText,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-recovery-e2e";
const MACHINE = "Recovery Desktop";

await installStandIn();
const h = await createHome();
let error: string | undefined;
try {
  const runner = h.addRunner({ runnerId: "runner-recovery-0001", machineName: MACHINE });
  const agent = await createAgent(h, "Recovery Bot");
  await waitFor("the runner to be online", () => h.host.refusal(runner.runnerId, agent.id) === null);
  const session = `chat:${agent.id}`;
  const folder = sessionWorkFolder(runner.workRoot, SERVER, agent.id, session);

  const toRunner = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: runner.runnerId }),
  );
  assert.equal(toRunner.work, "not-git");
  const first = await h.send(agent.id, "[turn:r1][write:notes.txt] Write on the runner.");
  assert.equal(first.status, "completed", first.error ?? "");
  assert.equal(turnLog().find((entry) => entry.tag === "r1")?.cwd, folder);
  assert.ok(existsSync(join(folder, "notes.txt")), "The runner holds the file of the session.");
  pass("the chat runs on the runner and writes a file there");

  assert.equal(
    h.host.setState(MEMBER, runner.sessionId, {
      runnerId: runner.runnerId,
      available: false,
      machineName: MACHINE,
      providers: ["claude"],
    }),
    true,
  );
  await waitFor("the runner to be offline", () => h.host.refusal(runner.runnerId, agent.id) !== null);
  const turnsBefore = turnLog().length;
  const refused = await failureOf(h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: null }));
  assert.ok(
    refused.includes(sourceText("error.agent.runnerOffline", { machine: MACHINE })),
    `Move away from an unreachable runner: ${refused}`,
  );
  assert.equal(h.service.listSessionPlacements(agent.id).chat, runner.runnerId, "The placement stays on the runner.");
  assert.ok(existsSync(join(folder, "notes.txt")), "The file stays on the runner.");
  assert.equal(turnLog().length, turnsBefore, "The refused move ran no turn.");
  pass("a move away from an unreachable runner is refused, and the placement and the file stay there");

  assert.equal(
    h.host.setState(MEMBER, runner.sessionId, {
      runnerId: runner.runnerId,
      available: true,
      machineName: MACHINE,
      providers: ["claude"],
    }),
    true,
  );
  await waitFor("the runner to be online again", () => h.host.refusal(runner.runnerId, agent.id) === null);
  const back = await h.send(agent.id, "[turn:r2] Run after the runner returns.");
  assert.equal(back.status, "completed", back.error ?? "");
  assert.equal(turnLog().filter((entry) => entry.tag === "r2").length, 1, "The session ran once after recovery.");
  assert.equal(turnLog().find((entry) => entry.tag === "r2")?.cwd, folder, "The session still runs on the runner.");
  pass("when the runner returns, the session runs there once and is not duplicated on the home");

  const toHome = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: null }),
  );
  assert.equal(toHome.work, "not-git");
  assert.equal(h.service.listSessionPlacements(agent.id).chat, null);
  pass("when the runner can be reached, the move away from it succeeds");
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
}
