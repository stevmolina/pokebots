// Checks that the "Run on" menu reads the machines of an agent once, and tries again after a failure.
// On 2026-12-11 the desktop app sent about 9,000 and then 12,000 machine reads to a joined server in
// two minutes, because every read of a thread's message box made a new Run on row and each row read
// again. The reads that failed were never tried again, so the menu stayed hidden. The app then crashed.
//
// It drives the real `createSessionPlacements` state of the renderer in a Solid root, with a stand-in
// for the Team API requests (the port), as the rows of the message box use it. It checks: 500 rows
// that show and end for one agent make one read; a menu that opens reads at once; a failed read is
// tried again with a longer wait each time, only while a row shows the agent; a reconnect reads the
// shown agents again; a row that stays reads again slowly. Run it with
// `bun run test:run-on-placement-reads`.
// Writes .openbot-build/run-on-placement-reads-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  AgentSessionPlacements,
  SessionMachine,
  SessionMachines,
  SessionPlacementResult,
  UpdateSessionPlacementInput,
} from "@pokebots/contracts/ipc";
import { createPokebotsLogger } from "@pokebots/logging";
import { plugin } from "bun";
import { createRoot, flush } from "solid-js";

/** The Team API requests of the Run on menu, as `SessionPlacementPort` of the renderer has them. */
interface SessionPlacementPort {
  listSessionMachines: (agentId: string) => Promise<SessionMachines>;
  listSessionPlacements: (agentId: string) => Promise<AgentSessionPlacements>;
  updateSessionPlacement: (input: UpdateSessionPlacementInput) => Promise<SessionPlacementResult>;
}

/** The part of the renderer's `createSessionPlacements` that this check drives. */
interface SessionPlacements {
  machines: (agentId: string) => readonly SessionMachine[];
  refresh: (agentId: string, force?: boolean) => Promise<void>;
  watch: (agentId: string) => () => void;
  invalidate: () => void;
}

// The toasts and their sounds need a window. A move is not part of this check, so they show nothing.
plugin({
  name: "run-on-placement-reads-e2e-toast",
  setup(build) {
    build.module(resolve(import.meta.dirname, "../src/renderer/src/action-toast.ts"), () => ({
      loader: "object",
      exports: { actionToast: { success: () => 0, warning: () => 0, error: () => 0 } },
    }));
  },
});
// Loaded by URL, so the Node type check of the scripts does not follow it into the renderer's JSX.
const STATE_URL = pathToFileURL(
  resolve(import.meta.dirname, "../src/renderer/src/features/agent-tasks/session-placement-state.ts"),
).href;
const {
  createSessionPlacements,
}: {
  createSessionPlacements: (options: {
    port: () => SessionPlacementPort | undefined;
    scopeIsCurrent: () => boolean;
  }) => SessionPlacements;
} = await import(STATE_URL);
const logger = createPokebotsLogger("run-on-placement-reads-e2e");

const OUT = resolve(import.meta.dirname, "../.openbot-build/run-on-placement-reads-e2e");
const AGENT = "agent-chief";
const OTHER = "agent-other";

interface Call {
  agentId: string;
  at: number;
}

