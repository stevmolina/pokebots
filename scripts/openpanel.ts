import { Schema } from "effect";

// Calls the OpenPanel Cloud MCP server for the openpanel skill. The token is the environment variable
// POKEBOTS_OPENPANEL_MCP_TOKEN: base64(<client id>:<client secret>) of a read client of the Pokebots
// project. The script does not load the encrypted env files: their OPENPANEL_MCP_TOKEN is inherited from
// the upstream project and must not go to this server.
//
//   bun scripts/openpanel.ts tools [name]
//   bun scripts/openpanel.ts call <tool> ['<json arguments>']

const SERVER_URL = "https://api.openpanel.dev/mcp";
const NO_TOKEN = `POKEBOTS_OPENPANEL_MCP_TOKEN is not set.
In https://dashboard.openpanel.dev, open the Pokebots project, then Settings, API Clients, and make a
client with "read" access. Set POKEBOTS_OPENPANEL_MCP_TOKEN to base64(<client id>:<client secret>).
With no token, use the signed-in dashboard (.agents/skills/openpanel/SKILL.md).`;

const McpParams = Schema.Record(Schema.String, Schema.Unknown);
type McpParams = typeof McpParams.Type;
const decodeArguments = Schema.decodeUnknownSync(Schema.fromJsonString(McpParams));
const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.optional(Schema.Unknown),
      error: Schema.optional(Schema.Struct({ message: Schema.String })),
    }),
  ),
);
const decodeTools = Schema.decodeUnknownSync(
  Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({ name: Schema.String, description: Schema.optional(Schema.String), inputSchema: Schema.Unknown }),
    ),
  }),
);
const decodeToolResult = Schema.decodeUnknownSync(
  Schema.Struct({
    content: Schema.optional(
      Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
    ),
    isError: Schema.optional(Schema.Boolean),
  }),
);

// The server is stateless: each request stands alone, so the script sends no initialize request.
// This keeps each command to one request of the 60 per minute that the server allows.
function createClient(token: string) {
  return async function request<A>(method: string, params: McpParams, decode: (result: unknown) => A): Promise<A> {
    const response = await fetch(SERVER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`OpenPanel returned HTTP ${response.status} for ${method}. ${text.slice(0, 500)}`);
    }
    const reply = decodeReply(text);
    if (reply.error) throw new Error(`${method} failed. ${reply.error.message}`);
    return decode(reply.result);
  };
}

if (import.meta.main) {
  const [command, name, json] = process.argv.slice(2);
  const token = process.env.POKEBOTS_OPENPANEL_MCP_TOKEN;
  if (!token) throw new Error(NO_TOKEN);
  const request = createClient(token);
  if (command === "tools") {
    const { tools } = await request("tools/list", {}, decodeTools);
    if (name) {
      process.stdout.write(`${JSON.stringify(tools.find((tool) => tool.name === name) ?? null, null, 2)}\n`);
    } else {
      for (const tool of tools) process.stdout.write(`${tool.name}: ${tool.description?.split("\n")[0] ?? ""}\n`);
    }
  } else if (command === "call" && name) {
    const result = await request(
      "tools/call",
      { name, arguments: json ? decodeArguments(json) : {} },
      decodeToolResult,
    );
    for (const part of result.content ?? []) process.stdout.write(`${part.text ?? JSON.stringify(part)}\n`);
    if (result.isError) process.exitCode = 1;
  } else {
    throw new Error("Usage: bun scripts/openpanel.ts tools [name] | call <tool> ['<json arguments>']");
  }
}
