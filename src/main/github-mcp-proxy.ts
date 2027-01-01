import { Effect } from "effect";
import { type GitHubOperationError, githubCall, toGitHubOperationError } from "./github-effects";
// The GitHub MCP server that agents reach on this computer. It forwards to GitHub's remote MCP
// server with the token for each call: the bot token of the repository that the call names, or
// the user token.

import type { IncomingMessage, ServerResponse } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { RequestOptions } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { runCauseEffect } from "../backend/effect-boundary";
import { readJsonBody } from "../backend/local-mcp-bridge";
import { hasBearer } from "../backend/loopback-bearer";
import { cutModelText, MCP_RESULT_MORE, MCP_RESULT_TEXT_LIMIT } from "../backend/model-text-limit";
import { type LoopbackListener, openLoopbackListener, type RunnerFronts } from "../backend/runner-client/runner-front";

const logger = createPokebotsLogger("github-mcp-proxy");

/** A GitHub call rarely takes long. The limit only stops a call that GitHub never answers. */
const UPSTREAM_TIMEOUT_MS = 5 * 60_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** GitHub's answer when the installation does not have a permission that the call needs. */
const MISSING_PERMISSION = "Resource not accessible by integration";
/** For the agent, which tells the user. GitHub needs `administration: write` to create a repository. */
const REPOSITORY_CREATION_HINT =
  'Pokebots cannot create repositories for this owner. GitHub needs the "Administration: write" permission of the ' +
  "PokebotsApp on that account. An owner of the account installs PokebotsApp there, or approves its pending " +
  "permission request, in GitHub settings: Applications > Installed GitHub Apps (for an organization, in the " +
  "organization settings). Organization policy can also block repository creation. Tell the user this, and do " +
  "not try another credential. The user can also create the repository on github.com.";
/** The same call with a sign-in of the earlier GitHub App: installing PokebotsApp does not change that token. */
const REPOSITORY_CREATION_RECONNECT_HINT =
  "Pokebots cannot create repositories with this GitHub sign-in, which the earlier GitHub App issued. Tell the " +
  "user to reconnect GitHub in Pokebots: Marketplace > Apps > GitHub. The new sign-in uses PokebotsApp. Then an " +
  "owner of the account installs PokebotsApp there, or approves its pending permission request. Do not try " +
  "another credential. The user can also create the repository on github.com.";
/** A refusal or a missing item in GitHub's text, which is also how GitHub hides a repository from the app. */
const NOT_FOUND_OR_REFUSED = /\b40[34]\b|Not Found/u;
/** A rate limit answer is not about access. */
const RATE_LIMIT = /rate limit/iu;
/** For the agent, which tells the user. The user token reaches only repositories where the app is installed. */
const notVisibleHint = (repository: string) =>
  `Pokebots cannot see ${repository} on GitHub. It does not exist, or it is a private repository where the Pokebots ` +
  'GitHub App is not installed: GitHub then answers "Not Found", and git answers "Write access to repository not ' +
  'granted". Check the owner and the name. When they are correct, tell the user to add the repository in Pokebots: ' +
  "Marketplace > Apps > GitHub > Choose repositories.";

export interface GitHubMcpProxyOptions {
  /** GitHub's remote MCP server. */
  upstreamUrl: string;
  /** The bearer that agents send. It stays the same across restarts, so a resumed session keeps working. */
  secret: () => string;
  /** The user token, or null while the connection is not active. */
  userToken: () => Effect.Effect<string | null, GitHubOperationError>;
  /** Whether the user token came from the earlier GitHub App, so that its hints say to reconnect. */
  userTokenFromOtherApp: () => boolean;
  /** The bot token of `owner/name`, or null when the user token applies. */
  botToken: (owner: string, name: string) => string | null;
  /** Whether the user token can read `owner/name`, or null when that is not known. */
  canRead: (owner: string, name: string, signal: AbortSignal) => Effect.Effect<boolean | null>;
  /** GitHub refused `token` with HTTP 401. */
  refused: (token: string) => Effect.Effect<void>;
  /** With a runner, it holds the port, so the address stays while the app restarts. */
  fronts?: RunnerFronts | undefined;
}

