// The team WebRTC bridge in its own process (`POKEBOTS_TEAM_BRIDGE=process`), with real processes:
// Electron, the real Signal service and real WebRTC. `team-bridge-process-host.ts` says what is real.
// Cases, in parallel, each with its own profile folder:
//   - parity: the same client session with the switch off and on gives the same frames and results.
//   - kill: the bridge process dies during a chat stream and during a file transfer.
//   - fallback: a process that cannot start or dies too often gives way to a window.
//   - slow: a client that stops reading fills the queue only to its limit.
//   - orphan: a killed host takes the bridge process with it.
//
// Run: xvfb-run -a bun scripts/team-bridge-process-e2e.ts [--measure | --ports]
// `--measure` compares delay, throughput and memory of the two modes, one after the other.
// `--ports` checks the UDP candidates of both session modes in sequence.
// Writes .openbot-build/team-bridge-process-e2e/<report|measure|ports>.json.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { REMOTE_TICKET_PROTOCOL_VERSION, type RemoteTicketClaims } from "@pokebots/contracts/signal-protocol/ticket";
import { createPokebotsLogger } from "@pokebots/logging";
import { build, serve } from "bun";
import { Effect, type Layer } from "effect";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/team-bridge-process-e2e");
const measure = process.argv.includes("--measure");
const portsOnly = process.argv.includes("--ports");
// Two containers can share a host when their WebRTC ranges do not overlap.
const ranges = { window: [20000, 20031], process: [20032, 20063] } as const;
const hostPorts = new Map<string, Set<number>>();
const hostIds = new WeakMap<SignalSocket, string>();

function noteHostCandidate(socket: SignalSocket, text: string) {
  const frame: { type: string; peer?: string; token?: string; candidate?: string } = JSON.parse(text);
  if (frame.type === "hello" && frame.peer === "host" && frame.token) {
    const ticket: { claims: RemoteTicketClaims } = JSON.parse(frame.token);
    hostIds.set(socket, ticket.claims.hostId);
  }
  const id = hostIds.get(socket);
  if (!id || frame.type !== "ice-candidate" || !frame.candidate) return;
  const fields = frame.candidate.split(/\s+/u);
  if (fields[2]?.toLowerCase() !== "udp" || fields[7] !== "host") return;
  const ports = hostPorts.get(id) ?? new Set<number>();
  ports.add(Number(fields[5]));
  hostPorts.set(id, ports);
}

function checkPorts(mode: "window" | "process") {
  const [min, max] = ranges[mode];
  const ports = [...(hostPorts.get(`host-session-${mode}`) ?? [])];
  assert.ok(ports.length > 0, `No UDP host candidate from ${mode}.`);
  assert.ok(
    ports.every((port) => port >= min && port <= max),
    `A UDP port escaped its ${mode} range.`,
  );
  return ports;
}
const logger = createPokebotsLogger("team-bridge-process-e2e");

// The part of Signal that this script uses. Signal has its own TypeScript project, so the script loads
// it by path: an import would check the files of Signal with the options of this project.
interface SignalSocket {
  id: string;
  ip: string;
  send: (message: string) => void;
  close: (code: number, reason: string) => void;
}
interface SignalNeeds {
  readonly signal: "dependencies";
}
interface TokenProvider {
  verifyTicket: (token: string) => Effect.Effect<RemoteTicketClaims, Error>;
  verifyResumeToken: (token: string) => Effect.Effect<RemoteTicketClaims, Error>;
  validateClaims: () => Effect.Effect<boolean>;
  issueResumeToken: (claims: RemoteTicketClaims) => Effect.Effect<string>;
  iceServers: () => never[];
}
interface Signal {
  readonly dependencies: Layer.Layer<SignalNeeds>;
  connect: (socket: SignalSocket) => void;
  receive: (socket: SignalSocket, text: string) => Effect.Effect<unknown, unknown, SignalNeeds>;
  disconnect: (socket: SignalSocket) => Effect.Effect<unknown, unknown, SignalNeeds>;
  close: () => void;
}
const { SignalService }: { SignalService: new (tokens: TokenProvider, ...limits: number[]) => Signal } = await import(
  resolve(ROOT, "remote/api/src/signal-service.ts")
);
const { RemoteTokenError }: { RemoteTokenError: new (input: { message: string }) => Error } = await import(
  resolve(ROOT, "remote/api/src/tokens.ts")
);

