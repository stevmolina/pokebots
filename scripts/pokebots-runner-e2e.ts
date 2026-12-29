/**
 * The broker of `pokebots-runner` with real processes: the bundled script that the app ships, a real Codex client
 * and a fake Codex CLI. The first host is a process of its own that the script kills.
 * No provider account and no network. Report: `.openbot-build/pokebots-runner-e2e/report.json`.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { RUNNER_PROTOCOL } from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";

const DEADLINE_MS = 20_000;

/** Fails the run when an expected event does not come. It is not a way to wait. */
function within<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out: ${what}`)), DEADLINE_MS);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** The stand-in for `codex app-server`. It records each line that it gets. */
const FAKE_CLI = `#!/usr/bin/env bun
import { appendFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const home = process.env.FAKE_HOME;
const out = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const ids = { threadId: "thread-1", turnId: "turn-1" };
let n = 0;
const delta = (text) => out({ method: "item/agentMessage/delta", params: { ...ids, n: ++n, delta: text } });
writeFileSync(home + "/pid", String(process.pid));
process.on("SIGUSR1", () => {
  delta("while no host");
  delta("while no host");
  out({ id: 100, method: "item/tool/call", params: { ...ids, callId: "c1", tool: "t", arguments: {} } });
});
process.on("SIGUSR2", () => {
  delta("last");
  out({ method: "turn/completed", params: { threadId: ids.threadId, turn: { id: ids.turnId } } });
});
createInterface({ input: process.stdin }).on("line", (line) => {
  appendFileSync(home + "/received.jsonl", line + "\\n");
  const message = JSON.parse(line);
  if (!message.method) return;
  if (message.id !== undefined) out({ id: message.id, result: { echo: message.method } });
  if (message.method !== "turn/start") return;
  out({ method: "turn/started", params: { threadId: ids.threadId, turn: { id: ids.turnId } } });
  delta("a");
  delta("b");
  out({ id: 101, method: "item/commandExecution/requestApproval", params: { ...ids, itemId: "i1" } });
});
`;

interface Endpoint {
  socket: string;
  token: string;
}

interface Host {
  messages: DynamicRecord[];
  send(message: DynamicRecord): void;
  next(match: (message: DynamicRecord) => boolean, what: string): Promise<DynamicRecord>;
  closed: Promise<void>;
  close(): void;
}

function connect(endpoint: Endpoint): Promise<Host> {
  const socket = createConnection(endpoint.socket);
  const messages: DynamicRecord[] = [];
  const waiting = new Set<() => void>();
  createInterface({ input: socket }).on("line", (line) => {
    const message = JSON.parse(line);
    if (!isDynamicRecord(message)) return;
    messages.push(message);
    for (const check of [...waiting]) check();
  });
  const closed = new Promise<void>((done) => socket.once("close", () => done()));
  const host: Host = {
    messages,
    closed,
    send: (message) => {
      socket.write(`${JSON.stringify(message)}\n`);
    },
    next: (match, what) =>
      within(
        new Promise<DynamicRecord>((done) => {
          const check = () => {
            const found = messages.find(match);
            if (!found) return;
            waiting.delete(check);
            done(found);
          };
          waiting.add(check);
          check();
        }),
        what,
      ),
    close: () => socket.destroy(),
  };
  return within(
    new Promise<Host>((done, reject) => {
      socket.once("connect", () => done(host));
      socket.once("error", reject);
    }),
    "connect",
  );
}

/** The answer to `context/resolve`: the whole environment of the CLI. */
async function createSession(host: Host, executable: string, home: string): Promise<void> {
  host.send({ type: "client/create", commandId: commandId.create, session: "s1", spec: { provider: "codex" } });
  await host.next(isType("context/resolve"), "context request");
  const environment = {
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ""}`,
    FAKE_HOME: home,
    CODEX_HOME: home,
  };
  host.send({ type: "context", session: "s1", context: { executable, environment, configOverrides: [] } });
}

const commandId = {
  create: "e.1",
  turn: "e.2",
  answer: "e.3",
  answerAgain: "e.4",
  steer: "e.5",
  stale: "e.6",
};

const hello = (endpoint: Endpoint, token = endpoint.token) => ({
  type: "hello",
  protocol: RUNNER_PROTOCOL,
  build: "e2e",
  token,
});
const isType = (type: string) => (message: DynamicRecord) => message.type === type;
const result = (commandId: string) => (message: DynamicRecord) =>
  message.type === "result" && message.commandId === commandId;
const bodyOf = (message: DynamicRecord) => (isDynamicRecord(message.body) ? message.body : {});
const event = (method: string) => (message: DynamicRecord) =>
  message.type === "event" && bodyOf(message).method === method;

