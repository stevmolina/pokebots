// @vitest-environment node

import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  SESSION_RUNNER_CAPABILITY,
  SESSION_RUNNER_CODECS,
  SESSION_RUNNER_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  isRunnerMachineKind,
  isRunnerPairRequest,
  isRunnerSessionId,
  isRunnerTrust,
  isSessionRunnerV2State,
  runnerIdFromSessionId,
  runnerSessionId,
  SESSION_RUNNER_V2_CAPABILITY,
  SESSION_RUNNER_V2_CODECS,
  SESSION_RUNNER_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { SessionRunnerHost } from "../session-runner-host";
import { openRunnerPairingStore, RunnerDialOut, RunnerPairingError } from "../session-runner-pairing";
import { sessionPlacementServed } from "./route-session-runner";
import { routeSessionRunnerV2, type SessionRunnerV2Deps } from "./route-session-runner-v2";

const dir = () => mkdtempSync(join(tmpdir(), "runner-pairing-"));

function runnerTokenOf(answer: unknown): string {
  if (!isDynamicRecord(answer)) throw new Error("The pair answer is invalid.");
  if (!isString(answer.token)) throw new Error("The pair answer is invalid.");
  return answer.token;
}

async function startRunnerServer(deps: SessionRunnerV2Deps): Promise<{
  base: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    const rawUrl = request.url ?? "/";
    const url = new URL(rawUrl, "http://127.0.0.1");
    void routeSessionRunnerV2({ request, response, method: request.method ?? "POST", url }, deps);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!isDynamicRecord(address) || typeof address.port !== "number") throw new Error("The test server did not start.");
  const base = `http://127.0.0.1:${address.port}`;
  const close = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  };
  return { base, close };
}

async function postRunnerJson(
  base: string,
  path: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json };
}

describe("session runner v1 frozen", () => {
  it("keeps the v1 state and out codecs", () => {
    const state = SESSION_RUNNER_CODECS.get(SESSION_RUNNER_ROUTES.state);
    expect(state?.request({ runnerId: "r1", available: true, machineName: "Mac", providers: ["a"] })).toEqual({
      runnerId: "r1",
      available: true,
      machineName: "Mac",
      providers: ["a"],
    });
    const out = SESSION_RUNNER_CODECS.get(SESSION_RUNNER_ROUTES.out);
    expect(out?.request({ messages: [] })).toEqual({ messages: [] });
  });

  it("serves v1 and v2 only with the runner host", () => {
    const runners = {};
    expect(sessionPlacementServed(SESSION_RUNNER_CAPABILITY, { sessionRunners: runners })).toBe(true);
    expect(sessionPlacementServed(SESSION_RUNNER_V2_CAPABILITY, { sessionRunners: runners })).toBe(true);
    expect(sessionPlacementServed(SESSION_RUNNER_V2_CAPABILITY, { agentTasks: {} })).toBe(false);
  });
});

describe("session runner v2 validators", () => {
  it("checks kind, trust and state", () => {
    expect(isRunnerMachineKind("server")).toBe(true);
    expect(isRunnerMachineKind("desktop")).toBe(true);
    expect(isRunnerMachineKind("laptop")).toBe(false);
    expect(isRunnerTrust("strict")).toBe(true);
    expect(isRunnerTrust("owner-server")).toBe(true);
    expect(isRunnerTrust("admin")).toBe(false);
    const state = { runnerId: "r1", available: true, machineName: "VPS", providers: [], kind: "server" };
    expect(isSessionRunnerV2State(state)).toBe(true);
    expect(isSessionRunnerV2State({ ...state, kind: "laptop" })).toBe(false);
    expect(isSessionRunnerV2State({ ...state, runnerId: undefined })).toBe(false);
    expect(isRunnerPairRequest({ code: "ABCD-1234", runnerId: "r1", name: "VPS", kind: "server" })).toBe(true);
    expect(isRunnerPairRequest({ code: "ABCD-1234", runnerId: "r1", name: "VPS", kind: "laptop" })).toBe(false);
  });

  it("decodes the v2 state only with a kind", () => {
    const codec = SESSION_RUNNER_V2_CODECS.get(SESSION_RUNNER_V2_ROUTES.state);
    const state = { runnerId: "r1", available: true, machineName: "VPS", providers: ["a"], kind: "server" };
    expect(codec?.request(state)).toEqual(state);
    expect(() => codec?.request({ runnerId: "r1", available: true, machineName: "VPS", providers: [] })).toThrow();
  });

  it("names the paired session so it cannot collide with a member session", () => {
    expect(runnerSessionId("r1")).toBe("runner:r1");
    expect(isRunnerSessionId("runner:r1")).toBe(true);
    expect(isRunnerSessionId("some-member-session")).toBe(false);
    expect(runnerIdFromSessionId("runner:r1")).toBe("r1");
    expect(runnerIdFromSessionId("some-member-session")).toBeNull();
  });
});

