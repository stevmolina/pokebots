import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { Server as HttpServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codexSandboxPolicy } from "../backend/agent/workspace-sandbox";
import { claudeDeniedReads, claudeWorkspaceSandbox } from "../backend/claude-workspace-sandbox";
import { runCauseEffect } from "../backend/effect-boundary";
import { confinementProfile } from "../backend/process-confinement";
import { setUnreadableFolders } from "../backend/unreadable-folders";
import { createLocalAccessPreferenceStore } from "./local-access";
import { LocalAccessServer } from "./local-access-server";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Handle = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/** A server on real files and a real port. `handle` stands for the Team API routes. */
async function start(handle?: Handle, drainLimitMs?: number) {
  const profile = mkdtempSync(join(tmpdir(), "local-access-"));
  cleanups.push(() => rmSync(profile, { recursive: true, force: true }));
  const root = join(profile, "local-access");
  const reached: string[] = [];
  const server = new LocalAccessServer({
    root,
    preference: createLocalAccessPreferenceStore(join(profile, "preference.json")),
    available: true,
    serverName: "Pokebots",
    ...(drainLimitMs === undefined ? {} : { drainLimitMs }),
    handle: async (request, response) => {
      reached.push(`${request.method} ${request.url}`);
      if (handle) return handle(request, response);
      response.end("{}");
    },
  });
  cleanups.push(() => Effect.runPromise(server.stop()));
  await Effect.runPromise(server.activate());
  await runCauseEffect(server.setEnabled(true));
  const token = readFileSync(join(root, "token"), "utf8");
  const port = Number(new URL(readFileSync(join(root, "url"), "utf8")).port);
  return { server, root, reached, token, port };
}

interface Call {
  method?: string;
  path?: string;
  token?: string;
  host?: string;
  headers?: Record<string, string>;
  body?: string;
}

function send(port: number, call: Call): Promise<{ status: number; headers: string[] }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: call.host ?? "127.0.0.1",
        port,
        method: call.method ?? "GET",
        path: call.path ?? "/v1/agents",
        agent: false,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(call.token ? { Authorization: `Bearer ${call.token}` } : {}),
          ...(call.body === undefined ? {} : { "Content-Length": String(Buffer.byteLength(call.body)) }),
          ...call.headers,
        },
      },
      (response) => {
        response.on("error", reject);
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: Object.keys(response.headers) }));
        response.resume();
      },
    );
    request.on("error", reject);
    request.end(call.body);
  });
}

/** Sends raw lines, and answers all that came back when the socket closes. */
function sendRaw(port: number, lines: string[]): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
    socket.on("data", (chunk) => {
      text += chunk.toString("utf8");
    });
    socket.on("error", () => undefined);
    socket.on("close", () => resolve(text));
  });
}

