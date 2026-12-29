// Runs the update publisher (the real Worker in `wrangler dev` with a local R2 bucket) and a local
// key server with a test key, then writes as a GitHub job does. It checks:
//
// - a good token can write, and each bad token or claim gets 401 or 403 and writes nothing;
// - an existing file and commit are not replaced;
// - the channel sequence only goes up, also with two writes at the same time;
// - a body over the limit and a path that is not exact are refused;
// - the objects have the correct cache and content type metadata, and the log has no token.
//
// Run: bun run test:update-publisher
// It writes .openbot-build/update-publisher-e2e/report.json and exits non-zero on a failure. The
// bucket is in a temporary directory. It uses only local ports.
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "update-publisher");
const OUT = join(ROOT, ".openbot-build", "update-publisher-e2e");

const steps: { name: string; passed: boolean; detail?: unknown }[] = [];
function check(name: string, passed: boolean, detail?: unknown) {
  steps.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
}

const rsa = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const key = rsa();
const otherKey = rsa();
let keyLoads = 0;
const keyServer = createServer((_request, response) => {
  keyLoads += 1;
  response.end(JSON.stringify({ keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "test" }] }));
});

const listen = (server: ReturnType<typeof createNetServer>) =>
  new Promise<number>((done, fail) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") done(address.port);
      else fail(new Error("No local port."));
    }),
  );

const base64Url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

interface TokenOptions {
  claims?: { [name: string]: unknown };
  header?: { [name: string]: unknown };
  signer?: (data: string) => string;
}
const rsaSigner = (privateKey: KeyObject) => (data: string) =>
  sign("sha256", Buffer.from(data), privateKey).toString("base64url");
const tokens: string[] = [];
function token({ claims, header, signer = rsaSigner(key.privateKey) }: TokenOptions = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const data = `${base64Url({ alg: "RS256", kid: "test", typ: "JWT", ...header })}.${base64Url({
    iss: "https://token.actions.githubusercontent.com",
    aud: "pokebots-updates",
    iat: now,
    nbf: now,
    exp: now + 300,
    repository_id: "1444599877",
    ref: "refs/heads/main",
    environment: "pokebots-updates",
    event_name: "push",
    job_workflow_ref: "stevmolina/pokebots/.github/workflows/update-manifest.yml@refs/heads/main",
    ...claims,
  })}`;
  const value = `${data}.${signer(data)}`;
  tokens.push(value);
  return value;
}

const temp = await mkdtemp(join(tmpdir(), "pokebots-update-publisher-e2e-"));
const jwksPort = await listen(keyServer);
const free = createNetServer();
const port = await listen(free);
await new Promise((done) => free.close(done));

let log = "";
const worker = spawn(
  join(ROOT, "node_modules", ".bin", "wrangler"),
  [
    "dev",
    ...["--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0"],
    ...["--persist-to", join(temp, "state"), "--var", `JWKS_URL:http://127.0.0.1:${jwksPort}/jwks`],
  ],
  { cwd: APP, detached: true, env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" } },
);
worker.stdout.on("data", (chunk) => {
  log += chunk;
});
worker.stderr.on("data", (chunk) => {
  log += chunk;
});

interface Answer {
  status: number;
  body: string;
}
interface Call {
  method?: string;
  auth?: string | null;
  body?: string | Buffer;
  headers?: { [name: string]: string };
}
/** `node:http` sends the path as it is, so the Worker gets each path trick. */
function call(path: string, { method = "PUT", auth = token(), body = "", headers }: Call = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          "content-length": String(Buffer.byteLength(body)),
          ...(auth === null ? {} : { authorization: `Bearer ${auth}` }),
          ...headers,
        },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () => {
          done({ status: response.statusCode ?? 0, body: text });
          request.destroy();
        });
      },
    );
    request.on("error", fail);
    request.setTimeout(10_000, () => request.destroy(new Error(`no answer: ${method} ${path}`)));
    request.end(body);
  });
}

const file = (digit: string) => `/files/${digit.repeat(64)}.zst`;
const commit = (digit: string) => `/commits/${digit.repeat(40)}.json`;
const channel = (sequence: number | string, digit = "a") =>
  JSON.stringify({
    keyId: "test",
    payload: Buffer.from(JSON.stringify({ sequence, commit: digit.repeat(40) })).toString("base64"),
    signature: "c2lnbmF0dXJl",
  });
const CHANNEL = "/channels/main.json";

