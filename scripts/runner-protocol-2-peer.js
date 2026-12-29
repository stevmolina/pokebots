// FROZEN. A `pokebots-runner` of protocol 2, as release builds speak it, for Codex only.
// `scripts/runner-drain-e2e.ts` runs it as the runner of the earlier app, so an app that no longer
// speaks protocol 2 fails there. Do not change it with `packages/contracts/src/runner-protocol.ts`,
// and import nothing from the repository. It refuses each message and field that protocol 2 does not have.
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const readline = require("node:readline");

const flag = (name) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const dir = flag("dir");
const socketPath = path.join(dir, "runner.sock");
const endpoint = path.join(dir, "runner.json");
const token = randomBytes(32).toString("hex");
const epoch = randomUUID();

/** The fields of each message of the host, apart from `type`. A `?` field can be absent. */
const HOST = {
  hello: ["protocol", "build", "token"],
  stop: [],
  "prepare-restart": [],
  "client/create": ["commandId", "session", "spec"],
  "client/stop": ["commandId", "session"],
  context: ["session", "context"],
  request: ["commandId", "session", "method", "params?", "timeoutMs?"],
  call: ["commandId", "session", "member", "args"],
  notify: ["commandId", "session", "method", "params?"],
  respond: ["commandId", "session", "callback", "result?"],
  respondError: ["commandId", "session", "callback", "error"],
  replay: ["session"],
  ack: ["session", "seq"],
};

const sessions = new Map();
let host = null;
let generation = 0;

const send = (message) => host?.write(`${JSON.stringify(message)}\n`);

function violation(what) {
  fs.appendFileSync(path.join(dir, "violations.log"), `${what}\n`);
  host?.destroy();
}

