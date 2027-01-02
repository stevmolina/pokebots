// @vitest-environment node

import { describe, expect, it } from "vitest";
import { parseStartAgentTask, parseUpdateSessionPlacement } from "./agent-inputs";

describe("session placement payloads from the renderer", () => {
  it("accepts the agent's own chat and a side thread", () => {
    expect(parseUpdateSessionPlacement({ agentId: "a1", taskId: null, runOn: "runner-1" })).toEqual({
      agentId: "a1",
      taskId: null,
      runOn: "runner-1",
    });
    expect(parseUpdateSessionPlacement({ agentId: "a1", taskId: "t1", runOn: "runner_2" })).toEqual({
      agentId: "a1",
      taskId: "t1",
      runOn: "runner_2",
    });
  });

  it("reads a null runOn as the home server", () => {
    expect(parseUpdateSessionPlacement({ agentId: "a1", taskId: "t1", runOn: null }).runOn).toBeNull();
  });

  it("refuses a bad agent id or task id", () => {
    for (const agentId of [undefined, "", 1, null, {}]) {
      expect(() => parseUpdateSessionPlacement({ agentId, taskId: null, runOn: null })).toThrow();
    }
    for (const taskId of [undefined, "", 1, {}, false]) {
      expect(() => parseUpdateSessionPlacement({ agentId: "a1", taskId, runOn: null })).toThrow();
    }
    expect(() => parseUpdateSessionPlacement(null)).toThrow();
    expect(() => parseUpdateSessionPlacement("a1")).toThrow();
  });

  it("refuses a runOn that is not a runner id", () => {
    const bad = ["../x", "", "a b", "a/b", "x".repeat(129), 1, undefined, {}, ["r"]];
    for (const runOn of bad) {
      expect(() => parseUpdateSessionPlacement({ agentId: "a1", taskId: null, runOn })).toThrow("Invalid machine.");
    }
    expect(parseUpdateSessionPlacement({ agentId: "a1", taskId: null, runOn: "x".repeat(128) }).runOn).toHaveLength(
      128,
    );
  });
});

describe("starting a side thread with a machine", () => {
  const base = { agentId: "a1", text: "hello" };

  it("accepts Auto only for the first message", () => {
    expect(parseStartAgentTask({ ...base, runOn: ":auto:" }).runOn).toBe(":auto:");
    expect(() => parseUpdateSessionPlacement({ agentId: "a1", taskId: "t", runOn: ":auto:" })).toThrow();
  });

  it("keeps a valid runOn", () => {
    expect(parseStartAgentTask({ ...base, runOn: "runner-1" }).runOn).toBe("runner-1");
  });

  it("distinguishes no machine choice from an explicit home choice", () => {
    expect(parseStartAgentTask(base)).not.toHaveProperty("runOn");
    expect(parseStartAgentTask({ ...base, runOn: null })).toHaveProperty("runOn", null);
  });

  it("refuses a runOn that is not a runner id", () => {
    for (const runOn of ["../x", "", "x".repeat(129), 5]) {
      expect(() => parseStartAgentTask({ ...base, runOn })).toThrow("Invalid machine.");
    }
  });
});