try {
  const deadline = Date.now() + 40_000;
  while (!log.includes("Ready on")) {
    if (worker.exitCode !== null || Date.now() > deadline) throw new Error(`wrangler dev did not start:\n${log}`);
    await new Promise((done) => setTimeout(done, 100));
  }

  // Refused tokens come first: the bucket must still be empty after them.
  const now = Math.floor(Date.now() / 1000);
  const publicPem = key.publicKey.export({ format: "pem", type: "spki" });
  const refusals: [string, string | null, number][] = [
    ["no token", null, 401],
    ["not a token", "abc", 401],
    ["wrong audience", token({ claims: { aud: "other" } }), 401],
    ["wrong issuer", token({ claims: { iss: "https://example.invalid" } }), 401],
    ["expired", token({ claims: { exp: now - 120 } }), 401],
    ["not yet valid", token({ claims: { nbf: now + 120 } }), 401],
    ["issued in the future", token({ claims: { iat: now + 120 } }), 401],
    ["alg none", token({ header: { alg: "none" }, signer: () => "" }), 401],
    ["alg none with a signature", token({ header: { alg: "none" } }), 401],
    [
      "HS256 with the public key",
      token({
        header: { alg: "HS256" },
        signer: (data) => createHmac("sha256", publicPem).update(data).digest("base64url"),
      }),
      401,
    ],
    ["other key", token({ signer: rsaSigner(otherKey.privateKey) }), 401],
    ["unknown kid", token({ header: { kid: "other" } }), 401],
    ["second unknown kid", token({ header: { kid: "another" } }), 401],
    ["wrong repository", token({ claims: { repository_id: "1" } }), 403],
    ["wrong ref", token({ claims: { ref: "refs/heads/other" } }), 403],
    ["wrong environment", token({ claims: { environment: "other" } }), 403],
    ["wrong event", token({ claims: { event_name: "pull_request" } }), 403],
    [
      "wrong workflow",
      token({
        claims: { job_workflow_ref: "stevmolina/pokebots/.github/workflows/other.yml@refs/heads/main" },
      }),
      403,
    ],
    [
      "workflow from another branch",
      token({
        claims: { job_workflow_ref: "stevmolina/pokebots/.github/workflows/update-manifest.yml@refs/heads/main-2" },
      }),
      403,
    ],
  ];
  for (const [name, auth, status] of refusals) {
    const answers = [
      await call(file("0"), { auth, body: "bytes" }),
      await call(commit("0"), { auth, body: "{}" }),
      await call(CHANNEL, { auth, body: channel(1000) }),
      await call("/missing", { method: "POST", auth, body: '{"keys":[]}' }),
    ];
    check(
      `refused: ${name}`,
      answers.every((answer) => answer.status === status && /^(Unauthorized|Forbidden)\.$/.test(answer.body)),
      answers.map((answer) => answer.status),
    );
  }
  check("an unknown kid loads the keys again only once in the rate limit", keyLoads <= 3, keyLoads);

  const keys = ["0", "1"].map((digit) => file(digit).slice(1));
  const missing = () => call("/missing", { method: "POST", body: JSON.stringify({ keys }) });
  check("nothing was written", (await missing()).body === JSON.stringify({ missing: keys }));

  const bytes = Buffer.alloc(8_000_000, 7);
  check("a new file", (await call(file("1"), { body: bytes })).status === 201);
  check("the same file again", (await call(file("1"), { body: "other" })).status === 200);
  check(
    "workflow_dispatch can write",
    (await call(file("2"), { auth: token({ claims: { event_name: "workflow_dispatch" } }), body: "x" })).status === 201,
  );
  check("missing lists only absent files", (await missing()).body === JSON.stringify({ missing: [keys[0]] }));
  const raced = await Promise.all([call(file("3"), { body: "first" }), call(file("3"), { body: "second" })]);
  check(
    "two writes of one file: one makes it",
    raced
      .map((answer) => answer.status)
      .sort()
      .join() === "200,201",
    raced,
  );

  check("a new commit", (await call(commit("1"), { body: '{"a":1}' })).status === 201);
  check("the same commit again", (await call(commit("1"), { body: '{"a":1}' })).status === 200);
  check("a different body for a commit", (await call(commit("1"), { body: '{"a":2}' })).status === 409);
  check("a commit that is not JSON", (await call(commit("2"), { body: "no" })).status === 400);

  check("the first channel", (await call(CHANNEL, { body: channel(5) })).status === 200);
  check("the same channel again", (await call(CHANNEL, { body: channel(5) })).status === 200);
  check("an equal sequence with other content", (await call(CHANNEL, { body: channel(5, "b") })).status === 409);
  check("an older sequence", (await call(CHANNEL, { body: channel(4) })).status === 409);
  check("a higher sequence", (await call(CHANNEL, { body: channel(6) })).status === 200);
  for (const [name, body] of [
    ["no signature", JSON.stringify({ keyId: "test", payload: "e30=" })],
    ["a payload with no sequence", JSON.stringify({ keyId: "test", payload: "e30=", signature: "c2ln" })],
    ["a sequence that is text", channel("9")],
  ] as const) {
    check(`a channel with ${name}`, (await call(CHANNEL, { body })).status === 400);
  }
  let highest = 6;
  const races: string[] = [];
  for (let round = 0; round < 10; round += 1) {
    const low = highest + 1;
    const high = highest + 2;
    const order = round % 2 === 0 ? [low, high] : [high, low];
    const answers = await Promise.all(order.map((sequence) => call(CHANNEL, { body: channel(sequence) })));
    highest = high;
    const winner = answers[order.indexOf(high)]?.status;
    // The higher write must win, so the next lower one is refused and the same one is accepted.
    const same = await call(CHANNEL, { body: channel(high) });
    if (winner !== 200 || same.status !== 200) races.push(`${order}: ${answers.map((a) => a.status)}, ${same.status}`);
  }
  check("two channel writes at once keep the higher sequence", races.length === 0, races);

  check("a JSON body over 2 MB", (await call(commit("3"), { body: `"${"a".repeat(2_000_000)}"` })).status === 413);
  const declared = await call(file("4"), { body: Buffer.alloc(90_000_001) });
  check("a file over 90 MB", declared.status === 413, declared);
  const chunked = await new Promise<number>((done, fail) => {
    const request = httpRequest(
      { host: "127.0.0.1", port, path: file("4"), method: "PUT", headers: { authorization: `Bearer ${token()}` } },
      (response) => {
        done(response.statusCode ?? 0);
        response.resume();
      },
    );
    request.on("error", fail);
    request.write("part");
    request.end();
  });
  check("a body with no Content-Length", chunked === 411, chunked);
  const tooMany = JSON.stringify({ keys: Array.from({ length: 1001 }, () => keys[0]) });
  check("more than 1000 keys", (await call("/missing", { method: "POST", body: tooMany })).status === 400);
  const commitKey = JSON.stringify({ keys: [commit("1").slice(1)] });
  check("a key that is not a file", (await call("/missing", { method: "POST", body: commitKey })).status === 400);

  const name = "5".repeat(64);
  // The runtime resolves `..` and `%2e%2e` before the Worker gets the request. So the result must
  // still be one of the exact routes.
  for (const path of [
    `/files/../${name}.zst`,
    `/files/%2E%2E/${name}.zst`,
    "/channels/main.json/../other.json",
    "/commits/%2e%2e/secret",
    `/files/..%2F${name}.zst`,
    `/files/${"A".repeat(64)}.zst`,
    `/Files/${name}.zst`,
    `//files/${name}.zst`,
    `/files//${name}.zst`,
    `/files/${name}.zst/`,
    `/files/${name}%2ezst`,
    `/files/${name}.zst?x=1`,
    "/channels/other.json",
    "/channels/",
    "/",
  ]) {
    const answer = await call(path, { body: "x" });
    check(`not found: ${path}`, answer.status === 404, answer.status);
  }
  for (const [method, path] of [
    ["GET", file("1")],
    ["DELETE", file("1")],
    ["GET", CHANNEL],
    ["POST", commit("1")],
    ["GET", "/missing"],
  ] as const) {
    const answer = await call(path, { method });
    check(`not allowed: ${method} ${path}`, answer.status === 405, answer.status);
  }

  check(
    "the log names the claim and has no token",
    log.includes('"claim":"repository_id"') && !tokens.some((value) => log.includes(value.slice(0, 60))),
  );
  check("the Worker had no internal error", !log.includes("update_publisher_error"));
} finally {
  // The negative ID stops the group: wrangler and its workerd processes.
  if (worker.pid) process.kill(-worker.pid, "SIGTERM");
  keyServer.close();
}

