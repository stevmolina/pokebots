/**
 * The proxy front of `pokebots-runner`: the real sign-in proxy and GitHub proxy of the app in
 * separate host processes (one ends, the next starts), the runner as the app ships it (Bun and the
 * bundled script) and a fake remote MCP server. A call that starts while no app runs gets its answer
 * from the next one on the same port. A wrong bearer is refused also then. No remote token is in a
 * message of the socket or in a log. No account and no network.
 * Report: `.openbot-build/runner-front-e2e/report.json`.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/runner-front-e2e");
const SCRIPT = join(OUT, "pokebots-runner.js");
const DEADLINE_MS = 30_000;
const MARK = "@@host ";
/** Each host gets tokens of its own, so the answer names the app that made the call. */
const tokens = (app: string) => ({ oauth: `remote-oauth-token-${app}`, github: `remote-gh-token-${app}` });
const GITHUB_SECRET = "local-github-secret";

interface Ports {
  oauth: number;
  github: number;
  bearer: string;
}

// ---------------------------------------------------------------------------------------------------
// The host process: one app start. It runs one command of the test for each line of stdin.
// ---------------------------------------------------------------------------------------------------

async function hostProcess(folder: string, app: string, remote: string): Promise<void> {
  const { McpOAuthProxy, mcpOAuthProxyRoute } = await import("../src/backend/mcp-oauth-proxy");
  const { GitHubMcpProxy } = await import("../src/main/github-mcp-proxy");
  const { openProviderRunner } = await import("../src/backend/runner-client/provider-runner");
  const { RunnerConnection } = await import("../src/backend/runner-client/runner-connection");
  const { BrokerAgentClient } = await import("../src/backend/runner-client/broker-agent-client");

  const say = (value: unknown) => process.stdout.write(`${MARK}${JSON.stringify(value)}\n`);
  // Each message of the socket, in both directions, with its base64 parts read.
  const dumped: string[] = [];
  const dump = (message: unknown) => {
    dumped.push(JSON.stringify(message));
    if (!isDynamicRecord(message)) return;
    for (const part of [message.body, message.data])
      if (isString(part)) dumped.push(Buffer.from(part, "base64").toString());
  };
  const { send, onFront } = RunnerConnection.prototype;
  RunnerConnection.prototype.send = function (message) {
    dump(message);
    send.call(this, message);
  };
  RunnerConnection.prototype.onFront = function (handler) {
    onFront.call(this, (message) => {
      dump(message);
      handler(message);
    });
  };

  const runner = await Effect.runPromise(
    openProviderRunner({
      environment: {},
      dir: join(folder, "runner"),
      installRoot: join(folder, "installed"),
      build: app,
      enabled: true,
      command: { bun: process.execPath, script: SCRIPT },
      flags: readFileSync(join(folder, "flags"), "utf8").split(" ").filter(Boolean),
    }),
  );
  assert.ok(runner);
  const token = tokens(app);
  const settingsFile = join(folder, "oauth-proxy.json");
  const oauth = new McpOAuthProxy({
    settings: {
      read: () => (existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : null),
      write: (settings) => Effect.promise(() => writeFile(settingsFile, JSON.stringify(settings))),
    },
    target: () => Effect.succeed({ url: `${remote}/oauth`, headers: [], token: token.oauth }),
    refresh: () => Effect.succeed(null),
    signInEnded: () => false,
    fronts: runner.fronts,
  });
  const github = new GitHubMcpProxy({
    upstreamUrl: `${remote}/github`,
    secret: () => GITHUB_SECRET,
    userToken: () => Effect.succeed(token.github),
    userTokenFromOtherApp: () => false,
    botToken: () => null,
    canRead: () => Effect.succeed(null),
    refused: () => Effect.void,
    fronts: runner.fronts,
  });
  let client: ReturnType<typeof runner.client> | null = null;

  const commands: Record<string, (input: DynamicRecord) => Promise<unknown>> = {
    async proxies() {
      const route = await Effect.runPromise(oauth.route(mcpOAuthProxyRoute("row", `${remote}/oauth`)));
      const githubFile = join(folder, "github-port");
      const port = await Effect.runPromise(
        github.start(existsSync(githubFile) ? Number(readFileSync(githubFile, "utf8")) : null),
      );
      await writeFile(githubFile, String(port));
      return {
        oauth: Number(new URL(route.url).port),
        path: new URL(route.url).pathname,
        bearer: route.bearer,
        github: port,
      };
    },
    /** As a turn does: the first client starts the runner. */
    async client() {
      const fake = join(folder, "codex");
      client = runner.client(
        {
          provider: "codex",
          requestTimeoutMs: DEADLINE_MS,
          context: () => ({ executable: fake, environment: { PATH: process.env.PATH ?? "" } }),
        },
        () => assert.fail("The provider must run in the runner."),
      );
      client.start();
      await Effect.runPromise(client.request("initialize", {}, (value) => value));
      return null;
    },
    /** A restart into an update: the runner stays. */
    async restart() {
      if (client instanceof BrokerAgentClient) {
        client.prepareRestart(() => {});
        client.release();
      }
      runner.keepForRestart();
      await Effect.runPromise(github.stop());
      await Effect.runPromise(oauth.close());
      await Effect.runPromise(runner.close());
      return dumped;
    },
    async quit() {
      if (client) await Effect.runPromise(client.stop());
      await Effect.runPromise(github.stop());
      await Effect.runPromise(oauth.close());
      await Effect.runPromise(runner.close());
      return dumped;
    },
  };

  say({ ready: true });
  for await (const line of createInterface({ input: process.stdin })) {
    const input = JSON.parse(line);
    const run = commands[input.command];
    assert.ok(run, `No command ${input.command}.`);
    run(input).then(
      (value) => say({ id: input.id, value }),
      (error) => say({ id: input.id, error: String(error?.stack ?? error) }),
    );
  }
}

