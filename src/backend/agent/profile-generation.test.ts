import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentModelOption } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { AgentClient } from "../agent-client";
import type { AppServerNotification, AppServerRequest, ResponseDecoder } from "../protocol";
import { generateGuestAnswer } from "./guest-answer";
import { generateTextWithoutTools } from "./profile-generation";

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string];
}

/** A Codex with one MCP server in its config. It keeps what each request sends and finds in `cwd`. */
class RecordingCodex extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider = "codex";
  readonly running = true;
  readonly sent = new Map<string, unknown>();
  workspace: string[] | null = null;

  start(): void {}
  stop() {
    return Effect.void;
  }
  notify(): void {}
  respond(): void {}
  respondError(): void {}

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    this.sent.set(method, params);
    if (method === "thread/start" && isDynamicRecord(params)) this.workspace = readdirSync(String(params.cwd));
    if (method === "turn/start")
      queueMicrotask(() =>
        this.emit("notification", { method: "turn/completed", params: { turn: { status: "completed" } } }),
      );
    const replies = new Map<string, unknown>([
      ["config/read", { config: { mcp_servers: { mail: {} } } }],
      ["thread/start", { thread: { id: "thread-1" } }],
    ]);
    return Effect.sync(() => decoder(replies.get(method) ?? {}));
  }
}

const model: AgentModelOption = {
  provider: "codex",
  id: "gpt-5",
  name: "GPT-5",
  description: "",
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium"],
};

// A shared room answers another person with this turn, so it must give the model nothing of mine.
describe("a text turn without tools", () => {
  it("has no tool, no MCP server, no workspace, and only the prompt as input", async () => {
    const client = new RecordingCodex();
    await Effect.runPromise(generateTextWithoutTools(client, model, "The prompt of the room."));

    expect(client.sent.get("thread/start")).toMatchObject({
      dynamicTools: [],
      environments: [],
      runtimeWorkspaceRoots: [],
      sandbox: "read-only",
      approvalPolicy: "never",
      ephemeral: true,
      persistSession: false,
      config: { web_search: "disabled", mcp_servers: { mail: { enabled: false } } },
    });
    expect(client.workspace).toEqual([]);
    expect(client.sent.get("turn/start")).toMatchObject({
      input: [{ type: "text", text: "The prompt of the room." }],
    });
  });
});

describe("a guest answer of Codex", () => {
  const answer = async (file?: string) => {
    const home = await mkdtemp(join(tmpdir(), "codex-home-"));
    const client = new RecordingCodex();
    try {
      if (file) await writeFile(join(home, file), "My private rules.");
      const text = await Effect.runPromise(generateGuestAnswer(client, model, "Prompt.", () => false, home));
      return { text, client };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };

  it("answers from a clean home, without skill, app, path or permission text", async () => {
    const { text, client } = await answer();
    expect(text).toBe("");
    expect(client.sent.get("thread/start")).toMatchObject({
      config: {
        "skills.include_instructions": false,
        include_permissions_instructions: false,
        include_environment_context: false,
        include_collaboration_mode_instructions: false,
        include_apps_instructions: false,
      },
    });
  });

  it.each(["AGENTS.md", "AGENTS.override.md"])("gives none when the home holds %s", async (file) => {
    const { text, client } = await answer(file);
    expect(text).toBeNull();
    expect(client.sent.size).toBe(0);
  });
});
