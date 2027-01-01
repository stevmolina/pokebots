/**
 * The fake CLI of OpenCode for the runner E2E files: `opencode acp` with a permission request, a
 * question, steering, and the tools of the app over the MCP servers of the session. It runs the same
 * steps as the fake Codex.
 */
import { READ_SCRIPT, SIDE_EFFECT } from "./runner-fake-claude";

export const OPENCODE_MODEL = "opencode/fake-free";
export const FAKE_OPENCODE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("2.3.0\\n");
  process.exit(0);
}
if (!process.argv.includes("acp")) process.exit(0);
const folder = path.dirname(process.env.FAKE_OPENCODE_LOG);
const log = (entry) => fs.appendFileSync(process.env.FAKE_OPENCODE_LOG, JSON.stringify({ pid: process.pid, parent: process.ppid, ...entry }) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const script = ${READ_SCRIPT};
const sideEffect = ${SIDE_EFFECT};
const gate = (name) => new Promise((done) => {
  const look = () => fs.existsSync(path.join(folder, "gate-" + name)) ? done() : setTimeout(look, 10);
  look();
});
const replies = new Map();
const sessions = new Map();
const open = new Map();
const steers = new Map();
let requests = 0;
let turns = 0;
let count = 0;
const ask = (method, params) => new Promise((done) => {
  const id = "agent-" + (++requests);
  replies.set(id, done);
  write({ id, method, params });
});
const update = (sessionId, value) => write({ method: "session/update", params: { sessionId, update: value } });
let rpc = 0;
// One request of the streamable HTTP transport, which answers with JSON or with one event.
const mcp = async (server, method, params) => {
  const headers = Object.fromEntries(server.headers.map((header) => [header.name, header.value]));
  const response = await fetch(server.url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method, params }),
  });
  const text = await response.text();
  const data = text.split("\\n").find((line) => line.startsWith("data:"));
  return JSON.parse(data ? data.slice(5) : text);
};
const callTool = async (sessionId, tool, input) => {
  const server = sessions.get(sessionId).find((each) => each.name === "pokebots");
  const reply = await mcp(server, "tools/call", { name: "tool_call", arguments: { name: "openbot_browser." + tool, arguments: input } });
  const result = reply.result || {};
  return { success: result.isError !== true, contentItems: (result.content || []).map((part) => ({ text: part.text })) };
};
const usage = { totalTokens: 1200, inputTokens: 1000, outputTokens: 200, cachedReadTokens: 400 };
async function turn(request) {
  const sessionId = request.params.sessionId;
  const text = (request.params.prompt || []).map((part) => part.text || "").join("\\n");
  const own = text.replace(/^[\\s\\S]*<\\/openbot-developer-instructions>/, "").trim();
  const turnId = "turn-" + process.pid + "-" + (++turns);
  const messageId = "answer-" + turnId;
  open.set(sessionId, request);
  log({ turn: turnId, text: own });
  const delta = (value) => update(sessionId, { sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text: value } });
  for (const [step, value, args] of script(text)) {
    if (!open.has(sessionId)) return;
    if (sideEffect(step, value)) continue;
    if (step === "delta") delta(value);
    else if (step === "gate") {
      log({ waits: value });
      await gate(value);
    } else if (step === "tool" || step === "call") {
      const reply = await callTool(sessionId, step === "tool" ? "click" : value, step === "tool" ? { tabId: value } : args);
      log({ toolResult: value, result: reply });
    } else if (step === "question") {
      const reply = await ask("elicitation/create", { sessionId, mode: "form", message: "Which color?", requestedSchema: { type: "object", properties: { color: { type: "string", title: "Which color?", enum: ["Red", "Blue"] } } } });
      log({ answered: JSON.stringify(reply.result) });
    } else if (step === "approval") {
      const toolCallId = "command-" + turnId;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "true", kind: "execute", status: "pending", rawInput: { command: "true" } });
      const reply = await ask("session/request_permission", { sessionId, toolCall: { toolCallId, title: "true", kind: "execute", rawInput: { command: "true" } }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "reject", name: "Reject", kind: "reject_once" }] });
      log({ decision: reply.result && reply.result.outcome.optionId === "allow" ? "accept" : "reject" });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    } else if (step === "steers") {
      for (const steer of steers.get(sessionId) || []) delta("[" + steer + "]");
    }
  }
  if (!open.delete(sessionId)) return;
  write({ id: request.id, result: { stopReason: "end_turn", usage } });
  log({ completed: turnId });
}
const models = { availableModels: [{ modelId: ${JSON.stringify(OPENCODE_MODEL)}, name: "Fake Free" }], currentModelId: ${JSON.stringify(OPENCODE_MODEL)} };
const answer = (message) => {
  const params = message.params || {};
  const reply = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "initialize": return reply({ protocolVersion: 1, agentInfo: { name: "OpenCode", version: "2.3.0" }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, sessionCapabilities: { close: {}, resume: {}, list: {} } }, authMethods: [], _meta: { steering: { supported: true } } });
    case "session/new": {
      const sessionId = "ses-" + process.pid + "-" + (++count);
      sessions.set(sessionId, params.mcpServers || []);
      // The names and the environment prove what the CLI got.
      log({ start: true, names: Object.keys(process.env).sort() });
      return reply({ sessionId, models });
    }
    case "session/resume":
    case "session/load":
      sessions.set(params.sessionId, params.mcpServers || []);
      return reply({ models });
    case "session/list": return reply({ sessions: [] });
    case "session/prompt": return void turn(message);
    case "_session/steering": {
      const sessionId = params.sessionId;
      const own = (params.prompt || []).map((part) => part.text || "").join("").replace(/^[\\s\\S]*<\\/openbot-developer-instructions>/, "")
        .replace(/<openbot_steer>[\\s\\S]*<\\/openbot_steer>/, "").trim();
      if (!open.has(sessionId)) return reply({ outcome: "promptRequired", reason: "noRunningTurn" });
      log({ steer: own });
      steers.set(sessionId, [...(steers.get(sessionId) || []), own]);
      return reply({ outcome: "injected" });
    }
    default: return reply({});
  }
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!message.method) return replies.get(message.id)?.(message);
  if (message.id !== undefined) return answer(message);
  if (message.method !== "session/cancel") return;
  const request = open.get(message.params.sessionId);
  if (!request) return;
  open.delete(message.params.sessionId);
  log({ interrupted: message.params.sessionId });
  write({ id: request.id, result: { stopReason: "cancelled" } });
}).on("close", () => process.exit(0));
`;