// ---------------------------------------------------------------------------------------------------
// The test.
// ---------------------------------------------------------------------------------------------------

async function within<T>(what: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out: ${what}`)), DEADLINE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The fake remote server: `whoami` answers with the app whose token called it. */
function remoteServer() {
  const calls: string[] = [];
  const streams = new Set<ServerResponse>();
  const held = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    const token = request.headers.authorization?.slice("Bearer ".length) ?? "";
    const app = /^remote-(?:oauth|gh)-token-(\w+)$/u.exec(token)?.[1];
    if (!app) {
      response.writeHead(401).end();
      return;
    }
    if (request.method === "GET") {
      if (request.url !== "/oauth") {
        response.writeHead(405).end();
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(": open\n\n");
      streams.add(response);
      return;
    }
    let text = "";
    for await (const chunk of request) text += chunk;
    const message = JSON.parse(text);
    if (message.id === undefined) {
      response.writeHead(202).end();
      return;
    }
    if (message.method === "tools/call") {
      calls.push(message.params.name);
      if (message.params.name === "hold") {
        held.resolve();
        return;
      }
    }
    const result =
      message.method === "initialize"
        ? {
            protocolVersion: message.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "remote", version: "1" },
          }
        : { content: [{ type: "text", text: `answered by ${app}` }] };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  return {
    server,
    calls,
    held: () => held.promise,
  };
}

interface Answer {
  status: number;
  text: string;
}

function send(
  port: number,
  path: string,
  bearer: string,
  options: { method?: string; tool?: string; host?: string; opened?: () => void } = {},
): Promise<Answer> {
  const { method = "POST", tool = "whoami", host } = options;
  const body =
    method === "POST"
      ? JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: tool, arguments: {} } })
      : "";
  return new Promise((done, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        agent: false,
        headers: {
          authorization: `Bearer ${bearer}`,
          accept: "application/json, text/event-stream",
          ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}),
          ...(host ? { host } : {}),
        },
      },
      (response) => {
        options.opened?.();
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
        });
        const end = (broken: boolean) =>
          done({ status: response.statusCode ?? 0, text: broken ? `${text}[broken]` : text });
        response.on("end", () => end(false));
        response.on("error", () => end(true));
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

class Host {
  #next = 0;
  readonly #waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  readonly exited: Promise<void>;
  readonly #ready = Promise.withResolvers<void>();

  private constructor(
    private readonly child: ChildProcess,
    output: string[],
  ) {
    this.exited = new Promise((done) => child.once("exit", () => done()));
    assert.ok(child.stdout && child.stderr);
    createInterface({ input: child.stderr }).on("line", (line) => output.push(line));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.startsWith(MARK)) {
        output.push(line);
        return;
      }
      const message = JSON.parse(line.slice(MARK.length));
      if (message.ready) this.#ready.resolve();
      const waiting = this.#waiting.get(message.id);
      this.#waiting.delete(message.id);
      if (message.error) waiting?.reject(new Error(message.error));
      else waiting?.resolve(message.value);
    });
  }

  static async start(folder: string, app: string, remote: string, output: string[]): Promise<Host> {
    const child = spawn(process.execPath, [import.meta.filename, "host", folder, app, remote], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const host = new Host(child, output);
    await within(`the start of ${app}`, host.#ready.promise);
    return host;
  }

  call(command: string): Promise<unknown> {
    this.#next += 1;
    const id = this.#next;
    const result = new Promise((resolve, reject) => this.#waiting.set(id, { resolve, reject }));
    this.child.stdin?.write(`${JSON.stringify({ id, command })}\n`);
    return within(command, result);
  }

  /** Ends the app and gives the messages that it saw on the socket. */
  async end(command: "restart" | "quit"): Promise<string[]> {
    const dumped = await this.call(command);
    this.child.stdin?.end();
    await within("the end of the host", this.exited);
    assert.ok(Array.isArray(dumped));
    return dumped.filter(isString);
  }

  kill(): void {
    this.child.kill("SIGKILL");
  }
}

async function proxies(host: Host): Promise<Ports & { path: string }> {
  const value = await host.call("proxies");
  assert.ok(isDynamicRecord(value) && isNumber(value.oauth) && isNumber(value.github));
  assert.ok(isString(value.bearer) && isString(value.path));
  return { oauth: value.oauth, github: value.github, bearer: value.bearer, path: value.path };
}

const runnerPid = (folder: string): number =>
  JSON.parse(readFileSync(join(folder, "runner", "runner.json"), "utf8")).pid;

async function testCase(
  name: string,
  flags: string,
  run: (test: {
    folder: string;
    remote: ReturnType<typeof remoteServer>;
    start: (app: string) => Promise<Host>;
    output: string[];
    dumped: string[];
  }) => Promise<void>,
) {
  const folder = await mkdtemp(join(tmpdir(), "front-e2e-"));
  const remote = remoteServer();
  await new Promise<void>((done) => remote.server.listen(0, "127.0.0.1", done));
  const address = remote.server.address();
  assert.ok(address && !isString(address));
  const url = `http://127.0.0.1:${address.port}`;
  await mkdir(join(folder, "runner"), { recursive: true, mode: 0o700 });
  // No turn runs here, so only a long idle time keeps the runner while the next host starts.
  await writeFile(join(folder, "flags"), `--idle-exit-ms=20000 --disconnect-lease-ms=20000 ${flags}`);
  // A CLI that only answers `initialize`.
  await writeFile(
    join(folder, "codex"),
    `#!/usr/bin/env node
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id !== undefined) process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + "\\n");
}).on("close", () => process.exit(0));
`,
  );
  await chmod(join(folder, "codex"), 0o700);
  const hosts: Host[] = [];
  const output: string[] = [];
  const dumped: string[] = [];
  const started = performance.now();
  try {
    await run({
      folder,
      remote,
      output,
      dumped,
      start: async (app) => {
        const host = await Host.start(folder, app, url, output);
        hosts.push(host);
        return host;
      },
    });
    const log = join(folder, "runner", "runner.log");
    const everything = [...dumped, ...output, existsSync(log) ? readFileSync(log, "utf8") : ""].join("\n");
    assert.ok(
      !everything.includes("remote-oauth-token") && !everything.includes("remote-gh-token"),
      "A remote token left the app.",
    );
    return { name, passed: true, ms: Math.round(performance.now() - started), messages: dumped.length };
  } catch (error) {
    process.stderr.write(`${name} failed:\n${output.slice(-40).join("\n")}\n`);
    throw error;
  } finally {
    for (const host of hosts) host.kill();
    try {
      process.kill(runnerPid(folder), "SIGKILL");
    } catch {
      // The runner ended.
    }
    remote.server.closeAllConnections();
    remote.server.close();
    await rm(folder, { recursive: true, force: true });
  }
}

