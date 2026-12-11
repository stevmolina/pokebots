// Checks "Run on" step 2: a session switches machines in the middle of its life, keeps its history,
// and takes its git work with it. The home is the real agent service. Two runners (A and B) of one
// member are real `SessionRunnerClient`s on a stand-in `claude` executable, linked straight to
// `SessionRunnerHost`. The git remote is a real HTTPS server on 127.0.0.1: a self-signed certificate
// made with `openssl`, and `git http-backend` behind `Bun.serve`. Git trusts that certificate through
// `GIT_SSL_NO_VERIFY`, which git reads from this process.
//
// It checks: a chat turn writes a file in the work folder (a clone of the remote) on A; a switch to B
// answers `work: "moved"` with the branch `pokebots/session-...`, B has the file on that branch, and the
// remote has the branch; the next turn runs on B with the history handoff, and the home keeps both
// turns in order; the old process on A ends; a switch during a turn, a switch to an offline runner and
// a switch of a session that has no git work or no remote are answered as the rules say.
// `bun run test:session-runner-switch`. Writes .openbot-build/session-runner-switch-e2e/report.json.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  installStandIn,
  isAlive,
  MEMBER,
  pass,
  home as profileHome,
  releaseFile,
  releaseTurn,
  root,
  runCauseEffect,
  SERVER,
  sessionWorkFolder,
  settle,
  sourceText,
  startLog,
  turnLog,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-switch-e2e";
// git reads this from the process environment, so the clone and the push trust the test certificate.
process.env.GIT_SSL_NO_VERIFY = "1";

const gitIdentity = ["-c", "user.name=Tester", "-c", "user.email=tester@localhost"];
/** Runs git without blocking this process: the HTTPS remote below is served by this same process. */
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(
      "git",
      [...gitIdentity, ...args],
      { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (failure, stdout, stderr) =>
        failure ? reject(new Error(`git ${args.join(" ")}: ${stderr}`)) : resolve(stdout.trim()),
    ),
  );

// ---- the HTTPS git remote ----

const gitRoot = join(root, "remote");
const bareRepo = join(gitRoot, "work.git");
const certDirectory = join(root, "tls");
await mkdir(certDirectory, { recursive: true });
const keyPath = join(certDirectory, "key.pem");
const certPath = join(certDirectory, "cert.pem");
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certPath,
    "-days",
    "1",
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1",
  ],
  { stdio: "ignore" },
);
await mkdir(gitRoot, { recursive: true });
execFileSync("git", ["init", "--bare", "-b", "main", bareRepo], { stdio: "ignore" });
execFileSync("git", ["config", "http.receivepack", "true"], { cwd: bareRepo });
const seed = join(root, "seed");
execFileSync("git", ["clone", bareRepo, seed], { stdio: "ignore" });
await Bun.write(join(seed, "README.md"), "seed\n");
await git(seed, "checkout", "-b", "main");
await git(seed, "add", "-A");
await git(seed, "commit", "-m", "seed");
await git(seed, "push", "origin", "main");

/** One request of git, answered by `git http-backend` as a CGI program. */
async function backend(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const body = request.method === "POST" ? Buffer.from(await request.arrayBuffer()) : null;
  const child = Bun.spawn(["git", "http-backend"], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: profileHome,
      GIT_PROJECT_ROOT: gitRoot,
      GIT_HTTP_EXPORT_ALL: "1",
      REQUEST_METHOD: request.method,
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: request.headers.get("content-type") ?? "",
      CONTENT_LENGTH: String(body?.length ?? 0),
      HTTP_CONTENT_ENCODING: request.headers.get("content-encoding") ?? "",
      REMOTE_ADDR: "127.0.0.1",
      REMOTE_USER: "tester",
    },
    stdin: body ?? "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const output = Buffer.from(await new Response(child.stdout).arrayBuffer());
  await child.exited;
  const split = output.indexOf("\r\n\r\n");
  const headEnd = split >= 0 ? split : output.indexOf("\n\n");
  const gap = split >= 0 ? 4 : 2;
  if (headEnd < 0) return new Response("Bad CGI answer.", { status: 500 });
  const headers = new Headers();
  let status = 200;
  for (const line of output.subarray(0, headEnd).toString("utf8").split(/\r?\n/u)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (key.toLowerCase() === "status") status = Number.parseInt(value, 10) || 200;
    else headers.set(key, value);
  }
  return new Response(output.subarray(headEnd + gap), { status, headers });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  tls: { key: Bun.file(keyPath), cert: Bun.file(certPath) },
  fetch: backend,
});
const REMOTE = `https://127.0.0.1:${server.port}/work.git`;

