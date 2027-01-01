/**
 * The fake CLI of Claude and the turn scripts that both runner E2E files give their fake CLIs.
 */
import { defaultProviderModel } from "@pokebots/contracts/ipc";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";

export const CLAUDE_MODEL = defaultProviderModel("claude");

/**
 * A message with `run:<base64url>` holds the script of its turn: a list of steps. A gate is a file
 * that the test writes. Each other message gets one short answer. Base64 keeps the script whole where
 * the app puts a message inside other text, as for a channel.
 */
export const READ_SCRIPT = `(text) => {
  const found = [...text.matchAll(/run:([A-Za-z0-9_-]+)/g)].at(-1);
  return found ? JSON.parse(Buffer.from(found[1], "base64url").toString()) : [["delta", "ok"]];
}`;

/**
 * What a turn does outside the app, in the process of the CLI: `effect` adds one line to `effects.log`,
 * and `job` starts a shell command that the CLI leaves behind, in a session of its own. The job ends at
 * its gate. Both show what an update repeats or kills.
 */
export const SIDE_EFFECT = `(step, name) => {
  if (step === "effect") fs.appendFileSync(path.join(folder, "effects.log"), name + "\\n");
  else if (step === "job") {
    const command = 'echo "start $1" >>jobs.log; until [ -e "gate-$1" ]; do sleep 0.1; done; echo "end $1" >>jobs.log';
    require("node:child_process").spawn("bash", ["-c", command, "detached-job", name], { cwd: folder, detached: true, stdio: "ignore" }).unref();
  } else return false;
  return true;
}`;

/**
 * The stand-in for the Claude CLI: the stream-json protocol of the SDK, with the tools of the app
 * over `mcp_message` and a question over `can_use_tool`. It runs the same steps as the fake Codex.
 */
