/**
 * Starting and ending the `pokebots-runner` process of one profile. The runner is one bundled script
 * that Bun runs. Both run from a copy named by their hash, so an app update can replace the script and
 * Bun while the runner still runs. A runner that does not stop is killed with its CLIs, so two CLIs
 * never run the same session.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { watch } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { RunnerConnection, type RunnerEndpoint } from "./runner-connection";
import type { RunnerKeeper } from "./runner-keeper";

/** How the runner starts: the Bun that the app manages, and the bundled script of this build. */
export interface RunnerCommand {
  readonly bun: string;
  readonly script: string;
}

export interface RunnerProcessOptions {
  /** The private folder of the runner of this profile. */
  readonly dir: string;
  /** Where the copies of Bun and the script live, such as `~/.openbot/runner`. */
  readonly installRoot: string;
  readonly build: string;
  readonly command: RunnerCommand;
  readonly flags?: readonly string[] | undefined;
  /** On a Docker server, the keeper starts the runner, so it stays when the app container goes. */
  readonly keeper?: RunnerKeeper | undefined;
}

const START_LIMIT_MS = 10_000;
const CONNECT_LIMIT_MS = 5_000;
/** The runner stops its CLIs before it answers, and a CLI gets a grace period. */
const STOP_LIMIT_MS = 10_000;
/** A newer copy can be one that another profile starts from at this moment. */
const UNUSED_COPY_AGE_MS = 10 * 60_000;

/** What the runner gets from the host's environment. The host sends the environment of each CLI. */
const RUNNER_ENVIRONMENT = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "LOGNAME"];

function decodeEndpoint(text: string): RunnerEndpoint | null {
  const value = JSON.parse(text);
  if (!isDynamicRecord(value) || !isString(value.socket) || !isString(value.token) || !isNumber(value.pid)) return null;
  const startedAt = isNumber(value.startedAt) ? value.startedAt : 0;
  return { socket: value.socket, token: value.token, pid: value.pid, startedAt };
}

async function readEndpoint(dir: string): Promise<RunnerEndpoint | null> {
  try {
    return decodeEndpoint(await readFile(join(dir, "runner.json"), "utf8"));
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The pids of the processes below `root`. */
function descendantsOf(root: number): Promise<number[]> {
  return new Promise((done) => {
    execFile("ps", ["-A", "-o", "pid=,ppid="], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      const children = new Map<number, number[]>();
      for (const line of error ? [] : stdout.split("\n")) {
        const [pid, parent] = line.trim().split(/\s+/u).map(Number);
        if (!pid || parent === undefined) continue;
        const siblings = children.get(parent) ?? [];
        siblings.push(pid);
        children.set(parent, siblings);
      }
      const found = [...(children.get(root) ?? [])];
      for (let index = 0; index < found.length; index++) found.push(...(children.get(found[index] ?? -1) ?? []));
      done(found);
    });
  });
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It already ended.
  }
}

/** For a runner that does not answer: ends it and the CLIs that it started. */
async function killRunner(pid: number): Promise<void> {
  const children = await descendantsOf(pid);
  kill(pid);
  for (const child of children) kill(child);
}

/** Stops the runner of this folder, such as one that a host left when it crashed. */
export async function stopLeftoverRunner(dir: string, build: string): Promise<void> {
  const endpoint = await readEndpoint(dir);
  if (!endpoint) return;
  try {
    const connection = await RunnerConnection.open(endpoint, build, CONNECT_LIMIT_MS);
    if (await connection.stopBroker(STOP_LIMIT_MS)) return;
  } catch {
    // It did not answer. The process check below tells whether it still runs.
  }
  // The file of a broker that stopped or crashed can stay, and its pid can name another program now.
  const current = await readEndpoint(dir);
  if (current?.token === endpoint.token && isAlive(current.pid) && (await servesRunner(current.pid, dir)))
    await killRunner(current.pid);
}

/**
 * The runner that an earlier app of this folder left, when this app can speak with it. Any other is
 * stopped here, before this app starts a CLI.
 */
export async function findLeftoverRunner(
  dir: string,
  build: string,
  log: (message: string) => void,
): Promise<RunnerConnection | null> {
  const endpoint = await readEndpoint(dir);
  if (!endpoint) return null;
  try {
    const connection = await RunnerConnection.open(endpoint, build, CONNECT_LIMIT_MS);
    if (connection.protocol !== null) return connection;
    const range = connection.hello?.protocolRange;
    connection.close();
    log(`The earlier runner speaks another protocol (${range?.join("-")}). It stops.`);
  } catch {
    // It did not answer.
  }
  await stopLeftoverRunner(dir, build);
  return null;
}

/** True when `pid` is a runner of this folder: its command line names it. */
function servesRunner(pid: number, dir: string): Promise<boolean> {
  return new Promise((done) => {
    execFile("ps", ["-ww", "-o", "command=", "-p", String(pid)], (error, stdout) =>
      done(!error && stdout.includes(`--dir=${dir}`)),
    );
  });
}

async function privateFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Puts a file at `target` in one step. `make` writes it beside the target first. */
async function place(target: string, make: (next: string) => Promise<unknown>): Promise<void> {
  if (await exists(target)) return;
  const next = `${target}.${process.pid}.tmp`;
  await rm(next, { force: true });
  await make(next);
  await rename(next, target);
}

