// Runs `testflight-beta.ts` as the workflow runs it, against a local App Store Connect API that checks
// the signature of each request.
import { execFile } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const GROUP = "9dc02c4f-0638-45c9-8329-996e69c01e12";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

interface World {
  /** One state for each read. The last one stays. */
  processing: string[];
  state: string;
  /** The state after the beta review submission. */
  afterSubmit: string;
  notes: string;
  inGroup: boolean;
  /** The first reads that fail with 503. */
  faults: number;
  denied: boolean;
  writes: string[];
}

const fresh = (changes: Partial<World> = {}): World => ({
  processing: ["VALID"],
  state: "READY_FOR_BETA_SUBMISSION",
  afterSubmit: "IN_BETA_TESTING",
  notes: "",
  inGroup: false,
  faults: 0,
  denied: false,
  writes: [],
  ...changes,
});
let world = fresh();

function signed(header: string | undefined): boolean {
  const [head, body, signature] = (header ?? "").replace("Bearer ", "").split(".");
  if (!head || !body || !signature) return false;
  const claims: { aud: string; iss: string } = JSON.parse(Buffer.from(body, "base64url").toString());
  const key = { key: keys.publicKey, dsaEncoding: "ieee-p1363" as const };
  return (
    claims.aud === "appstoreconnect-v1" &&
    claims.iss === "issuer" &&
    verify("sha256", Buffer.from(`${head}.${body}`), key, Buffer.from(signature, "base64url"))
  );
}

const server = createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += String(part);
  const url = new URL(request.url ?? "/", "http://localhost");
  const answer = (status: number, data?: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(data === undefined ? "" : JSON.stringify({ data }));
  };
  if (!signed(request.headers.authorization)) return answer(401);
  if (request.method === "GET") {
    if (world.faults > 0) {
      world.faults -= 1;
      return answer(503);
    }
    if (url.pathname === "/v1/builds") {
      if (url.searchParams.has("filter[betaGroups]")) return answer(200, world.inGroup ? [{ id: "b1" }] : []);
      const state = world.processing.length > 1 ? world.processing.shift() : world.processing[0];
      return answer(200, state === "" ? [] : [{ id: "b1", attributes: { processingState: state } }]);
    }
    if (url.pathname.endsWith("/buildBetaDetail")) {
      return answer(200, { id: "b1", attributes: { externalBuildState: world.state } });
    }
    return answer(200, [{ id: "l1", attributes: { locale: "en-US", whatsNew: world.notes || null } }]);
  }
  world.writes.push(`${request.method} ${url.pathname} ${body}`);
  if (world.denied) return answer(403);
  if (url.pathname === `/v1/betaGroups/${GROUP}/relationships/builds`) world.inGroup = true;
  if (url.pathname === "/v1/betaAppReviewSubmissions") world.state = world.afterSubmit;
  return answer(
    url.pathname.includes("relationships") ? 204 : 200,
    url.pathname.includes("relationships") ? undefined : {},
  );
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;

function run(next: World, build = "9101", waitMinutes = "0.05"): Promise<{ code: number; output: string }> {
  world = next;
  const env = {
    PATH: process.env.PATH ?? "",
    APPLE_API_KEY_P8: pem,
    APPLE_API_KEY_ID: "key",
    APPLE_API_ISSUER: "issuer",
    TESTFLIGHT_NOTES: "New sidebar (#1)",
    TESTFLIGHT_API_URL: `http://127.0.0.1:${port}`,
    TESTFLIGHT_POLL_MS: "20",
    TESTFLIGHT_WAIT_MINUTES: waitMinutes,
  };
  return new Promise((done) => {
    execFile("node", ["scripts/testflight-beta.ts", build], { cwd: ROOT, env }, (error, stdout, stderr) =>
      done({ code: error ? 1 : 0, output: stdout + stderr }),
    );
  });
}

let failed = 0;
function check(name: string, passed: boolean, detail: unknown): void {
  process.stdout.write(`${passed ? "ok  " : "FAIL"} ${name}\n`);
  if (passed) return;
  failed += 1;
  process.stderr.write(`${JSON.stringify(detail)}\n`);
}
const wrote = (part: string) => world.writes.some((write) => write.includes(part));

let result = await run(fresh({ processing: ["", "PROCESSING", "VALID"], faults: 1 }));
check(
  "a new build waits for Apple, then goes to the group and to the review",
  result.code === 0 &&
    world.inGroup &&
    wrote("betaAppReviewSubmissions") &&
    wrote("New sidebar (#1)") &&
    wrote("autoNotify"),
  { result, writes: world.writes },
);

result = await run(fresh({ state: "IN_BETA_TESTING", inGroup: true, notes: "By hand" }));
check(
  "a build that testers have stays as it is",
  result.code === 0 && !wrote("relationships/builds") && !wrote("betaAppReviewSubmissions") && !wrote("whatsNew"),
  { result, writes: world.writes },
);

result = await run(fresh({ afterSubmit: "WAITING_FOR_BETA_REVIEW" }));
check("a build in review passes and says so", result.code === 0 && result.output.includes("beta review"), result);

result = await run(fresh({ processing: ["INVALID"] }));
check("a build that Apple refuses fails", result.code === 1 && result.output.includes("INVALID"), result);

result = await run(fresh({ afterSubmit: "BETA_REJECTED" }));
check("a rejected build fails", result.code === 1 && result.output.includes("BETA_REJECTED"), result);

result = await run(fresh({ denied: true }));
check("a key with no permission fails", result.code === 1 && result.output.includes("403"), result);

result = await run(fresh({ processing: ["PROCESSING"] }), "9101", "0.005");
check(
  "a build that Apple does not process in time fails",
  result.code === 1 && result.output.includes("took more"),
  result,
);

result = await run(fresh(), "x");
check("a wrong build number writes nothing", result.code === 1 && world.writes.length === 0, result);

server.close();
process.exitCode = failed === 0 ? 0 : 1;
