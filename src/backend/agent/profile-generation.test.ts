import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import type { AgentModelOption } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { AgentClient } from "../agent-client";
import type { AppServerNotification, AppServerRequest, ResponseDecoder } from "../protocol";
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

// A shared room answers another person with this turn, so it must give the model nothing of mine.
describe("a text turn without tools", () => {
  it("has no tool, no MCP server, no workspace, and only the prompt as input", async () => {
    const client = new RecordingCodex();
    const model: AgentModelOption = {
      provider: "codex",
      id: "gpt-5",
      name: "GPT-5",
      description: "",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["medium"],
    };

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