interface Upstream {
  client: Client;
  ready: Effect.Effect<void, GitHubOperationError>;
}

/**
 * A loopback MCP server with GitHub's tools. Each POST gets a new MCP server with no session, as in
 * `LocalMcpBridge`. Upstream, one MCP client runs for each token, because GitHub binds an MCP session
 * to the token that opened it.
 *
 * A tool call with `owner` and `repo` arguments, and a resource read of a `repo://owner/name/` URI,
 * use the bot token of that repository when there is one. Every other request uses the user token.
 */
export class GitHubMcpProxy {
  readonly #options: GitHubMcpProxyOptions;
  readonly #upstreams = new Map<string, Upstream>();
  #listener: LoopbackListener | null = null;

  constructor(options: GitHubMcpProxyOptions) {
    this.#options = options;
  }

  /** The URL that agents are given, or null before `start`. */
  url(): string | null {
    return this.#listener ? `http://127.0.0.1:${this.#listener.port}/mcp` : null;
  }

  /**
   * Listens on `preferredPort` when it is free, so a resumed session finds the same URL, and on a new
   * port when it is not. Returns the port.
   */
  readonly start = Effect.fn("GitHubMcpProxy.start")(function* (this: GitHubMcpProxy, preferredPort: number | null) {
    if (this.#listener) return this.#listener.port;
    const listener = yield* githubCall(() =>
      openLoopbackListener({
        name: "github",
        port: preferredPort,
        secret: this.#options.secret,
        handle: (request, response) => void runCauseEffect(this.#handleEffect(request, response)),
        fronts: this.#options.fronts,
      }),
    );
    this.#listener = listener;
    listener.ready();
    return listener.port;
  });

  /** After the secret changed: the runner that holds the port checks the new one. */
  readonly secretChanged = Effect.fn("GitHubMcpProxy.secretChanged")(function* (this: GitHubMcpProxy) {
    const listener = this.#listener;
    if (listener) yield* githubCall(() => listener.update());
  });

  readonly retain = Effect.fn("GitHubMcpProxy.retain")(function* (this: GitHubMcpProxy, tokens: ReadonlySet<string>) {
    const removed: Client[] = [];
    for (const [token, upstream] of this.#upstreams) {
      if (tokens.has(token)) continue;
      this.#upstreams.delete(token);
      removed.push(upstream.client);
    }
    yield* Effect.forEach(removed, (client) => githubCall(() => client.close()).pipe(Effect.catch(() => Effect.void)), {
      concurrency: "unbounded",
    });
  });

  readonly stop = Effect.fn("GitHubMcpProxy.stop")(function* (this: GitHubMcpProxy) {
    yield* this.retain(new Set());
    const listener = this.#listener;
    this.#listener = null;
    if (listener) yield* githubCall(() => listener.close());
  });

  readonly #handleEffect = Effect.fn("GitHubMcpProxy.handle")(function* (
    this: GitHubMcpProxy,
    request: IncomingMessage,
    response: ServerResponse,
  ): Effect.fn.Return<void, GitHubOperationError> {
    if (!hasBearer(request.headers.authorization, this.#options.secret())) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" });
      response.end();
      return;
    }
    const userToken = yield* this.#options.userToken();
    if (!userToken) {
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "github_not_connected" }));
      return;
    }
    const mcp = yield* this.#serverForEffect(userToken).pipe(
      Effect.catch(({ cause: error }) =>
        Effect.sync(() => {
          logger.warn("GitHub's MCP server could not be reached.", { cause: toLogValue(error) });
          return null;
        }),
      ),
    );
    if (!mcp) {
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "github_unreachable" }));
      return;
    }
    // No `sessionIdGenerator`: each POST is one stateless request.
    const transport = new StreamableHTTPServerTransport({});
    yield* Effect.gen(function* () {
      yield* githubCall(() => mcp.connect(transport));
      const body = yield* readJsonBody(request, MAX_BODY_BYTES).pipe(toGitHubOperationError);
      yield* githubCall(() => transport.handleRequest(request, response, body));
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          if (!response.headersSent) {
            response.writeHead(500, { "content-type": "application/json" });
            response.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32603, message: "Internal GitHub MCP proxy error." },
              }),
            );
          }
        }),
      ),
      Effect.ensuring(
        Effect.gen(function* () {
          yield* githubCall(() => transport.close()).pipe(Effect.catch(() => Effect.void));
          yield* githubCall(() => mcp.close()).pipe(Effect.catch(() => Effect.void));
        }),
      ),
    );
  });

  /** The MCP server for one POST, with GitHub's instructions and capabilities. */
  readonly #serverForEffect = Effect.fn("GitHubMcpProxy.serverFor")(function* (
    this: GitHubMcpProxy,
    userToken: string,
  ): Effect.fn.Return<Server, GitHubOperationError> {
    const user = yield* this.#upstream(userToken);
    const capabilities = user.getServerCapabilities() ?? {};
    const instructions = user.getInstructions();
    const mcp = new Server(
      { name: "github", version: "1.0.0" },
      {
        capabilities: {
          tools: {},
          ...(capabilities.prompts ? { prompts: {} } : {}),
          ...(capabilities.resources ? { resources: {} } : {}),
        },
        ...(instructions ? { instructions } : {}),
      },
    );
    const forward = <T>(token: string, call: (client: Client) => Promise<T>) => runCauseEffect(this.#call(token, call));
    mcp.setRequestHandler(ListToolsRequestSchema, ({ params }, extra) =>
      forward(userToken, (client) => client.listTools(params, requestOptions(extra.signal))),
    );
    mcp.setRequestHandler(CallToolRequestSchema, ({ params }, extra) => {
      const args = params.arguments;
      const owner = isDynamicRecord(args) && isString(args.owner) ? args.owner : null;
      const name = isDynamicRecord(args) && isString(args.repo) ? args.repo : null;
      const token = (owner && name && this.#options.botToken(owner, name)) || userToken;
      return runCauseEffect(
        Effect.gen({ self: this }, function* () {
          const result = yield* this.#call(token, (client) =>
            client.callTool(params, undefined, requestOptions(extra.signal)),
          );
          if (params.name === "create_repository")
            addRepositoryCreationHint(result, token === userToken && this.#options.userTokenFromOtherApp());
          // A bot token exists only where the app is installed, so only a user token call can need the hint.
          const unseen =
            token === userToken &&
            owner &&
            name &&
            isNotFoundOrRefused(result) &&
            (yield* this.#options.canRead(owner, name, extra.signal)) === false;
          if (unseen) addNotVisibleHint(result, `${owner}/${name}`);
          boundTextContent(result);
          return result;
        }),
      );
    });
    if (capabilities.prompts) {
      mcp.setRequestHandler(ListPromptsRequestSchema, ({ params }, extra) =>
        forward(userToken, (client) => client.listPrompts(params, requestOptions(extra.signal))),
      );
      mcp.setRequestHandler(GetPromptRequestSchema, ({ params }, extra) =>
        forward(userToken, (client) => client.getPrompt(params, requestOptions(extra.signal))),
      );
    }
    if (capabilities.resources) {
      mcp.setRequestHandler(ListResourcesRequestSchema, ({ params }, extra) =>
        forward(userToken, (client) => client.listResources(params, requestOptions(extra.signal))),
      );
      mcp.setRequestHandler(ListResourceTemplatesRequestSchema, ({ params }, extra) =>
        forward(userToken, (client) => client.listResourceTemplates(params, requestOptions(extra.signal))),
      );
      mcp.setRequestHandler(ReadResourceRequestSchema, ({ params }, extra) => {
        const [, owner, name] = /^repo:\/\/([^/]+)\/([^/]+)\//u.exec(params.uri) ?? [];
        const token = (owner && name && this.#options.botToken(owner, name)) || userToken;
        return forward(token, (client) => client.readResource(params, requestOptions(extra.signal)));
      });
    }
    return mcp;
  });

  /** One call on the client of `token`. A session that GitHub ended opens again once. */
  readonly #call = Effect.fn("GitHubMcpProxy.call")(function* <T>(
    this: GitHubMcpProxy,
    token: string,
    call: (client: Client) => Promise<T>,
  ): Effect.fn.Return<T, GitHubOperationError> {
    const client = yield* this.#upstream(token);
    return yield* githubCall(() => call(client)).pipe(
      Effect.catch((failure) =>
        Effect.gen({ self: this }, function* () {
          const error = failure.cause;
          if (isRefused(error)) yield* this.#options.refused(token);
          if (!(error instanceof StreamableHTTPError && error.code === 404)) return yield* failure;
          yield* this.#drop(token, client);
          const replacement = yield* this.#upstream(token);
          return yield* githubCall(() => call(replacement));
        }),
      ),
    );
  });

  readonly #upstream = Effect.fn("GitHubMcpProxy.upstream")(function* (
    this: GitHubMcpProxy,
    token: string,
  ): Effect.fn.Return<Client, GitHubOperationError> {
    let upstream = this.#upstreams.get(token);
    if (!upstream) {
      const client = new Client({ name: "openbot-github-proxy", version: "1.0.0" }, { capabilities: {} });
      const transport = new StreamableHTTPClientTransport(new URL(this.#options.upstreamUrl), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      upstream = { client, ready: yield* Effect.cached(githubCall(() => client.connect(transport))) };
      this.#upstreams.set(token, upstream);
    }
    const current = upstream;
    yield* current.ready.pipe(
      Effect.tapError((failure) =>
        Effect.andThen(
          this.#drop(token, current.client),
          isRefused(failure.cause) ? this.#options.refused(token) : Effect.void,
        ),
      ),
    );
    return current.client;
  });

  /** Closes `client` only while it is the client of `token`: a parallel call can have opened a new one. */
  readonly #drop = Effect.fn("GitHubMcpProxy.drop")(function* (this: GitHubMcpProxy, token: string, client: Client) {
    const upstream = this.#upstreams.get(token);
    if (upstream?.client !== client) return;
    this.#upstreams.delete(token);
    yield* githubCall(() => client.close()).pipe(Effect.catch(() => Effect.void));
  });
}

