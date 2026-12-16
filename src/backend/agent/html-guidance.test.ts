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
      "Prefer a fenced html block for visual summaries, dashboards, timelines, mockups, and structured reports when visual layout helps; keep ordinary replies as plain text.",
    );
    expect(prompt).toContain("inline CSS, inline SVG, and data: URLs, with no scripts or network loads");
  });

  it("includes matching inline HTML preference in html_render tool guidance", () => {
    const guidance = toolGuidance("openbot", "html_render").join("\n");
    expect(guidance).toContain(
      "Prefer a fenced ```html block for visual summaries, dashboards, timelines, mockups, and structured reports when visual layout helps, and keep ordinary replies as plain text.",
    );
    expect(guidance).toContain("renders inline directly without an outer frame");
  });
});
