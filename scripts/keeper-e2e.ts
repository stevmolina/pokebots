// The keeper of a Docker server (docs/docker.md#agents-that-run-through-an-update): real Docker, real
// Compose, the real `docker/vps-update/openbot-vps-update`, `compose.keeper.yaml`,
// `scripts/hosting/openbot-keeper` and the real runner, with fake CLIs. The app container runs
// the real agent service under Bun in place of Electron: it answers the control socket as main does,
// and on SIGTERM it takes the same choice as main (`updateKeepsAgents`).
//
// It needs a local Pokebots server image (KEEPER_E2E_IMAGE, default openbot-vps:current), which has
// 1.5 GB. GitHub runs it on each new server image before the image is published
// (.github/workflows/server-image.yml). Every container, volume and image tag that it makes has the
// prefix `pb-keeper-test`, and it removes them.
//
// It checks that a turn goes on with no lost and no repeated text through: a shell install, a rollback,
// and a script that is killed during an install. For Codex, Claude and OpenCode: the CLI goes on while no
// app runs, what the turn did happened one time, and a shell command that an agent detached goes on through
// an install, during the turn and after its end. For Grok, which the runner does not hold: an install
// waits for its turn. It also checks that a killed keeper, a plain stop and a reboot end
// the turn and the server comes back; that an idle install makes the keeper again; that the keeper
// refuses a wrong request; and that with no keeper the providers run in the app.
//
//   bun run build && bun scripts/keeper-e2e.ts
//
// The report is `.openbot-build/keeper-e2e/report.json`.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { updateKeepsAgents } from "../src/main/keeper-mode";
import { FAKE_CODEX, type HostProvider, hostProcess, providerArgument, until } from "./runner-e2e-harness";
import { FAKE_CLAUDE, run, type Step } from "./runner-fake-claude";
import { FAKE_OPENCODE } from "./runner-fake-opencode";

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
/** The fakes. Grok speaks the same protocol as OpenCode, but starts without its `acp` word. */
const FAKES: Record<HostProvider, string> = {
  codex: FAKE_CODEX,
  claude: FAKE_CLAUDE,
  opencode: FAKE_OPENCODE,
  grok: FAKE_OPENCODE.replace('if (!process.argv.includes("acp")) process.exit(0);\n', ""),
};
const PROVIDERS: readonly HostProvider[] = ["codex", "claude", "opencode", "grok"];
/** The folder of the app of the test, below `/data/.config` as the keeper permits. */
const profileName = (provider: HostProvider) => `e2e-${provider}`;
/** The provider of the app that runs now. */
let current: HostProvider = "codex";
const profile = () => join(data, ".config", profileName(current));
const hostProvider = (value: string | undefined): HostProvider => (value === "grok" ? value : providerArgument(value));
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

// ---------------------------------------------------------------------------------------------------
// The app container: stands in for Electron main around the agent service of the harness.
// ---------------------------------------------------------------------------------------------------

/** The settings of the host and its CLIs, which are in the folder `at`. */
function cliEnvironment(at: string) {
  const home = `${at}/home`;
  const log = `${at}/protocol.jsonl`;
  return {
    HOME: home,
    CODEX_HOME: `${home}/.codex`,
    CLAUDE_CONFIG_DIR: `${home}/.claude`,
    ANTHROPIC_API_KEY: "",
    XDG_CONFIG_HOME: `${home}/.config`,
    XDG_DATA_HOME: `${home}/.local/share`,
    XDG_CACHE_HOME: `${home}/.cache`,
    XDG_STATE_HOME: `${home}/.local/state`,
    OPENBOT_CODEX_PATH: `${at}/codex`,
    OPENBOT_CLAUDE_PATH: `${at}/claude`,
    OPENBOT_OPENCODE_PATH: `${at}/opencode`,
    OPENBOT_GROK_PATH: `${at}/grok`,
    FAKE_CODEX_LOG: log,
    FAKE_CLAUDE_LOG: log,
    FAKE_OPENCODE_LOG: log,
  };
}