/** The Team API of a joined server, as the port sends to it. Each answer waits for `answer()`. */
function standInServer() {
  const calls: Call[] = [];
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  let failing = false;
  const wait = <T>(value: T) =>
    new Promise<T>((done, fail) => {
      pending.push({
        resolve: () => done(value),
        reject: fail,
      });
    });
  const port: SessionPlacementPort = {
    listSessionMachines: (agentId) => {
      calls.push({ agentId, at: Date.now() });
      if (failing) return Promise.reject(new Error("host_unavailable"));
      const machines: SessionMachines = {
        agentId,
        machines: [
          { id: "home", name: "Personal VPS", kind: "home", online: true },
          { id: "runner-mac", name: "MacBook Pro", kind: "computer", online: true },
        ],
      };
      return wait(machines);
    },
    listSessionPlacements: (agentId) => {
      if (failing) return Promise.reject(new Error("host_unavailable"));
      const placements: AgentSessionPlacements = { agentId, chat: null, threads: [] };
      return wait(placements);
    },
    updateSessionPlacement: () => Promise.reject(new Error("not used")),
  };
  return {
    port,
    calls,
    setFailing: (value: boolean) => {
      failing = value;
    },
    /** Answers every request that waits. */
    answer: async () => {
      for (const request of pending.splice(0)) request.resolve();
      await settle();
    },
  };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  flush();
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Report {
  ok: boolean;
  /** Row mounts, and the reads that they made. */
  rowsMakeOneRead?: { mounts: number; reads: number };
  /** When each read of the failing agent started, in ms after the first. */
  retryStarts?: number[];
  totalReads?: number;
  error?: string;
}
const report: Report = { ok: false };
const server = standInServer();
let dispose = () => {};
const placements = createRoot((end) => {
  dispose = end;
  return createSessionPlacements({ port: () => server.port, scopeIsCurrent: () => true });
});

try {
  // 1. 500 rows show and end for one agent while the first read waits: one read.
  const stops: (() => void)[] = [];
  for (let index = 0; index < 500; index += 1) {
    stops.push(placements.watch(AGENT));
    if (index % 2 === 1) stops.shift()?.();
  }
  await settle();
  assert.equal(server.calls.length, 1, "500 row mounts while a read runs make one read");
  await server.answer();
  assert.equal(placements.machines(AGENT).length, 2, "the machines of the server show after the read");
  // More rows after the read: the read is fresh, so no new request.
  for (let index = 0; index < 500; index += 1) placements.watch(AGENT)();
  await settle();
  assert.equal(server.calls.length, 1, "rows made after a fresh read make no request");
  report.rowsMakeOneRead = { mounts: 1000, reads: server.calls.length };

  // 2. Opening the menu reads at once, and a second open while that read runs shares it.
  void placements.refresh(AGENT, true);
  void placements.refresh(AGENT, true);
  await settle();
  assert.equal(server.calls.length, 2, "two menu opens during one read make one read");
  await server.answer();

  // 3. A failed read is tried again with a longer wait, only while a row shows the agent.
  server.setFailing(true);
  const failedBefore = server.calls.length;
  void placements.refresh(AGENT, true);
  await settle();
  await sleep(2_300);
  await settle();
  assert.equal(server.calls.length - failedBefore, 2, "the first retry comes about 2 s after the failure");
  await sleep(4_300);
  await settle();
  assert.equal(server.calls.length - failedBefore, 3, "the second retry waits about 4 s");
  assert.equal(placements.machines(AGENT).length, 2, "a failed read keeps the machines that the menu had");
  server.setFailing(false);
  await sleep(8_300);
  await settle();
  await server.answer();
  const afterRecovery = server.calls.length;
  assert.equal(afterRecovery - failedBefore, 4, "the third retry reads, and it works");
  report.retryStarts = server.calls.slice(failedBefore).map((call) => call.at - (server.calls[failedBefore]?.at ?? 0));

  // No row shows the other agent: its failed read is not tried again.
  server.setFailing(true);
  void placements.refresh(OTHER, true);
  await settle();
  await sleep(2_500);
  await settle();
  assert.equal(
    server.calls.filter((call) => call.agentId === OTHER).length,
    1,
    "an agent that no row shows is not read again after a failure",
  );
  server.setFailing(false);

  // 4. A reconnect reads each shown agent again at once, and only those, also while a read from before
  // the reconnect still waits on the old connection.
  void placements.refresh(AGENT, true);
  await settle();
  const beforeReconnect = server.calls.length;
  placements.invalidate();
  await settle();
  const reread = server.calls.slice(beforeReconnect).map((call) => call.agentId);
  assert.deepEqual(reread, [AGENT], "a reconnect reads only the agents that rows show");
  await server.answer();

  // 5. The last row ends: no more timers, so nothing reads the agent again.
  for (const stop of stops) stop();
  const afterEnd = server.calls.length;
  await sleep(2_500);
  assert.equal(server.calls.length, afterEnd, "no read after the last row ends");
  report.totalReads = server.calls.length;
  report.ok = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  dispose();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  if (report.ok) logger.info("The Run on reads passed.", { ...report });
  else logger.error("The Run on reads failed.", { ...report });
}
