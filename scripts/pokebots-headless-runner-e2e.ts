// Short real CLI smoke for the headless runner: a real loopback home
// (routeSessionRunnerV2 with a real SessionRunnerHost and pairing store)
// plus the real CLI in scripts/pokebots-headless-runner.ts. No providers, no run.
// Writes only boolean facts to .openbot-build/runner-cli.json.
import { execFile as execFileCb } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { loadPairedHomes } from "../src/main/headless-runner-store";
import { SessionRunnerHost } from "../src/main/session-runner-host";
import { routeSessionRunnerV2 } from "../src/main/team-api/route-session-runner-v2";

const OUT = resolve(import.meta.dirname, "../.openbot-build/runner-cli.json");
const CLI = resolve(import.meta.dirname, "pokebots-headless-runner.ts");

interface CliResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number;
}

function runCli(args: readonly string[], input?: string): Promise<CliResult> {
  return new Promise((resolvePromise) => {
    const child = execFileCb(process.execPath, [CLI, ...args], { timeout: 60_000 }, (error, stdout, stderr) => {
      const code = error && "code" in error && typeof error.code === "number" ? error.code : 0;
      resolvePromise({ ok: !error, stdout: String(stdout), stderr: String(stderr), code });
    });
    child.stdin?.end(input);
  });
}

function privateTree(root: string): boolean {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if ((statSync(full).mode & 0o077) !== 0) return false;
    if (entry.isDirectory() && !privateTree(full)) return false;
  }
  return (statSync(root).mode & 0o077) === 0;
}

function runnerIdOfList(stdout: string): string | null {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const first = parsed[0];
  if (!isDynamicRecord(first) || !isString(first.runnerId)) return null;
  return first.runnerId;
}

const base = mkdtempSync(join(tmpdir(), "runner-cli-"));
const ownerStore = join(base, "owner");
const runnerDir = join(base, "runner");
const replayDir = join(base, "replay");
for (const dir of [ownerStore, runnerDir, replayDir]) mkdirSync(dir, { recursive: true, mode: 0o700 });

const facts: Record<string, boolean> = {};
function check(name: string, value: boolean): void {
  facts[name] = value;
}

async function main(): Promise<boolean> {
  const trace = JSON.stringify({
    provider: "codex",
    readings: [
      { machine: 0, reason: "rank", score: 0.6 },
      { machine: 1, reason: "selected", score: 0.25 },
      { machine: 2, reason: "PRIVATE" },
    ],
    text: "PRIVATE",
  });
  const explanation = await runCli(["explain"], `PRIVATE\n[session-runner-host] Auto placement ${trace}\n`);
  check(
    "placement",
    explanation.ok &&
      explanation.stdout.includes("Runner 1  selected (pressure 0.250)") &&
      explanation.stdout.includes("Home  another machine ranked first") &&
      !explanation.stdout.includes("PRIVATE"),
  );
  const host = new SessionRunnerHost({ storePath: null, pairingDir: ownerStore });
  host.attach({ send: () => false, agentsOnlyFor: (memberId: string) => (memberId === "owner" ? ["agent-1"] : []) });
  const pairing = host.runnerPairing();
  if (!pairing) return false;
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void routeSessionRunnerV2(
      { request, response, method: request.method ?? "POST", url },
      {
        pairing: pairing.store,
        dialOut: pairing.dialOut,
        host,
        agentsOnlyFor: () => ["agent-1"],
        singleOwner: () => "owner",
      },
    );
  });
  await new Promise<void>((resolveServer) => {
    server.listen(0, "127.0.0.1", () => resolveServer());
  });
  const address = server.address();
  const close = () =>
    new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  try {
    if (!address || typeof address === "string" || typeof address.port !== "number") return false;
    const home = `http://127.0.0.1:${address.port}`;

    const issued = await runCli(["owner", "issue", "--store-dir", ownerStore]);
    const codeMatch = issued.stdout.match(/([A-Z2-9]{4}-[A-Z2-9]{4})/);
    const code = codeMatch && isString(codeMatch[1]) ? codeMatch[1] : null;
    check("ownerIssue", issued.ok && code !== null);
    if (!code) return false;

    const joined = await runCli(
      ["join", home, "--dir", runnerDir, "--name", "cli-smoke", "--kind", "server"],
      `${code}\n`,
    );
    const homes = loadPairedHomes(runnerDir);
    const firstHome = homes.length === 1 ? homes[0] : undefined;
    const saved = firstHome && isString(firstHome.token) ? firstHome.token : null;
    check("joinStdin", joined.ok && saved?.startsWith("sr2_") === true);
    check("dirsPrivate", privateTree(base));
    if (!saved) return false;

    const reloaded = loadPairedHomes(runnerDir);
    const same = reloaded.length === 1 && reloaded[0]?.token === saved;
    check("tokenSurvivesReload", same);

    const replay = await runCli(
      ["join", home, "--dir", replayDir, "--name", "cli-smoke", "--kind", "server"],
      `${code}\n`,
    );
    check("replayFails", !replay.ok);

    const listed = await runCli(["owner", "list", "--store-dir", ownerStore, "--json"]);
    const runnerId = listed.ok ? runnerIdOfList(listed.stdout) : null;
    check("ownerList", listed.ok && runnerId !== null);
    const status = await runCli(["status", "--dir", runnerDir]);
    check("status", status.ok);
    if (!runnerId) return false;

    const revoked = await runCli(["owner", "revoke", runnerId, "--store-dir", ownerStore]);
    const state = await fetch(`${home}${SESSION_RUNNER_V2_ROUTES.state}`, {
      method: "POST",
      headers: { authorization: `Bearer ${saved}`, "content-type": "application/json" },
      body: JSON.stringify({ runnerId, available: true, machineName: "cli-smoke", providers: [], kind: "server" }),
    });
    check("revokeRejectsToken", revoked.ok && state.status === 401);

    const left = await runCli(["leave", home, "--dir", runnerDir]);
    check("leave", left.ok && loadPairedHomes(runnerDir).length === 0);

    return Object.values(facts).every(Boolean);
  } finally {
    host.detach();
    await close();
  }
}

const passed = await main().catch(() => false);
mkdirSync(resolve(import.meta.dirname, "../.openbot-build"), { recursive: true });
writeFileSync(OUT, `${JSON.stringify({ passed, facts })}\n`);
process.stdout.write(
  `${passed ? "PASS" : "FAIL"} ${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length} checks\n`,
);
process.exit(passed ? 0 : 1);