async function appProcess(script: string, provider: HostProvider): Promise<void> {
  const PROFILE = `/data/.config/${profileName(provider)}`;
  const child: ChildProcess = spawn(process.execPath, [import.meta.filename, "host", PROFILE, script, provider], {
    env: {
      ...process.env,
      ...cliEnvironment(PROFILE),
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
    unix: join(profile(), "control.sock"),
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

/** The lines of a log of the CLIs, or none before it is there. */
const logLines = (name: string) => {
  const file = join(profile(), name);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};
const protocol = (): DynamicRecord[] => {
  const file = join(profile(), "protocol.jsonl");
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
};
const turns = () => protocol().filter((entry) => entry.turn).length;
const openGate = (name: string) => writeFileSync(join(profile(), `gate-${name}`), "");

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

/**
 * A turn that waits at a gate with "one " said. `goOn` opens the gate and waits for what the CLI then
 * does itself, which needs no app. `finish` does that and gives what came. With `job`, the turn first
 * leaves that shell command behind.
 */
async function startTurn(agentId: string, job?: string) {
  const gate = `t${++gateCount}`;
  const before = turns();
  const steps: Step[] = [
    ...(job ? [["job", job] satisfies Step] : []),
    ["delta", "one "],
    ["effect", `before-${gate}`],
    ["gate", gate],
    ["effect", `after-${gate}`],
    ["delta", "two"],
  ];
  const goOn = async () => {
    openGate(gate);
    await until("the CLI goes on", () => logLines("effects.log").includes(`after-${gate}`));
  };
  await call("send", { agentId, text: run(...steps) });
  await until("the turn waits", () => protocol().some((entry) => entry.waits === gate));
  // The app shows the words of Grok when they are complete.
  await until("the open turn", async () => {
    const state = await chat(agentId);
    return current === "grok" ? state.activeTurnId !== null : state.text.at(-1) === "one ";
  });
  return {
    goOn,
    finish: async () => {
      await goOn();
      const done = await until("the end of the turn", async () => {
        const state = await chat(agentId);
        return state.activeTurnId === null && state.text.at(-1) === "one two" && state;
      });
      assert.equal(turns(), before + 1, "No second turn/start.");
      const effects = logLines("effects.log").filter((line) => line.endsWith(`-${gate}`));
      assert.deepEqual(effects, [`before-${gate}`, `after-${gate}`], "The turn did its work one time.");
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
async function stage(tag?: "bad" | "fresh"): Promise<void> {
  const running = docker("inspect", "--format", "{{.Image}}", APP);
  const imageId = (name: string) => docker("image", "inspect", "--format", "{{.Id}}", `${PREFIX}:${name}`);
  // One that neither the app nor the keeper runs.
  const used = [running, docker("inspect", "--format", "{{.Image}}", KEEPER)];
  const fresh = ["old", "new", "next"].find((name) => !used.includes(imageId(name))) ?? "next";
  const next = tag === "fresh" ? fresh : (tag ?? (running === imageId("new") ? "old" : "new"));
  await writeFile(join(update, "host/staged-image"), `${imageId(next)}\n`);
  await writeFile(join(update, "status/staged.ready"), "0.73.0 0000002\n");
  await rm(join(update, "host/failed-image"), { force: true });
}

async function install(tag?: "bad" | "fresh") {
  await stage(tag);
  const started = performance.now();
  const result = sh("bash", [updateScript, "install"], scriptEnv());
  return { ...result, seconds: Math.round((performance.now() - started) / 100) / 10 };
}

/** `install` in the background, so the test can act while no app runs. */
async function installAside(): Promise<{ status: number | null; stderr: string }> {
  await stage();
  const script = spawn("bash", [updateScript, "install"], {
    env: { ...process.env, ...scriptEnv() },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  script.stderr.setEncoding("utf8").on("data", (text) => {
    stderr += text;
  });
  const [status] = await once(script, "close");
  return { status, stderr };
}

async function prepare(): Promise<void> {
  await rm(work, { recursive: true, force: true });
  const homes = PROVIDERS.map((provider) => `data/.config/${profileName(provider)}/home`);
  for (const path of [...homes, "stack", "update/requests", "update/status", "update/host", "backups"])
    await mkdir(join(work, path), { recursive: true });
  await chmod(work, 0o755);
  for (const provider of PROVIDERS) {
    const fake = FAKES[provider].replace("/usr/bin/env node", "/usr/local/bin/bun");
    await writeFile(join(data, ".config", profileName(provider), provider), fake, { mode: 0o755 });
  }
  // The containers run as user 1000. As root, which GitHub uses for this test, the files go to that user.
  if (process.getuid?.() === 0) sh("chown", ["-R", "1000:1000", data]);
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
    // With a second tag, the script cannot remove a build that a later install uses.
    docker("tag", `${PREFIX}:${tag}`, `${PREFIX}:kept-${tag}`);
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
  await writeApp("codex");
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

/** The app container of the test, with the agents of one provider. */
async function writeApp(provider: HostProvider): Promise<void> {
  current = provider;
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
            provider,
          ],
          volumes: [
            `${update}/requests:/var/lib/openbot-update/requests`,
            `${update}/status:/var/lib/openbot-update/status:ro`,
          ],
        },
      },
    }),
  );
}

async function check(name: string, body: () => Promise<string>): Promise<void> {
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
}

/** Replaces the app of the test with one for the agents of `provider`, and gives one new agent. */
async function useProvider(provider: HostProvider): Promise<string> {
  await writeApp(provider);
  compose("up", "--detach");
  await up();
  return createAgent("Keeper");
}

/** A shell command that an agent detached is one process, from its start to its end. */
const job = (name: string) => ({
  started: () => until("the detached command", () => logLines("jobs.log").includes(`start ${name}`)),
  finish: async () => {
    assert.ok(!logLines("jobs.log").includes(`end ${name}`));
    openGate(name);
    await until("the end of the detached command", () => logLines("jobs.log").includes(`end ${name}`));
    const lines = logLines("jobs.log").filter((line) => line.endsWith(` ${name}`));
    assert.deepEqual(lines, [`start ${name}`, `end ${name}`], "The command ran one time.");
  },
});

/** An install while a turn runs, and an install after a turn that left a command behind. */
async function installCases(provider: HostProvider, agent: string): Promise<void> {
  await check(`${provider}: a turn and its detached command go on through an install`, async () => {
    const during = job("during");
    const turn = await startTurn(agent, "during");
    await during.started();
    const keeper = id(KEEPER);
    const runner = runnerPids();
    assert.ok(runner, "A runner is in the keeper.");
    const app = id(APP);
    // The app is gone while the CLI does the rest of its turn.
    const appGone = until("no app runs", () => {
      const state = sh("docker", ["inspect", "--format", "{{.State.Running}}", APP]);
      return state.stdout !== "true" && !existsSync(join(update, "status/keep-agents"));
    });
    const installing = installAside();
    await appGone;
    await turn.goOn();
    const result = await installing;
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(id(APP), app, "The app container is new.");
    assert.equal(id(KEEPER), keeper, "The keeper stays while agents work in it.");
    assert.equal(runnerPids(), runner, "The same runner.");
    const state = await turn.finish();
    assert.equal(state.interrupted, 0);
    assert.ok(!existsSync(join(update, "status/keep-agents")), "The marker is gone.");
    await during.finish();
    return `0 interrupted, text "${state.text.at(-1)}", work done one time, ${lastInstall().downtimeSeconds} s from stop to online`;
  });

  await check(`${provider}: a detached command goes on through an install after its turn`, async () => {
    const after = job("after");
    const turn = await startTurn(agent, "after");
    await after.started();
    await turn.finish();
    await until("no work", () => appStatus().includes("restart_ready=true"));
    const keeper = id(KEEPER);
    const app = id(APP);
    // A build that the keeper does not run, so only the command keeps the keeper.
    const result = await install("fresh");
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(id(APP), app, "The app container is new.");
    assert.equal(id(KEEPER), keeper, "The keeper stays while the command runs in it.");
    await after.finish();
    return "the turn had ended; the command ran to its end, one time";
  });
}

/** Grok runs in the app container, so an install must wait for its turn. Muse takes the same way. */
async function deferredCase(agent: string): Promise<void> {
  await check("grok: an install waits for the turn", async () => {
    const turn = await startTurn(agent);
    assert.match(appStatus(), /update_ready=false/u);
    const app = id(APP);
    const refused = await install();
    assert.equal(refused.status, 75, refused.stderr);
    assert.equal(id(APP), app, "The app container stays.");
    const state = await turn.finish();
    assert.equal(state.interrupted, 0);
    const result = await install();
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(id(APP), app);
    return "exit 75 during the turn and nothing changed; the turn ended, then the install ran";
  });
}

async function cases(): Promise<void> {
  compose("up", "--detach");
  await up();
  writeFileSync(join(update, "host/server-state"), "online\n");
  const agent = await createAgent("Keeper");
  await installCases("codex", agent);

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
    const result = await install("fresh");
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

  for (const provider of ["claude", "opencode"] as const) await installCases(provider, await useProvider(provider));
  await deferredCase(await useProvider("grok"));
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
        ...cliEnvironment(folder),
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
  const builds = ["old", "new", "bad", "next"];
  for (const tag of [...builds, ...builds.map((tag) => `kept-${tag}`), "current", "previous", "staged", "keeper"])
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
if (mode === "app") await appProcess(rest[0] ?? "", hostProvider(rest[1]));
else if (mode === "host") await hostProcess(rest[0] ?? "", rest[1] ?? "", hostProvider(rest[2]));
else await test();
