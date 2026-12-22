import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
  const answer = async (files: Record<string, string> = {}) => {
    const home = await mkdtemp(join(tmpdir(), "codex-home-"));
    const client = new RecordingCodex();
    const used: { home: string | undefined; files: string[]; signIn: string }[] = [];
    try {
      for (const [name, text] of Object.entries(files)) await writeFile(join(home, name), text);
      const text = await Effect.runPromise(
        generateGuestAnswer({
          codex: true,
          codexHome: home,
          model,
          prompt: "Prompt.",
          run: (codexHome, generate) =>
            Effect.gen(function* () {
              const signIn = codexHome
                ? yield* Effect.promise(() => readFile(join(codexHome, "auth.json"), "utf8"))
                : "";
              const names = codexHome ? yield* Effect.promise(() => readdir(codexHome)) : [];
              used.push({ home: codexHome, files: names, signIn });
              return yield* generate(client, () => false);
            }),
        }),
      );
      return { text, client, used };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };

  it("answers from a clean home, without skill, app, path or permission text", async () => {
    const { text, client, used } = await answer();
    expect(text).toBe("");
    expect(used).toEqual([{ home: undefined, files: [], signIn: "" }]);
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

  it.each(["AGENTS.md", "AGENTS.override.md"])("runs in an empty home with the sign-in only for %s", async (file) => {
    const signIn = JSON.stringify({ tokens: { access_token: "access", refresh_token: "refresh" } });
    const { text, used } = await answer({ [file]: "My private rules.", "auth.json": signIn, "config.toml": "" });
    expect(text).toBe("");
    expect(used[0]?.files).toEqual(["auth.json"]);
    // A refresh from the copy would sign the real home out.
    expect(JSON.parse(used[0]?.signIn ?? "")).toEqual({ tokens: { access_token: "access", refresh_token: "" } });
    await expect(access(used[0]?.home ?? "")).rejects.toThrow();
  });

  it("gives none when the home has instructions and no sign-in file", async () => {
    const { text, client } = await answer({ "AGENTS.md": "My private rules." });
    expect(text).toBeNull();
    expect(client.sent.size).toBe(0);
  });
});