// Read the bucket after the Worker stopped.
await new Promise((done) => (worker.exitCode === null ? worker.once("exit", done) : done(null)));
const proxy = await getPlatformProxy<{ UPDATES: R2Bucket }>({
  configPath: join(APP, "wrangler.jsonc"),
  persist: { path: join(temp, "state", "v3") },
  envFiles: [],
});
try {
  const bucket = proxy.env.UPDATES;
  const stored = (await bucket.list()).objects.map((object) => object.key).sort();
  const expected = [
    CHANNEL.slice(1),
    commit("1").slice(1),
    ...["1", "2", "3"].map((digit) => file(digit).slice(1)),
  ].sort();
  check("the bucket has only the accepted objects", stored.join() === expected.join(), stored);
  for (const [objectKey, contentType, cacheControl] of [
    [file("1").slice(1), "application/zstd", "public, max-age=31536000, immutable"],
    [commit("1").slice(1), "application/json", "public, max-age=31536000, immutable"],
    [CHANNEL.slice(1), "application/json", "public, max-age=0, must-revalidate"],
  ] as const) {
    const metadata = (await bucket.head(objectKey))?.httpMetadata;
    check(
      `metadata of ${objectKey.split("/")[0]}`,
      metadata?.contentType === contentType && metadata.cacheControl === cacheControl,
      metadata,
    );
  }
  check("the existing file was not replaced", (await bucket.head(file("1").slice(1)))?.size === 8_000_000);
} finally {
  await proxy.dispose();
  await rm(temp, { recursive: true, force: true });
}

const failed = steps.filter((step) => !step.passed);
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed: failed.length === 0, steps }, null, 2)}\n`);
process.stdout.write(`${steps.length - failed.length}/${steps.length} checks passed\n`);
for (const step of failed) process.stdout.write(`FAILED ${step.name} ${JSON.stringify(step.detail)}\n`);
process.exit(failed.length === 0 ? 0 : 1);