const branchOf = (session: string) => `pokebots/session-${session.replace(/[^A-Za-z0-9_-]/gu, "_")}`;
const remoteHas = (branch: string) =>
  git(bareRepo, "rev-parse", "--verify", `refs/heads/${branch}`).then(
    () => true,
    () => false,
  );

await installStandIn();
const h = await createHome();
let error: string | undefined;
try {
  let capturedTurnId: string | undefined;
  const A = h.addRunner({
    runnerId: "runner-a-00001",
    machineName: "Desktop A",
    readHistory: (_request, consume) =>
      capturedTurnId
        ? consume({
            turnId: capturedTurnId,
            complete: true,
            items: [{ id: "work-step", type: "commandExecution", command: "echo saved notes", exitCode: 0 }],
          }).pipe(Effect.asVoid)
        : Effect.void,
  });
  const B = h.addRunner({ runnerId: "runner-b-00001", machineName: "Desktop B" });
  const C = h.addRunner({ runnerId: "runner-c-00001", machineName: "Desktop C" });
  const agent = await createAgent(h, "Switch Bot");
  await waitFor("the runners to be online", () =>
    [A, B, C].every((runner) => h.host.refusal(runner.runnerId, agent.id) === null),
  );
  const session = `chat:${agent.id}`;
  const folderA = sessionWorkFolder(A.workRoot, SERVER, agent.id, session);
  const folderB = sessionWorkFolder(B.workRoot, SERVER, agent.id, session);
  const branch = branchOf(session);

  // The work folder of the chat on A is a clone of the HTTPS remote, made before the first turn there.
  await git(root, "clone", REMOTE, folderA);
  assert.equal(await git(folderA, "remote", "get-url", "origin"), REMOTE);
  pass("the HTTPS git remote works: clone through git http-backend");

  const toA = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: A.runnerId }),
  );
  assert.equal(toA.work, "not-git", "The home workspace has no git work to move.");
  const t1 = await h.send(agent.id, "[turn:s1][write:notes.txt] Write the notes.");
  assert.equal(t1.status, "completed", t1.error ?? "");
  const s1 = turnLog().find((entry) => entry.tag === "s1");
  assert.ok(s1);
  assert.equal(s1.cwd, folderA, "Turn 1 runs in the clone on A.");
  assert.ok(existsSync(join(folderA, "notes.txt")), "The stand-in wrote the file on A.");
  const previous = await runCauseEffect(h.service.readConversation(agent.id));
  capturedTurnId = previous.messages.find((message) => message.text === "Done: s1")?.turnId;
  assert.ok(capturedTurnId, "The home has the completed turn ID for the work-step fixture.");
  const clientA = h.host.client(A.runnerId, session);
  assert.ok(clientA);
  const captureRefusal = await failureOf(clientA.captureWorkSteps("another-provider-thread"));
  assert.match(captureRefusal, /The provider thread is not open in this session/u);
  pass("turn 1 of the chat runs on A, in the clone, and writes a file");

  // ---- refusals of a switch ----
  // A runner that is offline cannot take the session.
  assert.equal(
    h.host.setState(MEMBER, C.sessionId, {
      runnerId: C.runnerId,
      available: false,
      machineName: "Desktop C",
      providers: ["claude"],
    }),
    true,
  );
  const offline = await failureOf(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: C.runnerId }),
  );
  assert.ok(
    offline.includes(sourceText("error.agent.runnerOffline", { machine: "Desktop C" })),
    `Offline target: ${offline}`,
  );
  assert.equal(h.service.listSessionPlacements(agent.id).chat, A.runnerId, "A refused switch keeps the placement.");
  assert.equal((await branchesOnRemote()).includes(branch), false, "A refused switch pushed nothing.");
  pass("a switch to an offline runner is refused and changes nothing");

  // A turn that runs blocks the switch.
  const holding = await runCauseEffect(h.service.sendMessage({ agentId: agent.id, text: "[turn:s2][wait] Hold." }));
  const holdingId = holding.deliveries[0]?.id;
  assert.ok(holdingId);
  const held = await waitFor("the held turn", () => turnLog().find((entry) => entry.tag === "s2"));
  assert.equal(held.cwd, folderA);
  const busy = await failureOf(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: B.runnerId }),
  );
  assert.ok(busy.includes(sourceText("error.backend.threadStillRunning")), `Busy switch: ${busy}`);
  assert.equal(h.service.listSessionPlacements(agent.id).chat, A.runnerId);
  releaseTurn();
  await waitFor("the held turn to end", () => h.mailbox.getDelivery(holdingId)?.delivery.status === "completed");
  await waitFor("the chat to be idle", () =>
    h.service
      .listQueue(agent.id)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );
  pass("a switch while a turn runs is refused with the 'still runs' sentence");

  // ---- the switch from A to B ----
  const pidOnA = s1.pid;
  const moved = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: B.runnerId }),
  );
  assert.equal(moved.work, "moved", `The work did not move: ${JSON.stringify(moved)}`);
  assert.equal(moved.branch, branch);
  assert.ok(await remoteHas(branch), "The remote has the session branch.");
  assert.equal(await git(folderB, "rev-parse", "--abbrev-ref", "HEAD"), branch, "B checked out the session branch.");
  assert.equal(readFileSync(join(folderB, "notes.txt"), "utf8"), "content of notes.txt from s1\n");
  assert.equal((await git(folderB, "show", "--stat", "--format=%s", "HEAD")).split("\n")[0], "Pokebots: session work");
  assert.equal(h.service.listSessionPlacements(agent.id).chat, B.runnerId);
  await waitFor("the process on A to end", () => !isAlive(pidOnA) && A.client.sessions().length === 0);
  pass("the switch moves the work: the file is on B on branch pokebots/session-..., and the process on A ends");

  const s3 = await h.send(agent.id, "[turn:s3] Continue on B.");
  assert.equal(s3.status, "completed", s3.error ?? "");
  const onB = turnLog().find((entry) => entry.tag === "s3");
  assert.ok(onB, `The runner did not receive turn s3. Last turn: ${JSON.stringify(turnLog().at(-1)?.blocks)}`);
  assert.equal(onB.cwd, folderB, "Turn 3 runs in the work folder on B.");
  assert.equal(onB.resume, null, "B starts a new provider session.");
  assert.notEqual(onB.pid, pidOnA);
  const handoff = onB.blocks.join("\n");
  assert.ok(
    handoff.includes("[turn:s1]"),
    `The first turn on B carries turn 1 (history handoff): ${JSON.stringify(onB.blocks)}`,
  );
  assert.ok(handoff.includes("Done: s1"), "The handoff carries the answer of turn 1.");
  assert.ok(handoff.includes("echo saved notes"), "The handoff carries the rendered work step from A.");
  const texts = (await runCauseEffect(h.service.readConversation(agent.id))).messages.map((message) => message.text);
  const order = ["Done: hello", "Done: s1", "Done: s2", "Done: s3"].map((text) => texts.indexOf(text));
  assert.ok(
    order.every((index) => index >= 0),
    `The home lost a turn: ${JSON.stringify(texts)}`,
  );
  assert.deepEqual(
    [...order].sort((left, right) => left - right),
    order,
    "The turns are in order on the home.",
  );
  assert.ok(
    texts.some((text) => text.includes("[turn:s1]")),
    "The question of turn 1 is still on the home.",
  );
  pass("turn 3 runs on B with a history handoff, and the home keeps all turns in order");

  // ---- a side thread whose work folder is not git ----
  const thread = await runCauseEffect(
    h.service.startTask({ agentId: agent.id, text: "[turn:g1][write:plain.txt] Plain.", runOn: A.runnerId }),
  );
  await waitFor("the plain thread", () =>
    h.service.readTask(agent.id, thread.id).messages.some((message) => message.text === "Done: g1"),
  );
  await waitFor("the thread to be idle", () => h.service.readTask(agent.id, thread.id).activeTurnId === null);
  const threadFolderA = sessionWorkFolder(A.workRoot, SERVER, agent.id, thread.threadId ?? "");
  assert.equal(turnLog().find((entry) => entry.tag === "g1")?.cwd, threadFolderA);
  const notGit = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: thread.id, runOn: B.runnerId }),
  );
  assert.deepEqual(notGit, { work: "not-git", branch: null });
  assert.equal(
    h.service.listSessionPlacements(agent.id).threads.find((entry) => entry.taskId === thread.id)?.runOn,
    B.runnerId,
  );
  const g2 = await h.send(agent.id, "[turn:g2] On B.", thread.id);
  assert.equal(g2.status, "completed", g2.error ?? "");
  const g2log = turnLog().find((entry) => entry.tag === "g2");
  assert.equal(g2log?.cwd, sessionWorkFolder(B.workRoot, SERVER, agent.id, thread.threadId ?? ""));
  assert.ok(g2log?.blocks.join("\n").includes("[turn:g1]"), "The thread keeps its history on B.");
  pass("a work folder that is not git gives work 'not-git', and the thread still moves with its history");

  // ---- a git folder without a remote ----
  const second = await runCauseEffect(
    h.service.startTask({ agentId: agent.id, text: "[turn:n1][write:local.txt] Local.", runOn: A.runnerId }),
  );
  await waitFor("the local thread", () =>
    h.service.readTask(agent.id, second.id).messages.some((message) => message.text === "Done: n1"),
  );
  await waitFor("the local thread to be idle", () => h.service.readTask(agent.id, second.id).activeTurnId === null);
  const secondFolder = sessionWorkFolder(A.workRoot, SERVER, agent.id, second.threadId ?? "");
  await git(secondFolder, "init", "-b", "main");
  const noRemote = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: second.id, runOn: B.runnerId }),
  );
  assert.deepEqual(noRemote, { work: "no-remote", branch: null });
  pass("a git folder with no remote gives work 'no-remote'");

  // ---- back to the home: the push works, and the home workspace is no git repository ----
  const toHome = await runCauseEffect(
    h.service.updateSessionPlacement({ agentId: agent.id, taskId: null, runOn: null }),
  );
  assert.equal(toHome.branch, branch);
  assert.equal(toHome.work, "failed", "The home workspace cannot fetch the branch because it is no git repository.");
  assert.equal(h.service.listSessionPlacements(agent.id).chat, null);
  await waitFor("the process on B to end", () => B.client.sessions().every((entry) => entry.workFolder !== folderB));
  const s4 = await h.send(agent.id, "[turn:s4] Back home.");
  assert.equal(s4.status, "completed", s4.error ?? "");
  assert.equal(
    turnLog().find((entry) => entry.tag === "s4")?.cwd,
    agent.workspacePath,
    "Turn 4 runs in the agent workspace.",
  );
  pass(
    "a switch back to the home runs the next turn in the agent workspace; a fetch that cannot happen is reported as 'failed'",
  );

  await settle(200);
  assert.ok(startLog().length > 0);
  assert.equal(existsSync(releaseFile), true);
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await server.stop(true);
  await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
}

async function branchesOnRemote(): Promise<string[]> {
  return (await git(bareRepo, "for-each-ref", "--format=%(refname:short)", "refs/heads")).split("\n");
}