async function helloAs(endpoint: Endpoint): Promise<Host> {
  const host = await connect(endpoint);
  host.send(hello(endpoint));
  await host.next(isType("hello"), "hello");
  return host;
}

/** The first host: it starts a turn, prints what it gets and waits to be killed. */
async function runHost(endpoint: Endpoint, executable: string, home: string): Promise<void> {
  const host = await helloAs(endpoint);
  await createSession(host, executable, home);
  await host.next(result(commandId.create), "create");
  host.send({ type: "request", commandId: commandId.turn, session: "s1", method: "turn/start", params: {} });
  await host.next(isType("callback"), "approval");
  await host.next(result(commandId.turn), "turn result");
  for (const message of host.messages) process.stdout.write(`${JSON.stringify(message)}\n`);
  process.stdout.write('{"type":"ready"}\n');
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until `read` gives a value, on the changes of the folder of `path`. */
function fromFile<T>(path: string, read: (text: string) => T | null, what: string): Promise<T> {
  let watcher: ReturnType<typeof watch> | undefined;
  const found = new Promise<T>((done) => {
    const check = () => {
      void readFile(path, "utf8").then(
        (text) => {
          const value = read(text);
          if (value !== null) done(value);
        },
        () => undefined,
      );
    };
    watcher = watch(dirname(path), check);
    check();
  });
  return within(found, what).finally(() => watcher?.close());
}

const received = async (home: string): Promise<DynamicRecord[]> => {
  const text = await readFile(join(home, "received.jsonl"), "utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const parsed = JSON.parse(line);
      return isDynamicRecord(parsed) ? [parsed] : [];
    });
};

const replyTo = (home: string, id: number) =>
  fromFile(
    join(home, "received.jsonl"),
    (text) => text.split("\n").find((line) => line.startsWith(`{"id":${id},`)) ?? null,
    `reply to ${id}`,
  );

const readEndpoint = (dir: string) =>
  fromFile<Endpoint>(
    join(dir, "runner.json"),
    (text) => {
      const parsed = JSON.parse(text);
      return isDynamicRecord(parsed) && isString(parsed.socket) && isString(parsed.token)
        ? { socket: parsed.socket, token: parsed.token }
        : null;
    },
    "endpoint",
  );