describe("the request gate", () => {
  it("answers a right request, with no CORS header", async () => {
    const { port, token, reached } = await start();
    const answer = await send(port, { token });
    expect(answer.status).toBe(200);
    expect(answer.headers.filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect(reached).toEqual(["GET /v1/agents"]);
  });

  it("refuses a foreign Host and any Origin, also with a right token", async () => {
    const { port, token, reached } = await start();
    for (const host of [`localhost:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`, `[::1]:${port}`, "evil.example"])
      expect((await send(port, { token, headers: { Host: host } })).status, host).toBe(403);
    for (const origin of ["null", "", `http://127.0.0.1:${port}`, "https://evil.example"])
      expect((await send(port, { token, headers: { Origin: origin } })).status, origin).toBe(403);
    expect(reached).toEqual([]);
  });

  it("refuses a missing, short, long, wrong or other token", async () => {
    const { port, token, reached } = await start();
    const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    for (const value of [
      "",
      "Bearer",
      "Bearer ",
      `Bearer ${token.slice(0, 20)}`,
      `Bearer ${token}A`,
      `Bearer ${wrong}`,
    ])
      expect((await send(port, { headers: value ? { Authorization: value } : {} })).status, value).toBe(401);
    expect((await send(port, { headers: { Authorization: `Basic ${token}` } })).status).toBe(401);
    expect((await send(port, { path: `/v1/agents?token=${token}` })).status).toBe(401);
    expect(reached).toEqual([]);
  });

  it("refuses a remote address with a right token and Host", async ({ skip }) => {
    const outside = Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry && !entry.internal && entry.family === "IPv4")?.address;
    if (!outside) return skip("This computer has only a loopback address.");
    // The listener binds loopback. The bind is opened for this one start, to see the check behind it.
    const listen = HttpServer.prototype.listen;
    const openListen = function (this: HttpServer, port: number, _address: string, done: () => void) {
      return listen.call(this, { port, host: "0.0.0.0" }, done);
    };
    Object.assign(HttpServer.prototype, { listen: openListen });
    const { port, token, reached } = await start().finally(() => Object.assign(HttpServer.prototype, { listen }));
    expect((await send(port, { token, host: outside })).status).toBe(403);
    expect(reached).toEqual([]);
    expect((await send(port, { token })).status).toBe(200);
  });

  it("refuses a WebSocket upgrade with a right token", async () => {
    const { port, token, reached } = await start();
    const answer = await sendRaw(port, [
      "GET /v1/agents HTTP/1.1",
      `Host: 127.0.0.1:${port}`,
      `Authorization: Bearer ${token}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    ]);
    expect(answer).toMatch(/^HTTP\/1\.1 403 /u);
    expect(reached).toEqual([]);
  });
});

describe("the allowlist", () => {
  it("refuses each other route and each other spelling of an allowed one", async () => {
    const { port, token, reached } = await start();
    const refused: [string, string][] = [
      ["GET", "/v1/me"],
      ["GET", "/v1/team/members"],
      ["POST", "/v1/team/invites"],
      ["POST", "/v1/auth/login"],
      ["POST", "/v1/join"],
      ["POST", "/v1/vault/list"],
      ["GET", "/v1/shared-files"],
      ["POST", "/v1/agents/one/messages"],
      ["DELETE", "/v1/agents/one"],
      ["HEAD", "/v1/agents"],
      ["GET", "/v1/%61gents"],
      ["GET", "/v1/agents/"],
      ["GET", "//v1/agents"],
      ["GET", "//evil/v1/agents"],
      ["GET", "/\\evil/v1/agents"],
      ["GET", "/\\/v1/agents"],
      ["GET", "\\v1\\agents"],
      ["GET", "/v1\\agents"],
      ["GET", "/v1/x/../agents"],
      ["GET", "/v1/./agents"],
      ["GET", "/v1/x/%2e%2e/agents"],
      ["GET", "/v1/agents#x"],
      ["GET", "/v1/agents?x=1#y"],
      ["GET", `http://127.0.0.1:${port}/v1/agents`],
      ["GET", "/v1/x/../identity"],
      ["DELETE", "/v1/agents/one/memories/.."],
      ["DELETE", "/v1/agents/one/memories/%2e%2e"],
      ["DELETE", "/v1/agents/one/memories/a%2fb"],
    ];
    for (const [method, path] of refused)
      expect(
        (
          await sendRaw(port, [
            `${method} ${path} HTTP/1.1`,
            `Host: 127.0.0.1:${port}`,
            `Authorization: Bearer ${token}`,
            "Connection: close",
          ])
        ).split("\r\n", 1)[0],
        `${method} ${path}`,
      ).toMatch(/^HTTP\/1\.1 40[04] /u);
    expect(reached).toEqual([]);
    expect((await send(port, { token, path: "/v1/agents?x=../y" })).status).toBe(200);
  });

  it("checks the body where a route can do more than the switch promises", async () => {
    const { port, token, reached } = await start();
    const patch = (body: string) => send(port, { token, method: "PATCH", path: "/v1/agents/one", body });
    for (const body of ['{"title":"x"}', '{"name":"x","model":"y"}', '{"__proto__":{}}', '["name"]', '{"name":', ""])
      expect((await patch(body)).status, body).toBe(400);
    expect((await patch(" ".repeat(1024 * 1024 + 1))).status).toBe(413);
    const apply = (body: string) => send(port, { token, method: "POST", path: "/v1/agent-import/apply", body });
    for (const body of ['{"keys":[]}', '{"channelKeys":["one"]}', '{"channelKeys":{"length":0}}'])
      expect((await apply(body)).status, body).toBe(400);
    const list = (kind: string) =>
      send(port, { token, method: "POST", path: "/v1/routines-once/list", body: JSON.stringify({ owner: { kind } }) });
    expect((await list("channel")).status).toBe(400);
    expect(reached).toEqual([]);
    expect((await patch('{"name":"x","description":"y"}')).status).toBe(200);
    expect((await apply('{"keys":[],"channelKeys":[]}')).status).toBe(200);
    expect((await list("agent")).status).toBe(200);
  });
});

describe("the files", () => {
  it.skipIf(process.platform === "win32")("closes the folder and the files to other users", async () => {
    const { root, token, port } = await start();
    const mode = (path: string) => statSync(path).mode & 0o777;
    expect([mode(root), mode(join(root, "token")), mode(join(root, "url"))]).toEqual([0o700, 0o600, 0o600]);
    expect(token).toMatch(/^[\w-]{43}$/u);
    expect(readFileSync(join(root, "url"), "utf8")).toBe(`http://127.0.0.1:${port}`);
  });

  it("makes a new token at each start, and closes a folder that was open", async () => {
    const { server, root, token } = await start();
    await runCauseEffect(server.setEnabled(false));
    expect(readdirSync(root)).toEqual([]);
    if (process.platform !== "win32") chmodSync(root, 0o755);
    await runCauseEffect(server.setEnabled(true));
    const next = readFileSync(join(root, "token"), "utf8");
    const port = Number(new URL(readFileSync(join(root, "url"), "utf8")).port);
    expect(next).not.toBe(token);
    expect((await send(port, { token })).status).toBe(401);
    expect((await send(port, { token: next })).status).toBe(200);
    if (process.platform !== "win32") expect(statSync(root).mode & 0o777).toBe(0o700);
  });
});

describe("off", () => {
  /** A route that works until `finish` is called. */
  function slowRoute() {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const handle: Handle = async (_request, response) => {
      started.resolve();
      await finish.promise;
      response.end("{}");
    };
    return { handle, started: started.promise, finish: finish.resolve };
  }

  it("waits for a request that runs, and starts no other one", async () => {
    const route = slowRoute();
    const { server, root, port, token, reached } = await start(route.handle, 60_000);
    const running = send(port, { token });
    await route.started;
    // An open connection with half a body: its request passed the gate before the switch went off.
    const half = connect(port, "127.0.0.1");
    let halfAnswer = "";
    half.on("data", (chunk) => {
      halfAnswer += chunk.toString("utf8");
    });
    half.on("error", () => undefined);
    const halfClosed = new Promise<void>((resolve) => half.on("close", () => resolve()));
    half.write(
      `PATCH /v1/agents/one HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nExpect: 100-continue\r\nContent-Length: 12\r\n\r\n{"name"`,
    );
    // Node answers `Expect` when it gives the request to the listener.
    await vi.waitFor(() => expect(halfAnswer).toContain("100 Continue"));

    let off = false;
    const turnedOff = runCauseEffect(server.setEnabled(false)).then(() => {
      off = true;
    });
    await vi.waitFor(() => expect(existsSync(join(root, "token"))).toBe(false));
    half.write(':"x"}');
    await vi.waitFor(() => expect(halfAnswer).toContain("401"));
    expect(off).toBe(false);
    route.finish();
    expect((await running).status).toBe(200);
    await turnedOff;
    await halfClosed;
    expect(reached).toEqual(["GET /v1/agents"]);
    await expect(send(port, { token })).rejects.toThrow();
  });

  it("closes the open connections, and a request that does not end cannot hold it", async () => {
    const route = slowRoute();
    cleanups.push(() => route.finish());
    const { server, port, token } = await start(route.handle, 50);
    const running = send(port, { token }).then(
      () => "answered",
      () => "closed",
    );
    await route.started;
    // A connection that is open and sends nothing.
    const idle = connect(port, "127.0.0.1");
    await new Promise<void>((resolve) => idle.on("connect", () => resolve()));
    const idleClosed = new Promise<void>((resolve) => idle.on("close", () => resolve()));
    idle.on("error", () => undefined);
    await Effect.runPromise(server.stop());
    expect(await running).toBe("closed");
    await idleClosed;
  });
});

describe("the sandboxes of Workspace only agents", () => {
  it("closes the folder of the token to the sandboxes that can refuse a read", () => {
    const profile = mkdtempSync(join(tmpdir(), "local access "));
    cleanups.push(() => rmSync(profile, { recursive: true, force: true }));
    cleanups.push(() => setUnreadableFolders([]));
    const folder = join(profile, "local-access");
    mkdirSync(folder);
    const workspace = join(profile, "workspace");
    expect(confinementProfile({ writableRoots: [workspace] }, { writable: [], protected: [] })).not.toContain(
      "file-read",
    );
    setUnreadableFolders([folder]);

    const seatbelt = confinementProfile({ writableRoots: [profile] }, { writable: [], protected: [] }).split("\n");
    const subpath = `(subpath ${JSON.stringify(folder)})`;
    // The last rule that matches wins, and nothing after this one opens a read again.
    expect(seatbelt.findLast((line) => line.includes("file-read"))).toMatch(/^\(deny file-read\* /u);
    expect(seatbelt.findLast((line) => line.includes("file-read"))).toContain(subpath);
    expect(seatbelt.findLast((line) => line.startsWith("(deny file-write* "))).toContain(subpath);
    // The folder that holds it is writable here, and it cannot be renamed to take the folder out of the rule.
    expect(seatbelt.findLast((line) => line.startsWith("(deny file-write-unlink"))).toContain(
      `(literal ${JSON.stringify(profile)})`,
    );

    expect(claudeWorkspaceSandbox([workspace]).filesystem).toMatchObject({ denyRead: [folder], denyWrite: [folder] });
    if (process.platform !== "win32") expect(claudeDeniedReads()).toEqual([`Read(/${folder}/**)`]);
  });

  it("does not close it for Codex, whose policy has no denied reads", () => {
    const policy = codexSandboxPolicy(
      { access: "workspace", provider: "codex", workspacePath: "/workspace" },
      "/shared",
    );
    // When this fails, Codex may have a way to refuse the read: use it, and correct docs/local-access.md.
    expect(Object.keys(policy).sort()).toEqual([
      "excludeSlashTmp",
      "excludeTmpdirEnvVar",
      "networkAccess",
      "type",
      "writableRoots",
    ]);
  });
});
