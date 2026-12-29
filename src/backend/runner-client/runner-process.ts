/**
 * Starting and ending the `pokebots-runner` process of one profile. The compiled executable runs from
 * a copy named by its hash, so an app update can move the bundle while the runner still runs. A
 * runner that does not stop is killed with its CLIs, so two CLIs never run the same session.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, watch } from "node:fs";
import { chmod, copyFile, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { RUNNER_PROTOCOL } from "@pokebots/contracts/runner-protocol";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { RunnerConnection, type RunnerEndpoint } from "./runner-connection";

/** How the runner starts: the compiled executable, or a script with Bun in development. */
export type RunnerCommand = { binary: string } | { bun: string; script: string };

export interface RunnerProcessOptions {
  /** The private folder of the runner of this profile. */
  readonly dir: string;
  /** Where the copies of the executable live, such as `~/.openbot/runner`. */
  readonly installRoot: string;
  readonly build: string;
  readonly command: RunnerCommand;
  readonly flags?: readonly string[] | undefined;
}

const START_LIMIT_MS = 10_000;
const CONNECT_LIMIT_MS = 5_000;
/** The runner stops its CLIs before it answers, and a CLI gets a grace period. */
const STOP_LIMIT_MS = 10_000;

/** What the runner gets from the host's environment. The host sends the environment of each CLI. */
const RUNNER_ENVIRONMENT = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "LOGNAME"];

function decodeEndpoint(text: string): RunnerEndpoint | null {
  const value = JSON.parse(text);
  if (!isDynamicRecord(value) || !isString(value.socket) || !isString(value.token) || !isNumber(value.pid)) return null;
  return { socket: value.socket, token: value.token, pid: value.pid };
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
export async function findLeftoverRunner(dir: string, build: string): Promise<RunnerConnection | null> {
  const endpoint = await readEndpoint(dir);
  if (!endpoint) return null;
  try {
    const connection = await RunnerConnection.open(endpoint, build, CONNECT_LIMIT_MS);
    const range = connection.hello?.protocolRange;
    if (range && RUNNER_PROTOCOL >= range[0] && RUNNER_PROTOCOL <= range[1]) return connection;
    connection.close();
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

/** The copy of the executable under its hash, made at the first use. */
async function installRunner(binary: string, installRoot: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(binary)) hash.update(chunk);
  await privateFolder(installRoot);
  const folder = join(installRoot, hash.digest("hex"));
  await privateFolder(folder);
  const target = join(folder, "pokebots-runner");
  if (
    await stat(target).then(
      () => true,
      () => false,
    )
  )
    return target;
  const next = `${target}.${process.pid}.tmp`;
  await copyFile(binary, next);
  await chmod(next, 0o700);
  await rename(next, target);
  return target;
}

/** Resolves when the new runner published its socket. Rejects when it ends first. */
function published(child: ChildProcess, dir: string): Promise<RunnerEndpoint> {
  return new Promise((done, reject) => {
    const watcher = watch(dir, () => check());
    const finish = () => {
      clearTimeout(timer);
      watcher.close();
      child.off("exit", ended);
      child.off("error", ended);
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
        if (!endpoint || endpoint.pid !== child.pid) return;
        finish();
        done(endpoint);
      });
    };
    child.once("exit", ended);
    child.once("error", ended);
    check();
  });
}

export async function startRunner(options: RunnerProcessOptions): Promise<RunnerConnection> {
  const { dir, command, build } = options;
  await privateFolder(dir);
  await stopLeftoverRunner(dir, build);
  await rm(join(dir, "runner.json"), { force: true });
  const [file, args] =
    "binary" in command
      ? [await installRunner(command.binary, options.installRoot), []]
      : [command.bun, [command.script]];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of RUNNER_ENVIRONMENT) if (process.env[name] !== undefined) environment[name] = process.env[name];
  // The runner redacts each line that it writes.
  const log = await open(join(dir, "runner.log"), "w", 0o600);
  let child: ChildProcess;
  try {
    child = spawn(file, [...args, `--dir=${dir}`, `--build=${build}`, ...(options.flags ?? [])], {
      detached: true,
      stdio: ["ignore", "ignore", log.fd],
      env: environment,
    });
  } finally {
    await log.close();
  }
  child.unref();
  try {
    return await RunnerConnection.open(await published(child, dir), build, CONNECT_LIMIT_MS);
  } catch (error) {
    // No host reached it, so it has no CLI.
    if (child.pid !== undefined && child.exitCode === null) kill(child.pid);
    throw error;
  }
}