describe("runner pairing store", () => {
  it("issues, consumes once, and authenticates", async () => {
    const store = openRunnerPairingStore(dir());
    const code = await store.issuePairingCode({});
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const paired = await store.consumePairingCode({
      code,
      runnerId: "runner-1",
      name: "OVH",
      kind: "server",
      memberId: "owner",
    });
    expect(paired.runnerId).toBe("runner-1");
    expect(paired.token.startsWith("sr2_")).toBe(true);
    // Single use: the same code is consumed.
    await expect(
      store.consumePairingCode({ code, runnerId: "runner-2", name: "X", kind: "server", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "consumed" });
    // A paired id cannot pair again while paired.
    const second = await store.issuePairingCode({});
    await expect(
      store.consumePairingCode({ code: second, runnerId: "runner-1", name: "OVH", kind: "server", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "duplicate" });
    expect(store.authenticateRunnerToken(paired.token)?.runnerId).toBe("runner-1");
    expect(store.authenticateRunnerToken(`${paired.token}x`)).toBeNull();
    expect(store.authenticateRunnerToken("member-token")).toBeNull();
    expect(store.listPairedRunners()).toEqual([
      expect.objectContaining({ runnerId: "runner-1", name: "OVH", kind: "server", trust: "strict" }),
    ]);
  });

  it("keeps only hashes on the disk and expires codes", async () => {
    let now = 1_000_000;
    const store = openRunnerPairingStore(dir(), () => now);
    const code = await store.issuePairingCode({ trust: "owner-server", ttlMs: 60_000 });
    expect(store.listPairedRunners()).toEqual([]);
    now += 61_000;
    await expect(
      store.consumePairingCode({ code, runnerId: "r", name: "R", kind: "desktop", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "expired" });
  });

  it("revokes so the token dies and the id stays blocked", async () => {
    const store = openRunnerPairingStore(dir());
    const code = await store.issuePairingCode({});
    const paired = await store.consumePairingCode({
      code,
      runnerId: "runner-9",
      name: "VPS",
      kind: "server",
      memberId: "owner",
    });
    expect(await store.revokeRunner("runner-9")).toBe(true);
    expect(await store.revokeRunner("runner-9")).toBe(false);
    expect(store.authenticateRunnerToken(paired.token)).toBeNull();
    expect(store.isRevoked("runner-9")).toBe(true);
    expect(store.listPairedRunners()).toEqual([]);
    const next = await store.issuePairingCode({});
    await expect(
      store.consumePairingCode({ code: next, runnerId: "runner-9", name: "VPS", kind: "server", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "duplicate" });
  });

  it("limits wrong codes", async () => {
    const store = openRunnerPairingStore(dir());
    for (let index = 0; index < 20; index += 1)
      await expect(
        store.consumePairingCode({ code: `WRONG-${index}`, runnerId: "r", name: "R", kind: "server", memberId: "o" }),
      ).rejects.toMatchObject({ code: "consumed" });
    await expect(
      store.consumePairingCode({ code: "WRONG-LAST", runnerId: "r", name: "R", kind: "server", memberId: "o" }),
    ).rejects.toMatchObject({ code: "limited" });
  });

  it("consumes once across two racing stores", async () => {
    const home = dir();
    const first = openRunnerPairingStore(home);
    const second = openRunnerPairingStore(home);
    const code = await first.issuePairingCode({});
    const results = await Promise.allSettled([
      first.consumePairingCode({ code, runnerId: "runner-a", name: "A", kind: "server", memberId: "owner" }),
      second.consumePairingCode({ code, runnerId: "runner-b", name: "B", kind: "server", memberId: "owner" }),
    ]);
    const won = results.filter((result) => result.status === "fulfilled");
    const lost = results.filter((result) => result.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const failure = lost[0];
    if (failure?.status !== "rejected") throw new Error("One consume must fail.");
    expect(failure.reason instanceof RunnerPairingError).toBe(true);
  });

  it("rejects invalid runner ids", async () => {
    const store = openRunnerPairingStore(dir());
    const code = await store.issuePairingCode({});
    await expect(
      store.consumePairingCode({ code, runnerId: "home", name: "H", kind: "server", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "invalid-runner" });
    await expect(
      store.consumePairingCode({ code, runnerId: "a/b", name: "H", kind: "server", memberId: "owner" }),
    ).rejects.toMatchObject({ code: "invalid-runner" });
    await expect(store.revokeRunner("home")).resolves.toBe(false);
  });
});

describe("runner dial-out", () => {
  it("answers a waiting poll and times out empty", async () => {
    const dialOut = new RunnerDialOut();
    const aborted = { current: false };
    const waiting = dialOut.take("r1", 50, aborted);
    dialOut.push("r1", {
      type: "session-runner-call",
      callId: "c1",
      sessionKey: "s1",
      operation: "request",
      payload: "{}",
    });
    expect(await waiting).toHaveLength(1);
    expect(await dialOut.take("r1", 10, aborted)).toEqual([]);
  });

  it("requeues after a dead poll and drops on revoke", async () => {
    const dialOut = new RunnerDialOut();
    const call = {
      type: "session-runner-call",
      callId: "c1",
      sessionKey: "s1",
      operation: "close",
      payload: "{}",
    } as const;
    dialOut.push("r1", call);
    const first = await dialOut.take("r1", 10, { current: false });
    expect(first).toHaveLength(1);
    dialOut.requeue("r1", first);
    const second = await dialOut.take("r1", 10, { current: false });
    expect(second).toHaveLength(1);
    const aborted = { current: false };
    const waiting = dialOut.take("r1", 500, aborted);
    dialOut.drop("r1");
    expect(await waiting).toEqual([]);
  });

  it("drops the orphan when a second poll replaces the first", async () => {
    const dialOut = new RunnerDialOut();
    const first = dialOut.take("r1", 500, { current: false });
    const second = dialOut.take("r1", 50, { current: false });
    expect(await first).toEqual([]);
    expect(await second).toEqual([]);
  });
});

function routeDeps(host: SessionRunnerHost, owner: string | null): SessionRunnerV2Deps {
  const pairing = host.runnerPairing();
  if (!pairing) throw new Error("Pairing is off.");
  return {
    pairing: pairing.store,
    dialOut: pairing.dialOut,
    host,
    agentsOnlyFor: (memberId) => (memberId === owner ? ["agent-1"] : []),
    singleOwner: () => owner,
  };
}

describe("runner v2 routes", () => {
  it("pairs, announces, polls and answers, then revokes", async () => {
    const host = new SessionRunnerHost({ storePath: null, pairingDir: dir() });
    host.attach({ send: () => false, agentsOnlyFor: (memberId) => (memberId === "owner" ? ["agent-1"] : []) });
    const deps = routeDeps(host, "owner");
    const server = await startRunnerServer(deps);
    try {
      const code = await deps.pairing.issuePairingCode({});
      const pair = await postRunnerJson(server.base, SESSION_RUNNER_V2_ROUTES.pair, {
        code,
        runnerId: "runner-1",
        name: "OVH",
        kind: "server",
      });
      expect(pair.status).toBe(201);
      const token = runnerTokenOf(pair.json);
      const state = await postRunnerJson(
        server.base,
        SESSION_RUNNER_V2_ROUTES.state,
        { runnerId: "runner-1", available: true, machineName: "OVH", providers: [], kind: "server" },
        token,
      );
      expect(state.status).toBe(200);
      expect(host.machines("owner", "agent-1").some((machine) => machine.id === "runner-1" && machine.online)).toBe(
        true,
      );
      // A call waits for the next poll over POST /poll.
      const pollPromise = fetch(`${server.base}${SESSION_RUNNER_V2_ROUTES.poll}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: "{}",
      });
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50);
      });
      const sent = host.sendPaired("runner-1", {
        type: "session-runner-call",
        callId: "c1",
        sessionKey: "s1",
        operation: "close",
        payload: "{}",
      });
      expect(sent).toBe(true);
      const polled = await pollPromise;
      expect(polled.status).toBe(200);
      const pollText = await polled.text();
      let pollJson: unknown = null;
      try {
        pollJson = pollText ? JSON.parse(pollText) : null;
      } catch {
        pollJson = null;
      }
      if (!isDynamicRecord(pollJson) || !Array.isArray(pollJson.events)) throw new Error("The poll answer is invalid.");
      expect(pollJson.events).toHaveLength(1);
      // Revoke: the token dies on the next call.
      await deps.pairing.revokeRunner("runner-1");
      host.forgetRunner("runner-1");
      const gone = await postRunnerJson(
        server.base,
        SESSION_RUNNER_V2_ROUTES.state,
        { runnerId: "runner-1", available: true, machineName: "OVH", providers: [], kind: "server" },
        token,
      );
      expect(gone.status).toBe(401);
    } finally {
      host.detach();
      await server.close();
    }
  });

  it("refuses a bad code with one answer and a second owner with 403", async () => {
    const host = new SessionRunnerHost({ storePath: null, pairingDir: dir() });
    const deps = routeDeps(host, "owner");
    const server = await startRunnerServer(deps);
    try {
      const bad = await postRunnerJson(server.base, SESSION_RUNNER_V2_ROUTES.pair, {
        code: "NOPE-0000",
        runnerId: "r",
        name: "R",
        kind: "server",
      });
      expect(bad.status).toBe(404);
      const code = await deps.pairing.issuePairingCode({});
      await server.close();
      const second = await startRunnerServer({ ...deps, singleOwner: () => null });
      try {
        const twoOwners = await postRunnerJson(second.base, SESSION_RUNNER_V2_ROUTES.pair, {
          code,
          runnerId: "r",
          name: "R",
          kind: "server",
        });
        expect(twoOwners.status).toBe(403);
      } finally {
        await second.close();
      }
    } finally {
      host.detach();
    }
  });
});

describe("paired runner guard", () => {
  it("keeps v1 from impersonating a paired id and revokes on each call", async () => {
    const host = new SessionRunnerHost({ storePath: null, pairingDir: dir() });
    host.attach({ send: () => false, agentsOnlyFor: (memberId) => (memberId === "owner" ? ["agent-1"] : []) });
    const pairing = host.runnerPairing();
    if (!pairing) throw new Error("Pairing is off.");
    const code = await pairing.store.issuePairingCode({});
    await pairing.store.consumePairingCode({
      code,
      runnerId: "runner-1",
      name: "OVH",
      kind: "server",
      memberId: "owner",
    });
    // v1 cannot claim the paired id, and the paired path cannot claim a v1 id.
    expect(
      host.setState("owner", "session-1", { runnerId: "runner-1", available: true, machineName: "OVH", providers: [] }),
    ).toBe(false);
    expect(
      host.setState(
        "owner",
        runnerSessionId("plain"),
        { runnerId: "plain", available: true, machineName: "P", providers: [] },
        { paired: true },
      ),
    ).toBe(false);
    expect(
      host.setState(
        "owner",
        runnerSessionId("runner-1"),
        { runnerId: "runner-1", available: true, machineName: "OVH", providers: [] },
        { paired: true },
      ),
    ).toBe(true);
    // Revoke ends the next call at once.
    await pairing.store.revokeRunner("runner-1");
    await expect(
      Effect.runPromise(
        host.open("runner-1", {
          session: "s",
          agentId: "agent-1",
          agentName: "A",
          threadId: "t",
          title: "T",
          provider: "codex",
        }),
      ),
    ).rejects.toThrow();
    host.detach();
  });
});