/** GitHub's answer to a token that is not valid, for example after the user revoked the app on GitHub. */
function isRefused(error: unknown): boolean {
  return error instanceof StreamableHTTPError && error.code === 401;
}

/** Explains a refusal that the app's permissions cause, because GitHub's own text does not say what to do. */
function addRepositoryCreationHint(result: Awaited<ReturnType<Client["callTool"]>>, reconnect: boolean): void {
  if (result.isError !== true || !Array.isArray(result.content)) return;
  const refused = result.content.some(
    (item) => isDynamicRecord(item) && isString(item.text) && item.text.includes(MISSING_PERMISSION),
  );
  if (refused)
    result.content.push({
      type: "text",
      text: reconnect ? REPOSITORY_CREATION_RECONNECT_HINT : REPOSITORY_CREATION_HINT,
    });
}

/** An error that can mean that GitHub hides the repository from the app, as GitHub's text says nothing more. */
function isNotFoundOrRefused(result: Awaited<ReturnType<Client["callTool"]>>): boolean {
  if (result.isError !== true || !Array.isArray(result.content)) return false;
  const texts = result.content.flatMap((item) => (isDynamicRecord(item) && isString(item.text) ? [item.text] : []));
  return texts.some((text) => NOT_FOUND_OR_REFUSED.test(text)) && !texts.some((text) => RATE_LIMIT.test(text));
}

function addNotVisibleHint(result: Awaited<ReturnType<Client["callTool"]>>, repository: string): void {
  if (Array.isArray(result.content)) result.content.push({ type: "text", text: notVisibleHint(repository) });
}

/**
 * Cuts each text item past the model limit: a long issue list or search result otherwise stays in the
 * agent's context for the rest of the session. The note says how to read more.
 */
function boundTextContent(result: Awaited<ReturnType<Client["callTool"]>>): void {
  if (!Array.isArray(result.content)) return;
  result.content = result.content.map((item) => {
    if (!isDynamicRecord(item) || item.type !== "text" || !isString(item.text)) return item;
    const cut = cutModelText(item.text, MCP_RESULT_TEXT_LIMIT, MCP_RESULT_MORE);
    return cut ? { ...item, text: `${cut.text}\n${cut.note}` } : item;
  });
}

function requestOptions(signal: AbortSignal): RequestOptions {
  return { signal, timeout: UPSTREAM_TIMEOUT_MS, resetTimeoutOnProgress: true };
}