/**
 * The build of a runner: the hash of its script and its Bun, which names the folder of its copy. A new
 * app with the same build has nothing to drain.
 */
export async function runnerBuild(command: RunnerCommand): Promise<string> {
  // `readFile` also reads a script inside `app.asar`.
  const script = await readFile(command.script);
  // The path of the managed Bun names its version, and its install checked its hash.
  return createHash("sha256")
    .update(script)
    .update(`\0${command.bun}\0${(await stat(command.bun)).size}`)
    .digest("hex");
}

/**
 * The copy of Bun and the script under their hash, made at the first use. Bun is a hard link where
 * the file system permits it, so it takes no more space.
 */
async function installRunner(
  command: RunnerCommand,
  installRoot: string,
): Promise<RunnerCommand & { folder: string; build: string }> {
  const build = await runnerBuild(command);
  const script = await readFile(command.script);
  await privateFolder(installRoot);
  const folder = join(installRoot, build);
  await privateFolder(folder);
  const bun = join(folder, "bun");
  await place(bun, (next) =>
    link(command.bun, next).catch(async () => {
      await copyFile(command.bun, next);
      await chmod(next, 0o700);
    }),
  );
  const target = join(folder, "pokebots-runner.js");
  await place(target, (next) => writeFile(next, script, { mode: 0o600 }));
  const now = new Date();
  await utimes(folder, now, now);
  return { bun, script: target, folder, build };
}

/** The command lines of all processes, or null when the system did not give them. */
function commandLines(): Promise<string | null> {
  return new Promise((done) => {
    execFile("ps", ["-ww", "-A", "-o", "command="], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      done(error ? null : stdout),
    );
  });
}

/** Removes the copy of a runner that this app stopped, when no other runner runs from it. */
export async function removeRunnerCopy(installRoot: string, build: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/u.test(build)) return;
  const folder = join(installRoot, build);
  const running = await commandLines();
  if (running !== null && !running.includes(`${folder}/`)) await rm(folder, { recursive: true, force: true });
}

/** Removes the copies that no runner of any profile runs from. */
export async function removeUnusedRunners(installRoot: string, keep?: string): Promise<void> {
  const names = await readdir(installRoot).catch(() => []);
  const running = names.length === 0 ? null : await commandLines();
  if (running === null) return;
  for (const name of names) {
    const folder = join(installRoot, name);
    if (folder === keep || running.includes(`${folder}/`)) continue;
    const stats = await stat(folder).catch(() => null);
    if (stats && Date.now() - stats.mtimeMs > UNUSED_COPY_AGE_MS) await rm(folder, { recursive: true, force: true });
  }
}

/** Resolves when the new runner published its socket. Rejects when it ends first. */
function published(child: ChildProcess | null, dir: string): Promise<RunnerEndpoint> {
  return new Promise((done, reject) => {
    const watcher = watch(dir, () => check());
    const finish = () => {
      clearTimeout(timer);
      watcher.close();
      child?.off("exit", ended);
      child?.off("error", ended);
    };
    const ended = () => {
      finish();
      reject(new Error("The runner ended at its start."));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("The runner did not start in time."));
    }, START_LIMIT_MS);
    const check = () => {
      void readEndpoint(dir).then((endpoint) => {
        // The caller removed the file before the start, so with no child it is of the new runner.
        if (!endpoint || (child !== null && endpoint.pid !== child.pid)) return;
        finish();
        done(endpoint);
      });
    };
    child?.once("exit", ended);
    child?.once("error", ended);
    check();
  });
}

export async function startRunner(options: RunnerProcessOptions): Promise<RunnerConnection> {
  const { dir, command, build } = options;
  await privateFolder(dir);
  await stopLeftoverRunner(dir, build);
  await rm(join(dir, "runner.json"), { force: true });
  const copy = await installRunner(command, options.installRoot);
  if (options.keeper) {
    await options.keeper.start({ dir, build: copy.build, bun: command.bun, flags: options.flags ?? [] });
    const connection = await RunnerConnection.open(await published(null, dir), build, CONNECT_LIMIT_MS);
    await removeUnusedRunners(options.installRoot, copy.folder).catch(() => undefined);
    return connection;
  }
  const environment: NodeJS.ProcessEnv = {};
  for (const name of RUNNER_ENVIRONMENT) if (process.env[name] !== undefined) environment[name] = process.env[name];
  // The runner redacts each line that it writes.
  const log = await open(join(dir, "runner.log"), "w", 0o600);
  let child: ChildProcess;
  try {
    // Bun must read no `.env` file and install no package: the script is complete.
    const args = ["--no-env-file", "--no-install", copy.script, `--dir=${dir}`, `--build=${copy.build}`];
    child = spawn(copy.bun, [...args, ...(options.flags ?? [])], {
      cwd: copy.folder,
      detached: true,
      stdio: ["ignore", "ignore", log.fd],
      env: environment,
    });
  } finally {
    await log.close();
  }
  child.unref();
  try {
    const connection = await RunnerConnection.open(await published(child, dir), build, CONNECT_LIMIT_MS);
    await removeUnusedRunners(options.installRoot, copy.folder).catch(() => undefined);
    return connection;
  } catch (error) {
    // No host reached it, so it has no CLI.
    if (child.pid !== undefined && child.exitCode === null) kill(child.pid);
    throw error;
  }
}
