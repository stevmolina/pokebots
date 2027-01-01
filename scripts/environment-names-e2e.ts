// `bun run test:environment-names`: a setting works as `POKEBOTS_<name>` and as `OPENBOT_<name>`.
// It runs the real startup import of the app, the real service scripts and the real `openbot` command
// with each name. It needs no account and no network, and writes only under a temporary folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = await mkdtemp(join(tmpdir(), "pokebots-environment-names-"));
const passed: string[] = [];
const pass = (name: string): void => {
  passed.push(name);
  process.stdout.write(`PASS ${name}\n`);
};
const run = (command: string[], env: Record<string, string>) =>
  spawnSync(command[0] ?? "", command.slice(1), {
    env: { PATH: process.env["PATH"] ?? "", HOME: root, ...env },
    encoding: "utf8",
  });

// 1. The first import of the app.
const startup = `
import "./src/main/service-endpoint-environment";
const names = ["SERVER", "HOSTED_CLAIM", "CODEX_PATH", "RUNNER"];
process.stdout.write(JSON.stringify(names.map((name) => [process.env["OPENBOT_" + name] ?? null, process.env["POKEBOTS_" + name] ?? null])));
`;
const read = (env: Record<string, string>): string => {
  const result = run([process.execPath, "--no-env-file", "-e", startup], env);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const newNames = { POKEBOTS_SERVER: "1", POKEBOTS_HOSTED_CLAIM: "claim", POKEBOTS_CODEX_PATH: "/new/codex" };
const oldNames = { OPENBOT_SERVER: "1", OPENBOT_HOSTED_CLAIM: "claim", OPENBOT_CODEX_PATH: "/new/codex" };
const expected = JSON.stringify([
  ["1", null],
  ["claim", null],
  ["/new/codex", null],
  [null, null],
]);
assert.equal(read(newNames), expected);
pass("the app reads the new names, and no copy of a secret stays under the new name");
assert.equal(read(oldNames), expected);
pass("the app reads the old names");
assert.equal(read({ ...oldNames, OPENBOT_CODEX_PATH: "/old/codex", ...newNames }), expected);
pass("the new name wins over the old one");
assert.equal(
  read({ POKEBOTS_RUNNER: "x" }),
  JSON.stringify([
    [null, null],
    [null, null],
    [null, null],
    [null, "x"],
  ]),
);
pass("another POKEBOTS_ variable stays as it is");

// 2. The hosted server env file keeps the old names for an installed server.
const hostId = "00000000-0000-4000-8000-000000000000";
for (const prefix of ["POKEBOTS", "OPENBOT"]) {
  const home = join(root, prefix);
  await mkdir(home, { recursive: true });
  const result = run(["bash", "scripts/hosting/openbot-hosted-env"], {
    HOME: home,
    [`${prefix}_HOSTED_HOST_ID`]: hostId,
    [`${prefix}_HOSTED_CLAIM`]: "synthetic-claim",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(join(home, ".config/openbot-hosted/env"), "utf8"),
    `OPENBOT_HOSTED_HOST_ID=${hostId}\nOPENBOT_HOSTED_CLAIM=synthetic-claim\n`,
  );
}
pass("openbot-hosted-env takes both names and writes the old ones");

// 3. The agent screen script.
for (const prefix of ["POKEBOTS", "OPENBOT"]) {
  const state = join(root, `screens-${prefix}`);
  const result = run(["bash", "scripts/hosting/openbot-agent-screen", "assign", "agent-1"], {
    [`${prefix}_AGENT_SCREEN_STATE`]: state,
    [`${prefix}_AGENT_SCREEN_RUNTIME`]: join(root, `runtime-${prefix}`),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(state, "agent-1")), `${prefix}: no screen state in the named folder`);
}
pass("openbot-agent-screen takes both names");

// 4. The `openbot` command and the wake script find the automation folder. A local server stands
// in for the app: a request reaches it only when the script read the `url` file of that folder.
const requests: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    requests.push(pathname);
    // `list` reads a list of agents; the wake script reads the run that it started.
    if (pathname === "/v1/agents") return Response.json([]);
    return Response.json({ runId: "run-1", status: "succeeded" }, { status: request.method === "POST" ? 202 : 200 });
  },
});
for (const prefix of ["POKEBOTS", "OPENBOT"]) {
  const folder = join(root, `automation-${prefix}`);
  await mkdir(folder, { recursive: true });
  await Bun.write(join(folder, "url"), server.url.origin);
  await Bun.write(join(folder, "token"), "synthetic-token");
  await Bun.write(join(folder, "headers"), "Authorization: Bearer synthetic-token\n");
  const env = { PATH: process.env["PATH"] ?? "", HOME: root, [`${prefix}_AUTOMATION_DIR`]: folder };
  for (const command of [
    [process.execPath, "resources/cli/openbot-cli.mjs", "list"],
    ["sh", "resources/cli/wake.sh", "agent-1", "routine-1", "key-1", "done"],
  ]) {
    const before = requests.length;
    const child = Bun.spawn(command, { env, stdout: "pipe", stderr: "pipe", timeout: 20_000 });
    const code = await child.exited;
    assert.equal(
      code,
      0,
      `${prefix} ${command[1]} ${code}: ${await new Response(child.stderr).text()}${await new Response(child.stdout).text()}`,
    );
    assert.ok(requests.length > before, `${prefix}: no request reached the app`);
  }
}
await server.stop(true);
pass("the openbot command and wake.sh take both names");

await mkdir(".openbot-build", { recursive: true });
await Bun.write(".openbot-build/environment-names-e2e.json", `${JSON.stringify({ passed }, null, 2)}\n`);
await rm(root, { recursive: true, force: true });