// Tickets are plain JSON here. The checks of a ticket are in `signal-security-e2e.ts`.
function readToken(token: string, kind: "ticket" | "resume") {
  return Effect.suspend(() => {
    const value: { kind: string; claims: RemoteTicketClaims } = JSON.parse(token);
    return value.kind === kind
      ? Effect.succeed({
          ...value.claims,
          protocolMinimum: REMOTE_TICKET_PROTOCOL_VERSION,
          protocolMaximum: REMOTE_TICKET_PROTOCOL_VERSION,
        })
      : Effect.fail(new RemoteTokenError({ message: "Other kind" }));
  });
}
const signal = new SignalService(
  {
    verifyTicket: (token: string) => readToken(token, "ticket"),
    verifyResumeToken: (token: string) => readToken(token, "resume"),
    validateClaims: () => Effect.succeed(true),
    issueResumeToken: (claims: RemoteTicketClaims) => Effect.succeed(JSON.stringify({ kind: "resume", claims })),
    iceServers: () => [],
  },
  1_000,
  10_000,
  100_000,
);
const server = serve<{ socket: SignalSocket }, never>({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, bun) {
    const socket: SignalSocket = {
      id: crypto.randomUUID(),
      ip: "127.0.0.1",
      send: () => undefined,
      close: () => undefined,
    };
    return bun.upgrade(request, { data: { socket } }) ? undefined : new Response(null, { status: 400 });
  },
  websocket: {
    open(ws) {
      ws.data.socket.send = (message) => void ws.send(message);
      ws.data.socket.close = (code, reason) => ws.close(code, reason);
      signal.connect(ws.data.socket);
    },
    message(ws, message) {
      noteHostCandidate(ws.data.socket, String(message));
      void Effect.runPromise(
        signal.receive(ws.data.socket, String(message)).pipe(Effect.provide(signal.dependencies), Effect.ignore),
      );
    },
    close(ws) {
      void Effect.runPromise(
        signal.disconnect(ws.data.socket).pipe(Effect.provide(signal.dependencies), Effect.ignore),
      );
    },
  },
});

const work = await mkdtemp(join(tmpdir(), "pokebots-team-bridge-"));
// Inside the repository, so that a bundle resolves the installed packages that it leaves out.
const buildDir = join(OUT, "build");

async function bundle(source: string, name: string, target: "node" | "browser", format: "esm" | "cjs") {
  const result = await build({
    entrypoints: [join(ROOT, source)],
    target,
    format,
    external: ["electron"],
  });
  const output = result.outputs[0];
  assert.ok(result.success && output, `Cannot build ${source}`);
  writeFileSync(join(buildDir, name), await output.text());
}

mkdirSync(join(buildDir, "renderer"), { recursive: true });
await Promise.all([
  bundle("scripts/team-bridge-process-host.ts", "host.mjs", "node", "esm"),
  bundle("src/main/team-bridge-child.ts", "child.mjs", "node", "esm"),
  bundle("src/preload/team-webrtc.ts", "preload.cjs", "node", "cjs"),
  bundle("src/renderer/src/features/team/team-webrtc.ts", "renderer/peer.js", "browser", "esm"),
]);
writeFileSync(
  join(buildDir, "renderer/team-webrtc.html"),
  '<!doctype html><meta charset="utf-8"><script type="module" src="./peer.js"></script>',
);

const electron = join(ROOT, "node_modules/.bin/electron");

