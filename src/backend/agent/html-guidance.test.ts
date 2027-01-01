import { type AgentSummary, DEFAULT_AGENT_DEFAULTS } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import { developerInstructions } from "./developer-instructions";
import { toolGuidance } from "./tool-guidance";

const SAMPLE_AGENT: AgentSummary = {
  id: "agent-test",
  name: "Planner",
  title: "Release planner",
  description: "Summarizes plans and release schedules.",
  notifications: true,
  provider: "claude",
  model: "claude-sonnet-4-6",
  reasoningEffort: "medium",
  threadId: "thread-1",
  workspacePath: "/tmp/agent-test",
  preview: "",
  updatedAt: "2026-12-16T00:00:00.000Z",
  avatarSeed: "planner",
  avatarHue: null,
  avatarUrl: null,
};

describe("shared inline HTML bot guidance", () => {
  it("guides agents to prefer fenced inline HTML for visual reports while keeping ordinary replies plain text", () => {
    const prompt = developerInstructions(SAMPLE_AGENT, "/tmp/shared", [], "/tmp/auto", DEFAULT_AGENT_DEFAULTS);
    expect(prompt).toContain(
      "Prefer fenced html for visual summaries, dashboards, timelines, mockups, and structured reports when helpful; keep ordinary replies plain text",
    );
    expect(prompt).toContain("static inline CSS/SVG/data: URLs, no scripts/network");
  });

  it("includes matching inline HTML preference in html_render tool guidance", () => {
    const guidance = toolGuidance("pokebots", "html_render").join("\n");
    expect(guidance).toContain(
      "Prefer fenced ```html for visual summaries, dashboards, timelines, mockups, and structured reports when helpful; use plain text for ordinary replies.",
    );
    expect(guidance).toContain("frameless inline ```html");
  });
});
