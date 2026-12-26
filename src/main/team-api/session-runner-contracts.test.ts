// @vitest-environment node

import { isAgentSessionPlacements, isSessionMachines, isSessionPlacementResult } from "@pokebots/contracts/ipc";
import { AGENT_THREAD_PLACEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import {
  SESSION_RUNNER_CAPABILITY,
  SESSION_RUNNER_PAYLOAD_MAX_LENGTH,
  sessionRunnerCallEvent,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { describe, expect, it } from "vitest";
import { sessionPlacementServed } from "./route-session-runner";

describe("session runner IPC guards", () => {
  it("checks SessionMachines", () => {
    const machine = { id: "home", name: "Home", kind: "home", online: true };
    expect(isSessionMachines({ agentId: "a", machines: [machine] })).toBe(true);
    expect(isSessionMachines({ agentId: "a", machines: [] })).toBe(true);
    expect(isSessionMachines({ agentId: "a", machines: [{ ...machine, kind: "cloud" }] })).toBe(false);
    expect(isSessionMachines({ agentId: "a", machines: [{ ...machine, online: "yes" }] })).toBe(false);
    expect(isSessionMachines({ agentId: "a", machines: {} })).toBe(false);
    expect(isSessionMachines({ machines: [] })).toBe(false);
    expect(isSessionMachines(null)).toBe(false);
  });

  it("checks AgentSessionPlacements", () => {
    const threads = [{ taskId: "t", runOn: "r" }];
    expect(isAgentSessionPlacements({ agentId: "a", chat: null, threads })).toBe(true);
    expect(isAgentSessionPlacements({ agentId: "a", chat: "r", threads: [] })).toBe(true);
    expect(isAgentSessionPlacements({ agentId: "a", chat: 1, threads })).toBe(false);
    expect(isAgentSessionPlacements({ agentId: "a", chat: null, threads, autoTaskIds: ["t"] })).toBe(true);
    expect(isAgentSessionPlacements({ agentId: "a", chat: null, threads, autoTaskIds: [null] })).toBe(false);
    expect(isAgentSessionPlacements({ agentId: "a", threads })).toBe(false);
    expect(isAgentSessionPlacements({ agentId: "a", chat: null, threads: [{ taskId: "t", runOn: null }] })).toBe(false);
    expect(isAgentSessionPlacements({ agentId: "a", chat: null, threads: "x" })).toBe(false);
  });

  it("checks SessionPlacementResult", () => {
    for (const work of ["moved", "not-git", "no-remote", "failed", "none"]) {
      expect(isSessionPlacementResult({ work, branch: null })).toBe(true);
      expect(isSessionPlacementResult({ work, branch: "b" })).toBe(true);
    }
    expect(isSessionPlacementResult({ work: "lost", branch: null })).toBe(false);
    expect(isSessionPlacementResult({ work: "moved" })).toBe(false);
    expect(isSessionPlacementResult({ work: "moved", branch: 1 })).toBe(false);
    expect(isSessionPlacementResult(undefined)).toBe(false);
  });
});

describe("sessionRunnerCallEvent", () => {
  const event = { type: "session-runner-call", callId: "c1", sessionKey: "s1", operation: "request", payload: "{}" };

  it("accepts a valid event and keeps only its fields", () => {
    expect(sessionRunnerCallEvent({ ...event, extra: 1 })).toEqual(event);
  });

  it("returns null for any other event or value", () => {
    expect(sessionRunnerCallEvent({ ...event, type: "other" })).toBeNull();
    expect(sessionRunnerCallEvent(null)).toBeNull();
    expect(sessionRunnerCallEvent("x")).toBeNull();
  });

  it("throws on a malformed call", () => {
    const bad = [
      { operation: "reboot" },
      { operation: undefined },
      { callId: undefined },
      { callId: "" },
      { callId: "c".repeat(129) },
      { sessionKey: "" },
      { payload: 1 },
      { payload: "x".repeat(SESSION_RUNNER_PAYLOAD_MAX_LENGTH + 1) },
    ];
    for (const change of bad) {
      expect(() => sessionRunnerCallEvent({ ...event, ...change })).toThrow("Invalid session runner call.");
    }
  });

  it("accepts the largest payload and every known operation", () => {
    const payload = "x".repeat(SESSION_RUNNER_PAYLOAD_MAX_LENGTH);
    expect(sessionRunnerCallEvent({ ...event, payload })?.payload).toHaveLength(payload.length);
    for (const operation of [
      "open",
      "notify",
      "respond",
      "respond-error",
      "release",
      "work-steps",
      "close",
      "work-push",
      "work-fetch",
    ]) {
      expect(sessionRunnerCallEvent({ ...event, operation })?.operation).toBe(operation);
    }
  });
});

describe("sessionPlacementServed", () => {
  const runners = {};
  const tasks = {};
  it("serves session-runner-v1 only with the runner host", () => {
    expect(sessionPlacementServed(SESSION_RUNNER_CAPABILITY, { sessionRunners: runners })).toBe(true);
    expect(sessionPlacementServed(SESSION_RUNNER_CAPABILITY, { agentTasks: tasks })).toBe(false);
  });

  it("serves agent-thread-placement-v1 only with the runner host and the tasks", () => {
    expect(
      sessionPlacementServed(AGENT_THREAD_PLACEMENT_CAPABILITY, { sessionRunners: runners, agentTasks: tasks }),
    ).toBe(true);
    expect(sessionPlacementServed(AGENT_THREAD_PLACEMENT_CAPABILITY, { sessionRunners: runners })).toBe(false);
    expect(sessionPlacementServed(AGENT_THREAD_PLACEMENT_CAPABILITY, { agentTasks: tasks })).toBe(false);
  });

  it("has no answer for another capability", () => {
    expect(sessionPlacementServed("agent-tasks-v1", { sessionRunners: runners, agentTasks: tasks })).toBeNull();
  });
});
