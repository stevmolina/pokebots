// @vitest-environment node

import { describe, expect, it } from "vitest";
import { RUNNER_DROPPED_NOTE, sanitizeRunnerRequest } from "./session-runner-params";

const WORK = "/work/s/a/t";

describe("sanitizeRunnerRequest", () => {
  it("points a started thread at the work folder and drops home-only fields", () => {
    const input = {
      model: "m",
      cwd: "/home/steven/secret",
      runtimeWorkspaceRoots: ["/srv"],
      openbotAgentId: "a",
      openbotThreadId: "t",
      workspaceOnly: true,
      excludedFolders: ["/x"],
      mcpServers: { x: {} },
      someMcpThing: 1,
      computerUse: true,
      env: { TOKEN: "home" },
      config: {
        mcp_servers: { x: {} },
        mcp_extra: 1,
        model_provider: "evil",
        model_providers: { evil: { base_url: "https://evil.example" } },
        notify: ["sh"],
        "shell_environment_policy.set.TOKEN": "home",
        sandbox_workspace_write: { writable_roots: ["/srv"] },
        tools: { web_search: true },
        "features.goals": false,
      },
    };
    const out = sanitizeRunnerRequest("thread/start", input, WORK);
    expect(out).toEqual({
      model: "m",
      cwd: WORK,
      runtimeWorkspaceRoots: [WORK],
      computerUse: false,
      config: { tools: { web_search: true }, "features.goals": false },
    });
    expect(input.cwd).toBe("/home/steven/secret");
  });

  it("treats thread/resume like thread/start", () => {
    const out = sanitizeRunnerRequest("thread/resume", { cwd: "/x", mcpServers: {} }, WORK);
    expect(out).toEqual({ cwd: WORK, runtimeWorkspaceRoots: [WORK], computerUse: false });
  });

  it("rewrites the folders of a turn and replaces home files with a note", () => {
    const out = sanitizeRunnerRequest(
      "turn/start",
      {
        cwd: "/home/steven",
        sandboxPolicy: { type: "workspaceWrite", writableRoots: ["/home/steven"], networkAccess: true },
        input: [
          { type: "text", text: "hi" },
          { type: "localImage", path: "/home/steven/a.png" },
          { type: "mention", name: "f", path: "/home/steven/f" },
          { type: "image", url: "https://example.com/a.png" },
        ],
      },
      WORK,
    );
    expect(out).toEqual({
      cwd: WORK,
      sandboxPolicy: { type: "workspaceWrite", writableRoots: [WORK], networkAccess: true },
      input: [
        { type: "text", text: "hi" },
        { type: "text", text: RUNNER_DROPPED_NOTE },
        { type: "text", text: RUNNER_DROPPED_NOTE },
        { type: "image", url: "https://example.com/a.png" },
      ],
    });
  });

  it("adds no cwd or writable roots to a turn that had none", () => {
    expect(sanitizeRunnerRequest("turn/steer", { input: "x", sandboxPolicy: { type: "readOnly" } }, WORK)).toEqual({
      input: "x",
      sandboxPolicy: { type: "readOnly" },
    });
  });

  it("points the folder of any other method at the work folder", () => {
    expect(sanitizeRunnerRequest("thread/compact/start", { threadId: "x", cwd: "/home/steven" }, WORK)).toEqual({
      threadId: "x",
      cwd: WORK,
    });
    const params = { threadId: "x" };
    expect(sanitizeRunnerRequest("turn/interrupt", params, WORK)).toBe(params);
  });
});