function startCli(id, context) {
  const cli = spawn(context.executable, ["app-server"], {
    env: context.environment,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const session = {
    id,
    cli,
    seq: 0,
    events: [],
    turns: new Map(),
    callbacks: new Map(),
    cliIds: new Map(),
    attached: true,
    requests: new Map(),
    next: 0,
  };
  sessions.set(id, session);
  const write = (message) => cli.stdin.write(`${JSON.stringify(message)}\n`);
  session.write = write;
  readline.createInterface({ input: cli.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method && message.id !== undefined) {
      // The runner gives each call of the CLI an id of its own, a string.
      const callbackId = randomUUID();
      const callback = {
        type: "callback",
        session: id,
        callback: callbackId,
        method: message.method,
        params: message.params,
        cancellable: false,
        aborted: false,
        redelivered: false,
      };
      session.callbacks.set(callbackId, callback);
      session.cliIds.set(callbackId, message.id);
      if (session.attached) send(callback);
    } else if (message.method) {
      const { threadId, turn } = message.params ?? {};
      if (message.method === "turn/started")
        session.turns.set(turn.id, { threadId, turnId: turn.id, completed: false });
      if (message.method === "turn/completed") session.turns.get(turn.id).completed = true;
      session.seq += 1;
      const event = {
        type: "event",
        session: id,
        seq: session.seq,
        at: Date.now(),
        body: { method: message.method, params: message.params },
      };
      session.events.push(event);
      if (session.attached) send(event);
    } else {
      session.requests.get(message.id)?.(message);
      session.requests.delete(message.id);
    }
  });
  return session;
}

const stopCli = (session) =>
  new Promise((done) => {
    sessions.delete(session.id);
    if (session.cli.exitCode !== null) return done();
    session.cli.once("exit", done);
    session.cli.kill();
  });

async function end() {
  await Promise.all([...sessions.values()].map(stopCli));
  fs.rmSync(endpoint, { force: true });
  fs.rmSync(socketPath, { force: true });
  send({ type: "stopped" });
  host?.end(() => process.exit(0));
}

const creating = new Map();

function receive(socket, message) {
  const fields = HOST[message.type];
  if (!fields) return violation(`unknown message ${message.type}`);
  const extra = Object.keys(message).find(
    (key) => key !== "type" && !fields.includes(key) && !fields.includes(`${key}?`),
  );
  const missing = fields.find((field) => !field.endsWith("?") && !(field in message));
  if (extra || missing) return violation(`${message.type}: ${extra ? `extra ${extra}` : `missing ${missing}`}`);
  if (message.type === "hello") {
    if (message.token !== token) return socket.destroy();
    host = socket;
    generation += 1;
    // Nothing of a session goes to a new host until it asks for a replay.
    for (const session of sessions.values()) session.attached = false;
    send({
      type: "hello",
      epoch,
      build: flag("build"),
      generation,
      protocolRange: [2, 2],
      sessions: [...sessions.values()].map((session) => ({
        session: session.id,
        provider: "codex",
        running: true,
        lastSeq: session.seq,
        turns: [...session.turns.values()].map((turn) => ({ ...turn, replayable: true })),
      })),
    });
    return;
  }
  if (socket !== host) return;
  const { commandId, session: id } = message;
  const result = (value) => send({ type: "result", commandId, ok: true, value });
  if (message.type === "stop") return void end();
  if (message.type === "client/create") {
    creating.set(id, (context) => {
      const session = startCli(id, context);
      send({ type: "state", session: id, running: true });
      send({ type: "process", session: id, pid: session.cli.pid });
      result({ provider: "codex", running: true });
    });
    return void send({ type: "context/resolve", session: id });
  }
  if (message.type === "context") {
    creating.get(id)?.(message.context);
    creating.delete(id);
    return;
  }
  const session = sessions.get(id);
  if (message.type === "client/stop") {
    return void (session ? stopCli(session) : Promise.resolve()).then(() => result({ stopped: Boolean(session) }));
  }
  if (!session) return void send({ type: "error", code: "unknown-session", ...(commandId ? { commandId } : {}) });
  if (message.type === "request") {
    session.next += 1;
    const requestId = `peer-${session.next}`;
    session.requests.set(requestId, (reply) =>
      send(
        reply.error
          ? { type: "result", commandId, ok: false, error: { code: "request-failed", message: reply.error.message } }
          : { type: "result", commandId, ok: true, value: reply.result },
      ),
    );
    session.write({ id: requestId, method: message.method, params: message.params });
  } else if (message.type === "notify") {
    session.write({ method: message.method, params: message.params });
    result({});
  } else if (message.type === "call") result(null);
  else if (message.type === "respond" || message.type === "respondError") {
    const accepted = session.callbacks.delete(message.callback);
    const cliId = session.cliIds.get(message.callback);
    if (accepted)
      session.write(
        message.type === "respond" ? { id: cliId, result: message.result } : { id: cliId, error: message.error },
      );
    result({ accepted });
  } else if (message.type === "ack") {
    session.events = session.events.filter((event) => event.seq > message.seq);
  } else if (message.type === "replay") {
    session.attached = true;
    for (const event of session.events) send(event);
    send({ type: "replayed", session: id, lastSeq: session.seq });
    send({ type: "state", session: id, running: true });
    send({ type: "process", session: id, pid: session.cli.pid });
    for (const callback of session.callbacks.values()) send({ ...callback, redelivered: true });
  }
}

fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.rmSync(socketPath, { force: true });
const server = net.createServer((socket) => {
  socket.on("error", () => {});
  socket.on("close", () => {
    if (host === socket) host = null;
  });
  // `readline` gives the errors of its input again, such as a reset when the host ends.
  readline
    .createInterface({ input: socket })
    .on("error", () => {})
    .on("line", (line) => receive(socket, JSON.parse(line)));
});
server.listen(socketPath, () => {
  fs.chmodSync(socketPath, 0o600);
  const next = `${endpoint}.tmp`;
  fs.writeFileSync(
    next,
    JSON.stringify({ pid: process.pid, build: flag("build"), protocol: 2, socket: socketPath, token }),
    { mode: 0o600 },
  );
  fs.renameSync(next, endpoint);
});