/** The proxies start before the runner, a turn starts it, and the app restarts with calls in the gap. */
const restart = () =>
  testCase("restart", "", async ({ remote, start, dumped }) => {
    const first = await start("app1");
    const before = await proxies(first);
    assert.match((await send(before.oauth, before.path, before.bearer)).text, /answered by app1/u);
    // The runner takes the ports over.
    await first.call("client");
    const call = () => send(before.oauth, before.path, before.bearer);
    const githubCall = () => send(before.github, "/mcp", GITHUB_SECRET);
    assert.match((await call()).text, /answered by app1/u);
    assert.match((await githubCall()).text, /answered by app1/u);

    // A call that the app has when it ends, and a stream.
    const inFlight = send(before.oauth, before.path, before.bearer, { tool: "hold" });
    await within("the call at the server", remote.held());
    const streaming = Promise.withResolvers<void>();
    const stream = send(before.oauth, before.path, before.bearer, {
      method: "GET",
      opened: () => streaming.resolve(),
    });
    await within("the stream", streaming.promise);
    dumped.push(...(await first.end("restart")));
    const lost = await within("the call in flight", inFlight);
    assert.equal(lost.status, 200);
    assert.match(lost.text, /"id":7/u);
    assert.match(lost.text, /The result is not known/u);
    assert.match((await within("the stream", stream)).text, /\[broken\]$/u);

    // No app runs now.
    const waiting = [call(), githubCall()];
    let answered = 0;
    for (const each of waiting)
      void each.then(
        () => (answered += 1),
        () => undefined,
      );
    assert.equal((await send(before.oauth, before.path, `${before.bearer}x`)).status, 403);
    assert.equal((await send(before.oauth, before.path, before.bearer, { host: "evil.example" })).status, 403);
    assert.equal((await send(before.github, "/mcp", "wrong")).status, 401);
    assert.equal(answered, 0, "A call in the gap waits.");

    const second = await start("app2");
    const after = await proxies(second);
    assert.deepEqual(after, before, "The same ports and bearer.");
    for (const each of waiting) assert.match((await within("a call in the gap", each)).text, /answered by app2/u);
    assert.equal(remote.calls.filter((name) => name === "hold").length, 1, "The lost call ran one time.");
    const seen = await second.end("quit");
    // The two calls of the gap, and nothing that the front refused.
    assert.equal(seen.filter((line) => line.includes('"type":"front/request"')).length, 2);
    dumped.push(...seen);
  });