export const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("2.1.322 (Claude Code)\\n");
  process.exit(0);
}
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "claude@example.com" }) + "\\n");
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const folder = path.dirname(process.env.FAKE_CLAUDE_LOG);
const log = (entry) => fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify({ session_id: sessionId, uuid: randomUUID(), ...message }) + "\\n");
const script = ${READ_SCRIPT};
const sideEffect = ${SIDE_EFFECT};
if (option("--input-format")) log({ start: true, parent: process.ppid, names: Object.keys(process.env).sort(), secrets: [!!process.env.RUNNER_E2E_SECRET, process.env.RUNNER_E2E_PROVIDER ? process.env.RUNNER_E2E_VARIANT : null] });
const gate = (name) => new Promise((done) => {
  const look = () => fs.existsSync(path.join(folder, "gate-" + name)) ? done() : setTimeout(look, 10);
  look();
});
const replies = new Map();
let requests = 0;
const ask = (request) => new Promise((done) => {
  const id = "request-" + (++requests);
  replies.set(id, done);
  write({ type: "control_request", request_id: id, request });
});
let rpc = 0;
const connected = new Set();
const mcp = async (server, method, params, id) => {
  const response = await ask({ subtype: "mcp_message", server_name: server, message: { jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params } });
  return response.response && response.response.mcp_response;
};
const callTool = async (tool, input) => {
  // Claude gets most browser tools through the call tool of the app's own server.
  const server = "pokebots";
  if (!connected.has(server)) {
    connected.add(server);
    await mcp(server, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } }, ++rpc);
    void mcp(server, "notifications/initialized", {});
  }
  const reply = await mcp(server, "tools/call", { name: "tool_call", arguments: { name: "openbot_browser." + tool, arguments: input } }, ++rpc);
  const result = (reply && reply.result) || {};
  return { success: result.isError !== true, contentItems: (result.content || []).map((part) => ({ text: part.text })) };
};
const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 400, cache_creation_input_tokens: 0 };
let spent = 0;
let turns = 0;
const assistant = (id, text) => write({ type: "assistant", parent_tool_use_id: null, message: { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text }], stop_reason: null, usage } });
const stream = (event) => write({ type: "stream_event", parent_tool_use_id: null, event });
const finish = (extra) => {
  spent += 1;
  write({ type: "result", subtype: "success", is_error: false, result: "", duration_ms: 1, duration_api_ms: 1, num_turns: 1, permission_denials: [], usage, total_cost_usd: 0.01 * spent,
    modelUsage: { [${JSON.stringify(CLAUDE_MODEL)}]: { inputTokens: 1000 * spent, outputTokens: 200 * spent, cacheReadInputTokens: 400 * spent, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0.01 * spent, contextWindow: 200000, maxOutputTokens: 8000 } }, ...extra });
};
const begin = () => {
  const message = "msg_" + randomUUID();
  let answer = "";
  stream({ type: "message_start", message: { id: message } });
  stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  return {
    delta(value) {
      answer += value;
      stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } });
    },
    end() {
      assistant(message, answer);
      finish();
    },
  };
};
const live = { task_id: "agent-a", run_id: "run-1", task_type: "local_agent", subagent_type: "explorer", description: "Probe worker" };
let current = null;
async function turn(text) {
  const turnId = "turn-" + process.pid + "-" + (++turns);
  const running = { steers: [], stopped: false };
  current = running;
  log({ turn: turnId, method: "turn/start", text });
  const out = begin();
  let background = null;
  for (const [step, value, args] of script(text)) {
    if (running.stopped) return;
    if (sideEffect(step, value)) continue;
    if (step === "delta") out.delta(value);
    else if (step === "gate") {
      log({ waits: value });
      await gate(value);
    } else if (step === "tool" || step === "call") {
      log({ toolResult: value, result: await callTool(step === "tool" ? "click" : value, step === "tool" ? { tabId: value } : args) });
    } else if (step === "question") {
      const reply = await ask({ subtype: "can_use_tool", tool_name: "AskUserQuestion", tool_use_id: "toolu_" + turnId, input: { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "Red." }, { label: "Blue", description: "Blue." }] }] } });
      log({ answered: JSON.stringify(reply.response) });
    } else if (step === "echo-steers") running.echo = out.delta;
    else if (step === "crash") await new Promise(() => process.stderr.write("fatal: the fake Claude crashes\\n", () => process.exit(3)));
    else if (step === "environment") out.delta("environment " + process.env.RUNNER_E2E_VARIANT);
    else if (step === "steers") {
      for (const steer of running.steers) out.delta("[" + steer + "]");
    } else if (step === "background") {
      background = value;
      write({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_agent", type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "tool_use", id: "call-agent", name: "Agent", input: { description: "Probe worker", prompt: "Probe", subagent_type: "explorer", run_in_background: true } }], stop_reason: null, usage } });
      write({ type: "system", subtype: "background_tasks_changed", tasks: [live] });
      write({ type: "system", subtype: "task_started", task_id: "agent-a", run_id: "run-1", tool_use_id: "call-agent", description: "Probe worker", subagent_type: "explorer", is_backgrounded: true, spawn_depth: 1, task_type: "local_agent", prompt: "Probe" });
      write({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "call-agent", content: "result" }] }, tool_use_result: { isAsync: true, status: "async_launched", agentId: "agent-a", description: "Probe worker" } });
    }
  }
  if (running.stopped) return;
  out.end();
  current = null;
  log({ completed: turnId });
  if (!background) return;
  log({ waits: background });
  await gate(background);
  write({ type: "system", subtype: "task_updated", task_id: "agent-a", run_id: "run-1", patch: { status: "completed" } });
  write({ type: "system", subtype: "task_notification", task_id: "agent-a", run_id: "run-1", tool_use_id: "call-agent", status: "completed", summary: "Done.", output_file: "" });
  write({ type: "system", subtype: "background_tasks_changed", tasks: [] });
  const own = begin();
  own.delta("the subagent ended");
  own.end();
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_response") return replies.get(message.response.request_id)?.(message.response);
  if (message.type === "control_request") {
    const response = message.request.subtype === "initialize" ? { commands: [], models: [{ value: ${JSON.stringify(CLAUDE_MODEL)}, displayName: "Claude", description: "Claude." }], account: {} } : {};
    write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
    if (message.request.subtype !== "interrupt" || !current) return;
    log({ interrupted: "claude" });
    current.stopped = true;
    current = null;
    return finish({ terminal_reason: "aborted_streaming" });
  }
  if (message.type !== "user") return;
  const content = message.message.content;
  const text = typeof content === "string" ? content : content.map((part) => part.text || "").join("\\n");
  if (current) {
    current.echo?.(" steered");
    current.steers.push(text.split("\\n").filter(Boolean).at(-1));
    return log({ steer: text });
  }
  void turn(text);
}).on("close", () => process.exit(0));
`;

export type Step =
  | ["delta" | "gate" | "tool" | "background" | "effect" | "job", string]
  | ["call", string, DynamicRecord]
  | ["approval" | "steers" | "question" | "stray" | "echo-steers" | "crash" | "environment"];
export const run = (...steps: Step[]) => `run:${Buffer.from(JSON.stringify(steps)).toString("base64url")}`;
