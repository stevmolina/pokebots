// Trust and discovery for MCP tools on runners the home trusts. The callback defaults to
// false (strict behavior), and only Claude and Codex sessions reach the home's tools; every
// other client keeps today's refusal. Search matches come back with names, strong matches with
// schemas, and tool answers are redacted like the failures already are.

import type { SessionRunnerOpened } from "@pokebots/contracts/team-protocol/session-runner-v1";
import { describe, expect, it } from "vitest";
import type { AgentClient } from "../agent-client";
import {
  type HomeMcpTool,
  homeMcpAgentId,
  matchHomeMcpTools,
  parseHomeMcpSearch,
  redactHomeMcpResult,
} from "./home-mcp";
import { RemoteSessionClient } from "./remote-session-client";

const opened: SessionRunnerOpened = {
  workFolder: "/tmp/work",
  contextCompaction: null,
  compactsItself: false,
  provisionalAnswers: false,
  turnContext: false,
  userInputNote: false,
};

function runner(provider: "claude" | "codex" | "antigravity" | "pi", canUseHomeMcp?: (agentId: string) => boolean) {
  return new RemoteSessionClient({
    provider,
    runnerId: "runner-1",
    opened,
    transport: {
      call: () => Promise.reject(new Error("no runner in this test")),
      post: () => {},
    },
    ...(canUseHomeMcp ? { canUseHomeMcp } : {}),
  });
}

const localClaude: Pick<AgentClient, "provider"> = { provider: "claude" };

const tools: HomeMcpTool[] = [
  {
    server: "Mail",
    tool: "send_mail",
    name: "Mail.send_mail",
    description: "Send an email message.",
    inputSchema: { type: "object" },
  },
  {
    server: "Mail",
    tool: "read_mail",
    name: "Mail.read_mail",
    description: "Read the inbox folder.",
    inputSchema: { type: "object" },
  },
  {
    server: "Calendar",
    tool: "list_events",
    name: "Calendar.list_events",
    description: "List upcoming events.",
    inputSchema: { type: "object" },
  },
];

describe("homeMcpAgentId", () => {
  it("denies a session that is not on a runner", () => {
    expect(homeMcpAgentId(localClaude, "agent-1")).toBeNull();
  });
  it("denies by default, so strict runners keep today's behavior", () => {
    expect(runner("claude").canUseHomeMcp("agent-1")).toBe(false);
    expect(homeMcpAgentId(runner("claude"), "agent-1")).toBeNull();
    expect(homeMcpAgentId(runner("codex"), "agent-1")).toBeNull();
  });
  it("allows Claude and Codex on a trusted runner, per agent", () => {
    const trusted = (agentId: string) => agentId === "agent-1";
    expect(homeMcpAgentId(runner("claude", trusted), "agent-1")).toBe("agent-1");
    expect(homeMcpAgentId(runner("codex", trusted), "agent-1")).toBe("agent-1");
    expect(homeMcpAgentId(runner("claude", trusted), "agent-2")).toBeNull();
  });
  it("denies other providers even when the runner is trusted", () => {
    const trusted = () => true;
    expect(homeMcpAgentId(runner("antigravity", trusted), "agent-1")).toBeNull();
    expect(homeMcpAgentId(runner("pi", trusted), "agent-1")).toBeNull();
  });
  it("denies when the agent is unknown or the callback throws", () => {
    const trusted = () => true;
    expect(homeMcpAgentId(runner("claude", trusted), null)).toBeNull();
    expect(
      homeMcpAgentId(
        runner("claude", () => {
          throw new Error("boom");
        }),
        "agent-1",
      ),
    ).toBeNull();
  });
});

describe("matchHomeMcpTools", () => {
  it("matches the exact tool name as strong", () => {
    const { strong, weak } = matchHomeMcpTools(["Mail.send_mail"], tools, 5);
    expect(strong.map((tool) => tool.name)).toEqual(["Mail.send_mail"]);
    expect(weak).toEqual([]);
  });
  it("matches every word of the tool as strong, and one shared word as weak", () => {
    const { strong, weak } = matchHomeMcpTools(["send mail"], tools, 5);
    expect(strong.map((tool) => tool.name)).toEqual(["Mail.send_mail"]);
    expect(weak.map((tool) => tool.name)).toEqual(["Mail.read_mail"]);
  });
  it("holds the limit, strong matches first", () => {
    const one = matchHomeMcpTools(["mail"], tools, 1);
    expect([...one.strong, ...one.weak]).toHaveLength(1);
    const { strong, weak } = matchHomeMcpTools(["send mail"], tools, 1);
    expect(strong.map((tool) => tool.name)).toEqual(["Mail.send_mail"]);
    expect(weak).toEqual([]);
  });
  it("finds nothing for an unrelated query", () => {
    expect(matchHomeMcpTools(["photosynthesis"], tools, 5)).toEqual({ strong: [], weak: [] });
  });
});

describe("parseHomeMcpSearch", () => {
  it("reads queries and the limit", () => {
    expect(parseHomeMcpSearch({ queries: ["mail"], limit: 3 })).toEqual({ queries: ["mail"], limit: 3 });
    expect(parseHomeMcpSearch({ query: "mail" })).toEqual({ queries: ["mail"], limit: 5 });
  });
  it("says null without a query, so discovery adds nothing", () => {
    expect(parseHomeMcpSearch({ limit: 3 })).toBeNull();
    expect(parseHomeMcpSearch(null)).toBeNull();
    expect(parseHomeMcpSearch({ queries: ["  "] })).toBeNull();
  });
});

describe("redactHomeMcpResult", () => {
  it("masks secrets in the text and keeps images and success", () => {
    const result = redactHomeMcpResult((text) => text.replaceAll("tok_abc", "•••"), {
      success: true,
      contentItems: [
        { type: "inputText", text: "key tok_abc ok" },
        { type: "inputImage", imageUrl: "data:image/png;base64,AAA" },
      ],
    });
    expect(result).toEqual({
      success: true,
      contentItems: [
        { type: "inputText", text: "key ••• ok" },
        { type: "inputImage", imageUrl: "data:image/png;base64,AAA" },
      ],
    });
  });
});
