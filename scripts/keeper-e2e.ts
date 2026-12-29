// The keeper of a Docker server (docs/docker.md#agents-that-run-through-an-update): real Docker, real
// Compose, the real `docker/vps-update/openbot-vps-update`, `compose.keeper.yaml`,
// `scripts/hosting/openbot-keeper` and the real runner, with a fake Codex CLI. The app container runs
// the real agent service under Bun in place of Electron: it answers the control socket as main does,
// and on SIGTERM it takes the same choice as main (`updateKeepsAgents`).
//
// It needs a local Pokebots server image (KEEPER_E2E_IMAGE, default openbot-vps:current), which has
// 1.5 GB, and takes some minutes, so CI does not run it. Every container, volume and image tag that it
// makes has the prefix `pb-keeper-test`, and it removes them.
//
// It checks that a turn goes on with no lost and no repeated text through: a shell install, a rollback,
// and a script that is killed during an install; that a killed keeper, a plain stop and a reboot end
// the turn and the server comes back; that an idle install makes the keeper again; that the keeper
// refuses a wrong request; and that with no keeper the providers run in the app.
//
//   bun run build && bun scripts/keeper-e2e.ts
//
// The report is `.openbot-build/keeper-e2e/report.json`.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { updateKeepsAgents } from "../src/main/keeper-mode";
import { FAKE_CODEX, hostProcess, until } from "./runner-e2e-harness";
import { run, type Step } from "./runner-fake-claude";

const root = resolve(import.meta.dirname, "..");
const reportRoot = join(root, ".openbot-build", "keeper-e2e");
const work = join(reportRoot, "work");
const data = join(work, "data");
const stack = join(work, "stack");
const update = join(work, "update");
const image = process.env.KEEPER_E2E_IMAGE ?? "openbot-vps:current";
const PREFIX = "pb-keeper-test";
const APP = `${PREFIX}-openbot-1`;
const KEEPER = `${PREFIX}-keeper-1`;
/** The folder of the app of the test, below `/data/.config` as the keeper permits. */
const PROFILE = "/data/.config/e2e";
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

// ---------------------------------------------------------------------------------------------------
// The app container: stands in for Electron main around the agent service of the harness.
// ---------------------------------------------------------------------------------------------------

async function appProcess(script: string): Promise<void> {
  const child: ChildProcess = spawn(process.execPath, [import.meta.filename, "host", PROFILE, script, "codex"], {
    env: {
      ...process.env,
      HOME: `${PROFILE}/home`,
      CODEX_HOME: `${PROFILE}/home/.codex`,
      OPENBOT_CODEX_PATH: `${PROFILE}/codex`,
      FAKE_CODEX_LOG: `${PROFILE}/protocol.jsonl`,
      TEST_KEEPER_DIR: "/data/.config/openbot-container/keeper",
      TEST_INSTALL_ROOT: "/data/.openbot/runner",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const replies = new Map<number, (message: unknown) => void>();
  const ready = Promise.withResolvers<void>();
  assert.ok(child.stdout);
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.startsWith("@@host ")) return void process.stdout.write(`${line}\n`);
    const message = JSON.parse(line.slice(7));
    if (message.event === "ready") ready.resolve();
    else replies.get(message.id)?.(message);
  });
  let commands = 0;
  const call = (command: string, args: Record<string, string> = {}) =>
    new Promise<unknown>((done) => {
      const id = ++commands;
      replies.set(id, done);
      child.stdin?.write(`${JSON.stringify({ id, command, args })}\n`);
    });
  let isReady = false;
  void ready.promise.then(() => {
    isReady = true;
  });
  const status = async () => {
    if (!isReady) return "starting=1\n";
    const work = await call("work");
    const result = isDynamicRecord(work) && isDynamicRecord(work.result) ? work.result : {};
    const idle = (value: unknown) => (Array.isArray(value) && value.length === 0 ? "true" : "false");
    // A bad build answers and takes the turns over, but never comes online.
    const server = process.env.KEEPER_E2E_BAD ? "starting" : "online";
    return `version=1\nserver=${server}\nrestart_ready=${idle(result.all)}\nupdate_ready=${idle(result.update)}\n`;
  };
  const fetch = async (request: Request) => {
    if (new URL(request.url).pathname === "/v1/status") return new Response(await status());
    await ready.promise;
    const { command, args } = await request.json();
    return Response.json(await call(command, args));
  };
  // The first is where the update script asks, the second where this test asks.
  for (const unix of ["/run/openbot/control.sock", `${PROFILE}/control.sock`]) {
    await rm(unix, { force: true });
    Bun.serve({ unix, fetch });
  }
  process.once("SIGTERM", () => {
    // As `before-quit` in src/main/index.ts.
    const command = updateKeepsAgents() ? "restart" : "quit";
    process.stdout.write(`app: stop (${command})\n`);
    child.once("exit", () => process.exit(0));
    void call(command);
  });
}

