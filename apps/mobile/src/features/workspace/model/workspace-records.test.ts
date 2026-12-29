import { pendingRuntimeUpdateBody } from "@pokebots/contracts/team-protocol/agent-pending-runtime-v1";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/format-updated-at", () => ({ formatUpdatedAt: () => "just now" }));

import { decodeAgent, projectAgent, remoteAgentOf } from "./workspace-records";

const BASE_WIRE_AGENT = {
  id: "agent-1",
  name: "Gloss",
  title: "Reader",
  description: "AI reader",
  preview: "",
  updatedAt: "2026-12-29T15:00:00Z",
  provider: "codex" as const,
  model: "gpt-6.2-sol",
  reasoningEffort: "high" as const,
  avatarSeed: "gloss",
  avatarHue: null,
  avatarUrl: null,
  notifications: true,
  threadId: "thread-1",
  workspacePath: "/tmp/gloss",
};

describe("agent pendingRuntime decoding and projection", () => {
  it("decodes and projects a valid pendingRuntime with optional account id", () => {
    const decoded = decodeAgent({
      ...BASE_WIRE_AGENT,
      pendingRuntime: {
        provider: "antigravity",
        model: "gemini-4-neon",
        reasoningEffort: "medium",
        providerAccountId: "a0123456789abcdef",
      },
    });
    expect(decoded.pendingRuntime).toEqual({
      provider: "antigravity",
      model: "gemini-4-neon",
      reasoningEffort: "medium",
      providerAccountId: "a0123456789abcdef",
    });

    const projected = projectAgent("server-1", decoded, null);
    expect(projected.pendingRuntime).toEqual(decoded.pendingRuntime);
  });

  it("drops malformed pendingRuntime without failing the agent list", () => {
    const decoded = decodeAgent({
      ...BASE_WIRE_AGENT,
      pendingRuntime: { provider: 123, model: null },
    });
    expect(decoded.pendingRuntime).toBeUndefined();
  });

  it("preserves pendingRuntime on agents-changed event summaries", () => {
    const pendingRuntime = {
      provider: "claude" as const,
      model: "opus-5-5",
      reasoningEffort: "high" as const,
    };
    const remote = remoteAgentOf({
      ...BASE_WIRE_AGENT,
      pendingRuntime,
    });
    expect(remote.pendingRuntime).toEqual(pendingRuntime);
  });
});

describe("pendingRuntimeUpdateBody routing", () => {
  it("routes runtime-only updates and maps null account to default", () => {
    expect(
      pendingRuntimeUpdateBody({
        agentId: "agent-1",
        provider: "antigravity",
        model: "gemini-4-neon",
        reasoningEffort: "high",
        providerAccountId: null,
      }),
    ).toEqual({
      agentId: "agent-1",
      provider: "antigravity",
      model: "gemini-4-neon",
      reasoningEffort: "high",
      providerAccountId: "default",
    });
  });

  it("returns null when profile fields are mixed with runtime fields", () => {
    expect(
      pendingRuntimeUpdateBody({
        agentId: "agent-1",
        name: "Renamed",
        provider: "antigravity",
        model: "gemini-4-neon",
      }),
    ).toBeNull();
  });
});