/** No next app comes in time. */
const holdEnds = () =>
  testCase("hold-ends", "--front-hold-ms=200", async ({ start, dumped }) => {
    const first = await start("app1");
    await first.call("client");
    const ports = await proxies(first);
    dumped.push(...(await first.end("restart")));
    const answer = await send(ports.oauth, ports.path, ports.bearer);
    assert.equal(answer.status, 200);
    assert.match(answer.text, /Pokebots restarts\. Try again\./u);
    assert.equal((await send(ports.github, "/mcp", GITHUB_SECRET, { method: "GET" })).status, 503);
  });

/** The runner ends while the app runs: the app listens on the same ports itself. */
const runnerLost = () =>
  testCase("runner-lost", "", async ({ folder, start, dumped }) => {
    const host = await start("app1");
    await host.call("client");
    const ports = await proxies(host);
    assert.match((await send(ports.oauth, ports.path, ports.bearer)).text, /answered by app1/u);
    process.kill(runnerPid(folder), "SIGKILL");
    const answer = await within(
      "the app to listen",
      (async () => {
        for (;;) {
          const result = await send(ports.oauth, ports.path, ports.bearer).catch(() => null);
          if (result?.status === 200) return result;
          await new Promise((done) => setTimeout(done, 20));
        }
      })(),
    );
    assert.match(answer.text, /answered by app1/u);
    dumped.push(...(await host.end("quit")));
  });

async function main(): Promise<void> {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  const build = Bun.spawnSync([
    process.execPath,
    "build",
    join(ROOT, "scripts/pokebots-runner.ts"),
    "--target=bun",
    "--outfile",
    SCRIPT,
  ]);
  assert.ok(build.success, build.stderr.toString());
  const cases = await Promise.all([restart(), holdEnds(), runnerLost()]);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ cases }, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(cases)}\n`);
}

if (process.argv[2] === "host") {
  const [folder = "", app = "", remote = ""] = process.argv.slice(3);
  await hostProcess(folder, app, remote);
} else {
  await main();
}
process.exit(0);