function start(scenario: string, mode: "window" | "process", name: string) {
  const folder = join(work, name);
  mkdirSync(folder, { recursive: true });
  const result = join(folder, "result.json");
  // As the other Electron E2E scripts: a runner and this server refuse the user namespace of the sandbox.
  const child = spawn(electron, ["--no-sandbox", join(buildDir, "host.mjs")], {
    stdio: ["ignore", "inherit", "pipe"],
    env: {
      ...process.env,
      POKEBOTS_TEAM_UDP_PORT_RANGE: scenario === "session" ? ranges[mode].join("-") : "",
      TEAM_BRIDGE_E2E: JSON.stringify({
        scenario,
        mode,
        signalUrl: `ws://127.0.0.1:${server.port}`,
        work: folder,
        build: buildDir,
        result,
      }),
    },
  });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    errors = (errors + chunk.toString()).slice(-6_000);
  });
  const done = new Promise<number | null>((exited) => child.once("exit", exited));
  return { child, result, done, errors: () => errors };
}

async function run<Result>(scenario: string, mode: "window" | "process", limitMs = 50_000): Promise<Result> {
  const run = start(scenario, mode, `${scenario}-${mode}`);
  const limit = setTimeout(() => run.child.kill("SIGKILL"), limitMs);
  const code = await run.done;
  clearTimeout(limit);
  if (code !== 0) throw new Error(`${scenario} (${mode}) failed with ${code}:\n${run.errors()}`);
  const result: Result = JSON.parse(readFileSync(run.result, "utf8"));
  logger.info(`${scenario} (${mode}) passed.`);
  return result;
}

const alive = (pid: number) => {
  try {
    // A process that ended and has no parent to read it is still listed, so read its state.
    return !/\) [ZX] /u.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
};

async function orphan() {
  const run = start("orphan", "process", "orphan");
  const limit = Date.now() + 30_000;
  const wait = () => new Promise((done) => setTimeout(done, 20));
  while (!existsSync(run.result) && Date.now() < limit) await wait();
  const pids: { host: number; bridge: number } = JSON.parse(readFileSync(run.result, "utf8"));
  assert.ok(alive(pids.bridge), "The bridge process runs.");
  const killedAt = Date.now();
  // The process of the `electron` command is a launcher, so kill the host itself.
  process.kill(pids.host, "SIGKILL");
  while (alive(pids.bridge) && Date.now() < limit) await wait();
  assert.ok(!alive(pids.bridge), "The bridge process must end with its host.");
  logger.info("orphan passed.");
  return { bridgeEndedAfterMs: Date.now() - killedAt };
}

interface SessionResult {
  bridgeProcess: number | null;
  [key: string]: unknown;
}

let report = {};
try {
  if (measure) {
    report = {
      window: await run("measure", "window", 300_000),
      process: await run("measure", "process", 300_000),
    };
  } else if (portsOnly) {
    for (const mode of ["window", "process"] as const) {
      const session = await run<SessionResult>("session", mode);
      assert.equal(Boolean(session.bridgeProcess), mode === "process");
    }
    report = { status: "passed", window: checkPorts("window"), process: checkPorts("process") };
  } else {
    const [off, on, kill, fallback, slow, host] = await Promise.all([
      run<SessionResult>("session", "window"),
      run<SessionResult>("session", "process"),
      run("kill", "process"),
      run("fallback", "process"),
      run("slow", "process"),
      orphan(),
    ]);
    assert.equal(off.bridgeProcess, null, "With the switch off the bridge is a window of the host.");
    assert.ok(on.bridgeProcess, "With the switch on the bridge is a process.");
    const { bridgeProcess: _off, ...before } = off;
    const { bridgeProcess: _on, ...after } = on;
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "parity-off.json"), JSON.stringify(before, null, 1));
    writeFileSync(join(OUT, "parity-on.json"), JSON.stringify(after, null, 1));
    assert.deepEqual(after, before, "The switch must not change what each end gets.");
    report = {
      status: "passed",
      parity: before,
      udpPorts: { window: checkPorts("window"), process: checkPorts("process") },
      kill,
      fallback,
      slow,
      orphan: host,
    };
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, measure ? "measure.json" : portsOnly ? "ports.json" : "report.json"),
    JSON.stringify(report, null, 1),
  );
  logger.info(measure ? JSON.stringify(report) : "All cases passed.");
} finally {
  signal.close();
  await server.stop(true);
  await rm(work, { recursive: true, force: true });
  await rm(buildDir, { recursive: true, force: true });
}