// ---------------------------------------------------------------------------------------------------
// The test.
// ---------------------------------------------------------------------------------------------------

function sh(command: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function docker(...args: string[]): string {
  const result = sh("docker", args);
  if (result.status !== 0) throw new Error(`docker ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

const compose = (...args: string[]) => {
  const result = sh("docker", ["compose", "--project-directory", stack, ...args], {
    COMPOSE_FILE: ["compose.yaml", "compose.keeper.yaml", "test.yaml"].map((file) => join(stack, file)).join(":"),
  });
  if (result.status !== 0) throw new Error(`compose ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
};

/** The reply of one command of the harness, with its `result`. */
async function call(command: string, args: Record<string, string> = {}): Promise<DynamicRecord> {
  const response = await fetch("http://app/cmd", {
    unix: join(data, ".config/e2e/control.sock"),
    method: "POST",
    body: JSON.stringify({ command, args }),
    signal: AbortSignal.timeout(20_000),
  });
  const reply = await response.json();
  assert.ok(isDynamicRecord(reply) && !reply.error, JSON.stringify(reply));
  return reply;
}

const appStatus = () =>
  sh("docker", [
    "exec",
    APP,
    "curl",
    "-s",
    "--max-time",
    "5",
    "--unix-socket",
    "/run/openbot/control.sock",
    "http://localhost/v1/status",
  ]).stdout;
const up = () => until("the app answers", () => appStatus().includes("version=1"));

const protocol = (): DynamicRecord[] => {
  const file = join(data, ".config/e2e/protocol.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
};
const turns = () => protocol().filter((entry) => entry.turn).length;
const openGate = (name: string) => writeFileSync(join(data, ".config/e2e", `gate-${name}`), "");

interface Chat {
  text: string[];
  activeTurnId: string | null;
  interrupted: number;
}

async function chat(agentId: string): Promise<Chat> {
  const state = (await call("state", { agentId })).result;
  assert.ok(isDynamicRecord(state) && Array.isArray(state.text) && Array.isArray(state.messages));
  assert.ok(Array.isArray(state.queue));
  const interrupted = [...state.messages, ...state.queue].filter(
    (entry) => isDynamicRecord(entry) && entry.status === "interrupted",
  ).length;
  return {
    text: state.text.filter(isString),
    activeTurnId: isString(state.activeTurnId) ? state.activeTurnId : null,
    interrupted,
  };
}

async function createAgent(name: string): Promise<string> {
  const id = String((await call("create", { name })).result);
  await until(`the first turn of ${name}`, async () => (await chat(id)).activeTurnId === null && turns() > 0);
  return id;
}

let gateCount = 0;

/** A turn that waits at a gate with "one " said. `finish` opens it and gives what came. */
async function startTurn(agentId: string) {
  const gate = `t${++gateCount}`;
  const before = turns();
  const steps: Step[] = [
    ["delta", "one "],
    ["gate", gate],
    ["delta", "two"],
  ];
  await call("send", { agentId, text: run(...steps) });
  await until("the turn waits", () => protocol().some((entry) => entry.waits === gate));
  await until("the first words", async () => (await chat(agentId)).text.at(-1) === "one ");
  return {
    finish: async () => {
      openGate(gate);
      const done = await until("the end of the turn", async () => {
        const state = await chat(agentId);
        return state.activeTurnId === null && state.text.at(-1) === "one two" && state;
      });
      assert.equal(turns(), before + 1, "No second turn/start.");
      return done;
    },
  };
}

const id = (name: string) => docker("inspect", "--format", "{{.Id}}", name);
const startedAt = (name: string) => docker("inspect", "--format", "{{.State.StartedAt}}", name);
const runnerPids = () => sh("docker", ["exec", KEEPER, "pgrep", "-f", "[p]okebots-runner\\.js --dir="]).stdout;
const lastInstall = () =>
  JSON.parse(readFileSync(join(update, "host/installs.log"), "utf8").trim().split("\n").at(-1) ?? "{}");

function scriptEnv() {
  return { OPENBOT_VPS_UPDATE_CONFIG: join(work, "update.env") };
}

const updateScript = join(root, "docker/vps-update/openbot-vps-update");

/** Stages the other image than the one that runs. */
async function stage(tag?: "bad" | "next"): Promise<void> {
  const running = docker("inspect", "--format", "{{.Image}}", APP);
  const imageId = (name: string) => docker("image", "inspect", "--format", "{{.Id}}", `${PREFIX}:${name}`);
  const next = tag ?? (running === imageId("new") ? "old" : "new");
  await writeFile(join(update, "host/staged-image"), `${imageId(next)}\n`);
  await writeFile(join(update, "status/staged.ready"), "0.73.0 0000002\n");
  await rm(join(update, "host/failed-image"), { force: true });
}

async function install(tag?: "bad" | "next") {
  await stage(tag);
  const started = performance.now();
  const result = sh("bash", [updateScript, "install"], scriptEnv());
  return { ...result, seconds: Math.round((performance.now() - started) / 100) / 10 };
}

async function prepare(): Promise<void> {
  await rm(work, { recursive: true, force: true });
  for (const path of ["data/.config/e2e/home", "stack", "update/requests", "update/status", "update/host", "backups"])
    await mkdir(join(work, path), { recursive: true });
  await chmod(work, 0o755);
  await writeFile(join(data, ".config/e2e/codex"), FAKE_CODEX.replace("/usr/bin/env node", "/usr/local/bin/bun"), {
    mode: 0o755,
  });
  // Three builds of one image: only the settings differ, so no layer is added.
  for (const [tag, revision, extra] of [
    ["old", "0000001", []],
    ["new", "0000002", []],
    ["bad", "0000003", ["--change", "ENV KEEPER_E2E_BAD=1"]],
    ["next", "0000004", []],
  ] as const) {
    docker("create", "--name", `${PREFIX}-label`, image);
    docker(
      "commit",
      "--change",
      `LABEL run.pokebots.keeper=1 run.pokebots.state-schema=1-1 org.opencontainers.image.revision=${revision}`,
      ...extra,
      `${PREFIX}-label`,
      `${PREFIX}:${tag}`,
    );
    docker("rm", `${PREFIX}-label`);
  }
  for (const tag of ["current", "keeper"]) docker("tag", `${PREFIX}:old`, `${PREFIX}:${tag}`);
  const hosting = "/opt/OpenBot/app/resources/hosting";
  await writeFile(
    join(stack, "compose.yaml"),
    JSON.stringify({
      name: PREFIX,
      services: {
        openbot: {
          image: `${PREFIX}:current`,
          pull_policy: "never",
          restart: "unless-stopped",
          network_mode: "none",
          shm_size: "1g",
          stop_grace_period: "30s",
          security_opt: [`seccomp=${join(root, "docker/seccomp.json")}`, "no-new-privileges:true"],
          volumes: [
            `${data}:/data`,
            `${root}:${root}:ro`,
            `${process.execPath}:/usr/local/bin/bun:ro`,
            `${join(root, "scripts/hosting/openbot-keeper")}:${hosting}/openbot-keeper:ro`,
          ],
        },
      },
    }),
  );
  // The file that `setup` installs, as it is.
  await writeFile(
    join(stack, "compose.keeper.yaml"),
    readFileSync(join(root, "docker/vps-update/compose.keeper.yaml"), "utf8"),
  );
  await writeFile(
    join(stack, "test.yaml"),
    JSON.stringify({
      services: {
        keeper: { image: `${PREFIX}:keeper` },
        openbot: {
          entrypoint: [
            "/usr/bin/tini",
            "-s",
            "--",
            "/usr/local/bin/bun",
            import.meta.filename,
            "app",
            join(root, "out/main/pokebots-runner.js"),
          ],
          volumes: [
            `${update}/requests:/var/lib/openbot-update/requests`,
            `${update}/status:/var/lib/openbot-update/status:ro`,
          ],
        },
      },
    }),
  );
  await writeFile(join(stack, ".env"), `COMPOSE_FILE=compose.yaml:compose.keeper.yaml:test.yaml\n`);
  // No download and no prune: this run must not change the images of this computer.
  await writeFile(
    join(work, "docker"),
    `#!/bin/bash\ncase "$1 $2" in "pull "* | "image prune") exit 0 ;; esac\nexec docker "$@"\n`,
    { mode: 0o755 },
  );
  await writeFile(
    join(work, "update.env"),
    [
      "KEEPER=1",
      `DOCKER=${join(work, "docker")}`,
      `STACK_DIR=${stack}`,
      `CONTAINER_NAME=${APP}`,
      `IMAGE_REF=${PREFIX}:new`,
      `CURRENT_TAG=${PREFIX}:current`,
      `PREVIOUS_TAG=${PREFIX}:previous`,
      `STAGED_TAG=${PREFIX}:staged`,
      `KEEPER_TAG=${PREFIX}:keeper`,
      `UPDATE_DIR=${update}`,
      `BACKUP_DIR=${work}/backups`,
      `LOCK_FILE=${work}/lock`,
      `PRUNE_LOCK_FILE=${work}/prune-lock`,
      `PULL_SPACE_DIR=${work}`,
      "HEALTH_TIMEOUT_SECONDS=15",
      "ACCOUNT_OUTAGE_TIMEOUT_SECONDS=15",
      "ACCOUNT_SERVICE_URL=http://127.0.0.1:9",
    ].join("\n"),
  );
}

async function cases(): Promise<void> {
  compose("up", "--detach");
  await up();
  writeFileSync(join(update, "host/server-state"), "online\n");
  const agent = await createAgent("Keeper");

  const check = async (name: string, body: () => Promise<string>) => {
    try {
      const detail = await body();
      results.push({ name, ok: true, detail });
      process.stdout.write(`pass ${name}: ${detail}\n`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      results.push({ name, ok: false, detail });
      process.stdout.write(`FAIL ${name}: ${detail}\n${sh("docker", ["logs", "--tail", "30", APP]).stdout}\n`);
      throw error;
    }
  };

  await check("a turn goes on through an install", async () => {
    const turn = await startTurn(agent);
    const keeper = id(KEEPER);
    const runner = runnerPids();
    assert.ok(runner, "A runner is in the keeper.");
    const app = id(APP);
    const result = await install();
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(id(APP), app, "The app container is new.");
    assert.equal(id(KEEPER), keeper, "The keeper stays while agents work in it.");
    assert.equal(runnerPids(), runner, "The same runner.");
    const state = await turn.finish();
    assert.equal(state.interrupted, 0);
    assert.ok(!existsSync(join(update, "status/keep-agents")), "The marker is gone.");
    return `0 interrupted, text "${state.text.at(-1)}", ${lastInstall().downtimeSeconds} s from stop to online`;
  });

  await check("a turn goes on through a rollback", async () => {
    const turn = await startTurn(agent);
    const before = docker("inspect", "--format", "{{.Image}}", APP);
    const result = await install("bad");
    assert.notEqual(result.status, 0);
    await up();
    assert.equal(docker("inspect", "--format", "{{.Image}}", APP), before, "The earlier build runs again.");
    assert.equal(lastInstall().result, "rolled-back");
    const state = await turn.finish();
    assert.equal(state.interrupted, 0);
    return `rolled back, 0 interrupted, text "${state.text.at(-1)}"`;
  });

  await check("a turn goes on when the script is killed after the stop", async () => {
    const turn = await startTurn(agent);
    await stage();
    const script = spawn("bash", [updateScript, "install"], {
      env: { ...process.env, ...scriptEnv() },
      stdio: "ignore",
      detached: true,
    });
    assert.ok(script.pid);
    const gone = new Promise((done) => script.once("exit", done));
    await until("the app container stopped", () => {
      const state = sh("docker", ["inspect", "--format", "{{.State.Running}}", APP]);
      return state.stdout === "false" || state.status !== 0;
    });
    // The group of the script that this test started.
    process.kill(-script.pid, "SIGKILL");
    await gone;
    const repaired = sh("bash", [updateScript, "resume"], scriptEnv());
    assert.equal(repaired.status, 0, repaired.stderr);
    await up();
    const state = await turn.finish();
    assert.equal(state.interrupted, 0);
    return `repaired by resume, 0 interrupted, text "${state.text.at(-1)}"`;
  });

  await check("an install with no work makes the keeper again", async () => {
    const keeper = id(KEEPER);
    // A build that the keeper does not run yet.
    const result = await install("next");
    assert.equal(result.status, 0, result.stderr);
    await up();
    assert.notEqual(id(KEEPER), keeper, result.stderr);
    const turn = await startTurn(agent);
    await turn.finish();
    return `new keeper, a new turn runs, ${lastInstall().downtimeSeconds} s from stop to online`;
  });

  await check("the keeper refuses a wrong request", async () => {
    const folder = join(data, ".openbot/runner", "a".repeat(64));
    await mkdir(folder, { recursive: true });
    for (const file of ["bun", "pokebots-runner.js"]) await writeFile(join(folder, file), "#!/bin/false\n");
    const line = ["start", "/data/.config/refused/runner", "a".repeat(64), "/usr/local/bin/bun"].join("\t");
    docker(
      "exec",
      KEEPER,
      "bash",
      "-c",
      'printf "%s\\n" "$1" >/data/.config/openbot-container/keeper/requests',
      "_",
      line,
    );
    await until("the refusal", () => sh("docker", ["logs", KEEPER]).stderr.includes("hash does not match"));
    assert.ok(!existsSync(join(data, ".config/refused")));
    return "a build with a wrong hash does not start";
  });

  await check("a plain stop ends the agents", async () => {
    const turn = await startTurn(agent);
    compose("stop", "openbot");
    assert.equal(runnerPids(), "", "No runner is left.");
    assert.ok(sh("docker", ["logs", APP]).stdout.includes("app: stop (quit)"));
    sh("bash", [updateScript, "resume"], scriptEnv());
    assert.equal(docker("inspect", "--format", "{{.State.Running}}", APP), "false", "A stop by a person stays.");
    compose("start", "openbot");
    await up();
    const state = await until("an idle chat", async () => {
      const value = await chat(agent);
      return value.activeTurnId === null && value.interrupted > 0 && value;
    });
    void turn;
    return `the runner ended; the turn is interrupted (${state.interrupted}), as with no keeper`;
  });

  // What the keeper timer of the host runs. Docker does not try a failed start of the app again.
  const timer = () => sh("bash", [updateScript, "resume"], scriptEnv());

  await check("a killed keeper: the server comes back and a new turn runs", async () => {
    await startTurn(agent);
    const before = startedAt(APP);
    sh("docker", ["exec", KEEPER, "pkill", "-9", "-f", "^/bin/bash .*openbot-keeper"]);
    await until("the app starts again", () => {
      timer();
      return startedAt(APP) !== before && appStatus().includes("version=1");
    });
    await until("an idle chat", async () => (await chat(agent)).activeTurnId === null);
    const turn = await startTurn(agent);
    await turn.finish();
    return "the turn ended with the keeper; Docker or the timer started the app again";
  });

  await check("a reboot where the app starts before the keeper", async () => {
    compose("stop");
    assert.notEqual(sh("docker", ["start", APP]).status, 0, "The app cannot start with no keeper.");
    docker("start", KEEPER);
    const repaired = timer();
    assert.equal(repaired.status, 0, repaired.stderr);
    await up();
    const turn = await startTurn(agent);
    await turn.finish();
    return "the timer starts the app, and a new turn runs";
  });
}

async function noKeeper(): Promise<void> {
  // The harness on this computer, told to use a keeper that is not there.
  const folder = join(work, "none");
  await mkdir(folder, { recursive: true });
  const fake = join(folder, "codex");
  await writeFile(fake, FAKE_CODEX.replace("/usr/bin/env node", process.execPath), { mode: 0o755 });
  const child = spawn(
    process.execPath,
    [import.meta.filename, "host", folder, join(root, "out/main/pokebots-runner.js"), "codex"],
    {
      env: {
        ...process.env,
        HOME: join(folder, "home"),
        CODEX_HOME: join(folder, "home/.codex"),
        OPENBOT_CODEX_PATH: fake,
        FAKE_CODEX_LOG: join(folder, "protocol.jsonl"),
        TEST_KEEPER_DIR: join(folder, "no-keeper"),
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const lines: string[] = [];
  for (const stream of [child.stdout, child.stderr])
    createInterface({ input: stream }).on("line", (line) => lines.push(line));
  try {
    await until("the host", () => {
      if (child.exitCode !== null) throw new Error(lines.slice(-20).join("\n"));
      return lines.some((line) => line.includes('"ready"'));
    });
    child.stdin.write(`${JSON.stringify({ id: 1, command: "create", args: { name: "Alone" } })}\n`);
    await until("a turn in the app", () => {
      const file = join(folder, "protocol.jsonl");
      return existsSync(file) && readFileSync(file, "utf8").includes('"completed"');
    });
    const [turn] = readFileSync(join(folder, "protocol.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.includes('"turn"'))
      .map((line) => JSON.parse(line));
    const ok = turn.parent === child.pid;
    const detail = ok ? "the CLI is a child of the app" : `parent ${turn.parent}, app ${child.pid}`;
    results.push({ name: "with no keeper the providers run in the app", ok, detail });
    process.stdout.write(`${ok ? "pass" : "FAIL"} with no keeper the providers run in the app: ${detail}\n`);
  } finally {
    child.kill("SIGKILL");
  }
}

function cleanUp(): void {
  const names = sh("docker", ["ps", "--all", "--format", "{{.Names}}"]).stdout.split("\n");
  for (const name of names) if (name.startsWith(PREFIX)) sh("docker", ["rm", "--force", name]);
  sh("docker", ["volume", "rm", `${PREFIX}_openbot-keeper-tmp`]);
  for (const tag of ["old", "new", "bad", "next", "current", "previous", "staged", "keeper"])
    sh("docker", ["image", "rm", `${PREFIX}:${tag}`]);
}

async function test(): Promise<void> {
  cleanUp();
  try {
    await prepare();
    await noKeeper();
    await cases();
  } finally {
    cleanUp();
    await rm(data, { recursive: true, force: true });
    await mkdir(reportRoot, { recursive: true });
    await writeFile(join(reportRoot, "report.json"), `${JSON.stringify(results, null, 2)}\n`);
    const failed = results.filter((result) => !result.ok);
    process.stdout.write(`${results.length - failed.length}/${results.length} passed\n`);
    if (failed.length > 0) process.exitCode = 1;
  }
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === "app") await appProcess(rest[0] ?? "");
else if (mode === "host") await hostProcess(rest[0] ?? "", rest[1] ?? "", "codex");
else await test();