async function main(): Promise<void> {
  const started = performance.now();
  const output = resolve(import.meta.dirname, "../.openbot-build/pokebots-runner-e2e");
  const root = await mkdtemp(join(tmpdir(), "pokebots-runner-e2e-"));
  const script = join(root, "pokebots-runner.js");
  const cli = join(root, "fake-codex");
  const checks: Record<string, boolean> = {};
  const processes: ChildProcess[] = [];
  const cliPids: number[] = [];
  let log = "";
  const check = (name: string, value: boolean) => {
    checks[name] = value;
    if (!value) throw new Error(`Check failed: ${name}`);
  };

  execFileSync(
    process.execPath,
    ["build", resolve(import.meta.dirname, "pokebots-runner.ts"), "--target=bun", "--outfile", script],
    { stdio: "pipe" },
  );
  await writeFile(cli, FAKE_CLI);
  await chmod(cli, 0o700);

  const startBroker = async (name: string, ...flags: string[]) => {
    const dir = join(root, name);
    const home = join(root, `${name}-home`);
    await mkdir(home, { recursive: true });
    // The default mode, so that the broker must close the folder to other users.
    await mkdir(dir, { recursive: true });
    const child = spawn(process.execPath, [script, `--dir=${dir}`, ...flags], {
      env: { PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ""}`, HOME: home },
      stdio: ["ignore", "ignore", "pipe"],
    });
    processes.push(child);
    child.stderr?.on("data", (chunk: Buffer) => {
      log += chunk.toString("utf8");
    });
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    return { dir, home, child, exited: () => within(exited, `${name} exit`) };
  };
  const cliPid = async (home: string) => {
    const pid = await fromFile(join(home, "pid"), (text) => Number(text) || null, "cli pid");
    cliPids.push(pid);
    return pid;
  };
  /** A broker whose host started one turn that did not complete. */
  const brokerWithTurn = async (name: string, ...flags: string[]) => {
    const broker = await startBroker(name, ...flags);
    const endpoint = await readEndpoint(broker.dir);
    const host = await helloAs(endpoint);
    await createSession(host, cli, broker.home);
    await host.next(result(commandId.create), "create");
    host.send({ type: "request", commandId: commandId.turn, session: "s1", method: "turn/start", params: {} });
    await host.next(isType("callback"), "approval");
    return { ...broker, endpoint, host, pid: await cliPid(broker.home) };
  };

  try {
    const main = await startBroker("main", "--tool-hold-ms=500");
    const endpoint = await readEndpoint(main.dir);
    const mode = async (path: string) => (await stat(path)).mode & 0o777;
    check("folderIsPrivate", (await mode(main.dir)) === 0o700);
    check("socketAndTokenArePrivate", (await mode(endpoint.socket)) === 0o600);
    check("endpointIsPrivate", (await mode(join(main.dir, "runner.json"))) === 0o600);

    const second = await startBroker("main");
    await second.exited();
    check("oneBrokerPerFolder", alive(main.child.pid ?? 0));

    const wrong = await connect(endpoint);
    wrong.send(hello(endpoint, "0".repeat(64)));
    await wrong.next(isType("error"), "refusal");
    await within(wrong.closed, "refused socket");
    check("wrongTokenRefused", wrong.messages.length === 1 && wrong.messages[0]?.code === "unauthorized");

    // The first host is a process, and the script kills it in the middle of the turn.
    const firstHost = spawn(
      process.execPath,
      [import.meta.filename, "--host", JSON.stringify([endpoint, cli, main.home])],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    processes.push(firstHost);
    const seen: DynamicRecord[] = [];
    await within(
      new Promise<void>((done) => {
        createInterface({ input: firstHost.stdout }).on("line", (line) => {
          const message = JSON.parse(line);
          if (!isDynamicRecord(message)) return;
          if (message.type === "ready") done();
          else seen.push(message);
        });
      }),
      "first host",
    );
    const pid = await cliPid(main.home);
    const firstExit = new Promise<void>((done) => firstHost.once("exit", () => done()));
    firstHost.kill("SIGKILL");
    await within(firstExit, "first host exit");
    check("childLivesAfterHostKill", alive(pid));

    process.kill(pid, "SIGUSR1");
    const toolReply = await replyTo(main.home, 100);
    check("heldToolCallGetsErrorAfterLimit", toolReply.includes("Pokebots restarts. Try again."));

    const next = await connect(endpoint);
    next.send(hello(endpoint));
    const welcome = await next.next(isType("hello"), "second hello");
    check("newHostSeesLiveTurn", JSON.stringify(welcome.sessions).includes('"completed":false,"replayable":true'));
    next.send({ type: "replay", session: "s1" });
    await next.next(isType("replayed"), "replay");
    const approval = await next.next(isType("callback"), "approval again");
    // The answered tool call does not come again.
    check("openApprovalSentAgain", approval.method === "item/commandExecution/requestApproval");
    const answer = { type: "respond", session: "s1", callback: approval.callback, result: { decision: "accept" } };
    check("callbackIsRedelivered", approval.redelivered === true);
    next.send({ ...answer, commandId: commandId.answer });
    next.send({ ...answer, commandId: commandId.answerAgain, result: { decision: "decline" } });
    const late = await next.next(result(commandId.answerAgain), "second answer");
    const first = await next.next(result(commandId.answer), "first answer");
    check("firstAnswerWins", JSON.stringify([first.value, late.value]) === '[{"accepted":true},{"accepted":false}]');

    process.kill(pid, "SIGUSR2");
    await next.next(event("turn/completed"), "turn end");
    const events = next.messages.filter(isType("event"));
    const seqs = events.map((message) => (isNumber(message.seq) ? message.seq : 0));
    const numbers = events.flatMap((message) => {
      const params = bodyOf(message).params;
      return isDynamicRecord(params) && isNumber(params.n) ? [params.n] : [];
    });
    check(
      "noGapAndNoDuplicate",
      seqs.every((seq, index) => seq === index + 1),
    );
    check("everyEventReplayed", JSON.stringify(numbers) === "[1,2,3,4,5]");
    const before = seen.filter(isType("event"));
    check("replayEqualsFirstDelivery", JSON.stringify(events.slice(0, before.length)) === JSON.stringify(before));

    const steer = { type: "request", commandId: commandId.steer, session: "s1", method: "turn/steer", params: {} };
    next.send(steer);
    next.send(steer);
    await next.next(() => next.messages.filter(result(commandId.steer)).length === 2, "repeated command");
    const writes = await received(main.home);
    check("sameCommandIdWritesOnce", writes.filter((line) => line.method === "turn/steer").length === 1);
    check("approvalAnsweredOnce", writes.filter((line) => line.id === 101 && "result" in line).length === 1);

    const newest = await helloAs(endpoint);
    next.send({ ...steer, commandId: commandId.stale });
    next.send({ type: "stop" });
    await next.next(() => next.messages.filter(isType("error")).length === 2, "stale refusals");
    check(
      "oldGenerationRefused",
      next.messages.filter(isType("error")).every((message) => message.code === "stale-generation") && alive(pid),
    );

    newest.send({ type: "stop" });
    await newest.next(isType("stopped"), "stopped");
    check("stopLeavesNoChild", !alive(pid));
    await main.exited();
    check("stopRemovesFiles", !existsSync(endpoint.socket) && !existsSync(join(main.dir, "runner.json")));

    const crash = await brokerWithTurn("crash", "--idle-exit-ms=1000", "--disconnect-lease-ms=2500");
    const closedAt = performance.now();
    crash.host.close();
    await crash.exited();
    // A lower limit only: a busy machine can end it later, not sooner.
    check("openTurnOutlivesIdleExit", performance.now() - closedAt >= 2_000);
    check("disconnectLeaseEndLeavesNoChild", !alive(crash.pid));

    const update = await brokerWithTurn("update", "--update-lease-ms=300", "--disconnect-lease-ms=600000");
    update.host.send({ type: "prepare-restart" });
    update.host.close();
    await update.exited();
    check("updateLeaseEndLeavesNoChild", !alive(update.pid));

    const large = await brokerWithTurn("large", "--turn-limit-bytes=300");
    await large.host.next(isType("not-replayable"), "limit");
    const after = await helloAs(large.endpoint);
    after.send({ type: "replay", session: "s1" });
    await after.next(isType("replayed"), "replay of a large turn");
    check("largeTurnIsMarkedNotDropped", after.messages.some(isType("not-replayable")));
    after.send({ type: "stop" });
    await large.exited();
    check("secondStopLeavesNoChild", !alive(large.pid));

    // A limit of two results: the first is dropped, and its repeat does not run again.
    const few = await brokerWithTurn("few", "--result-limit=2");
    const interrupt = { type: "request", session: "s1", method: "turn/interrupt", params: {} };
    for (const number of [3, 4, 5]) {
      few.host.send({ ...interrupt, commandId: `e.${number}` });
      await few.host.next(result(`e.${number}`), "interrupt");
    }
    few.host.send({ ...interrupt, commandId: "e.3" });
    await few.host.next(() => few.host.messages.filter(result("e.3")).length === 2, "dropped result");
    const dropped = few.host.messages.filter(result("e.3"))[1];
    check("droppedResultIsUnknown", isDynamicRecord(dropped?.error) && dropped.error.code === "result-unknown");
    const sent = (await received(few.home)).filter((line) => line.method === "turn/interrupt");
    check("droppedCommandDoesNotRunAgain", sent.length === 3);
    process.kill(few.pid, "SIGUSR1");
    const tool = await few.host.next((message) => message.method === "item/tool/call", "tool call");
    const params = { threadId: "thread-1", turnId: "turn-1" };
    few.host.send({ ...interrupt, commandId: "e.6", params });
    const abort = await few.host.next(isType("callback/abort"), "abort");
    check("interruptAbortsToolCall", tool.cancellable === true && abort.callback === tool.callback);
    few.host.send({ type: "stop" });
    await few.exited();

    const idle = await startBroker("idle", "--idle-exit-ms=300");
    await idle.exited();
    check("idleBrokerExits", true);

    const long = await startBroker(`long-${"x".repeat(100)}`, "--idle-exit-ms=60000");
    const longEndpoint = await readEndpoint(long.dir);
    check("longPathUsesShortFolder", longEndpoint.socket.startsWith("/tmp/pokebots-runner-"));
    check("shortFolderIsPrivate", (await mode(dirname(longEndpoint.socket))) === 0o700);
    const last = await helloAs(longEndpoint);
    last.send({ type: "stop" });
    await long.exited();
    check("shortFolderRemoved", !existsSync(dirname(longEndpoint.socket)));
    check("tokenNotLogged", !log.includes(endpoint.token) && !log.includes(longEndpoint.token));
  } finally {
    for (const child of processes) if (child.exitCode === null) child.kill("SIGKILL");
    for (const pid of cliPids) if (alive(pid)) process.kill(pid, "SIGKILL");
    const scriptBytes = existsSync(script) ? (await stat(script)).size : 0;
    await mkdir(output, { recursive: true });
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    await writeFile(join(output, "report.json"), `${JSON.stringify({ checks, scriptBytes, seconds }, null, 2)}\n`);
    await rm(root, { recursive: true, force: true });
    process.stdout.write(`${JSON.stringify({ checks, scriptBytes, seconds })}\n`);
  }
}

const hostFlag = process.argv.indexOf("--host");
if (hostFlag >= 0) {
  const [endpoint, executable, home] = JSON.parse(process.argv[hostFlag + 1] ?? "[]");
  await runHost(endpoint, executable, home);
} else {
  await main();
  process.exit(0);
}
