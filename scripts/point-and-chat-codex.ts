// The provider of `scripts/linux-point-and-chat-e2e.ts`: a fake Codex app-server with the methods that the
// agent service calls. It writes the whole input of each turn to a log, with a copy of each picture, so
// the test reads exactly what the model gets. `OPENBOT_E2E_CODEX_LOG` is the folder of the log.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = `#!/usr/bin/env node
const { appendFileSync, copyFileSync, readFileSync, statSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { join } = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const OUT = process.env.OPENBOT_E2E_CODEX_LOG;
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
const ANSWER = ["I see the parts ", "that you picked. ", "The first one is ", "the window that you ", "asked about."];
let buffer = "";
let threads = 0;
let turns = 0;
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const seen = (item) => {
  if (item.type !== "localImage") return item;
  const bytes = readFileSync(item.path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  copyFileSync(item.path, join(OUT, sha256.slice(0, 16) + ".png"));
  return { ...item, bytes: statSync(item.path).size, sha256 };
};
const answer = (message) => {
  const params = message.params || {};
  switch (message.method) {
    case "initialize": return write({ id: message.id, result: {} });
    case "account/read": return write({ id: message.id, result: { account: { type: "chatgpt", email: "codex@example.com" } } });
    case "account/rateLimits/read": return write({ id: message.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: message.id, result: { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] } });
    case "plugin/list": return write({ id: message.id, result: { marketplaces: [] } });
    case "config/read": return write({ id: message.id, result: config });
    case "config/batchWrite": return write({ id: message.id, result: {} });
    case "thread/start": return write({ id: message.id, result: { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } } });
    case "thread/resume": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "thread/unsubscribe": return write({ id: message.id, result: { status: "Unsubscribed" } });
    case "thread/turns/list":
    case "thread/items/list": return write({ id: message.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "turn/start": {
      const { threadId } = params;
      const turnId = "turn-" + process.pid + "-" + (++turns);
      appendFileSync(join(OUT, "turns.jsonl"), JSON.stringify({ turnId, input: (params.input || []).map(seen) }) + "\\n");
      write({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      const itemId = "message-" + turnId;
      const next = (part) => {
        if (part < ANSWER.length) {
          write({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId, delta: ANSWER[part] } });
          return setTimeout(next, 150, part + 1);
        }
        const item = { type: "agentMessage", id: itemId, text: ANSWER.join(""), phase: "final_answer" };
        write({ method: "item/completed", params: { threadId, turnId, item } });
        write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      };
      return setTimeout(next, 900, 0);
    }
    case "turn/interrupt": {
      write({ id: message.id, result: {} });
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line) {
      const message = JSON.parse(line);
      if (message.method && message.id !== undefined) answer(message);
    }
    newline = buffer.indexOf("\\n");
  }
});
`;

export interface FakeCodex {
  /** The folder of `turns.jsonl` and the pictures. */
  log: string;
  /** For the process of the agent service. */
  environment: Record<string, string>;
}

/** Writes the provider to a new folder with a home of its own, so no real login is in reach. */
export function writeFakeCodex(folder: string): FakeCodex {
  const log = join(folder, "codex-log");
  const home = join(folder, "home");
  const path = join(folder, "codex");
  mkdirSync(log, { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(path, SOURCE);
  chmodSync(path, 0o755);
  return {
    log,
    environment: {
      HOME: home,
      CODEX_HOME: join(home, ".codex"),
      OPENBOT_CODEX_PATH: path,
      OPENBOT_E2E_CODEX_LOG: log,
    },
  };
}
