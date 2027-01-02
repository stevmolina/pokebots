// The files of the headless runner: its id, its paired homes and their
// tokens. Secrets stay in files with mode 0600, and in memory only while
// they are used. No Electron import: scripts and tests load this file.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { RunnerMachineKind } from "./headless-runner-transport";
import { readOrCreateRunnerId } from "./session-runner-client";

export interface RunnerPairedHome {
  id: string;
  homeUrl: string;
  name: string;
  kind: RunnerMachineKind;
  token: string;
  pairedAt: string;
}

interface RunnerServersFile {
  version: 1;
  servers: RunnerPairedHome[];
}

function isKind(value: unknown): value is RunnerMachineKind {
  return value === "server" || value === "desktop";
}

function isPairedHome(value: unknown): value is RunnerPairedHome {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.homeUrl) &&
    isString(value.name) &&
    isKind(value.kind) &&
    isString(value.token) &&
    isString(value.pairedAt)
  );
}

/** The runner data dir: `OPENBOT_RUNNER_HOME`, else `~/.openbot-runner`. Made with mode 0700. */
export function defaultRunnerDir(): string {
  const override = (process.env.OPENBOT_RUNNER_HOME ?? "").trim();
  return override ? override : join(homedir(), ".openbot-runner");
}

/** The platform app data dir of a home install, for the owner CLI default. Mirrors `resources/cli`. */
export function defaultUserDataDir(): string {
  // As `resources/cli/openbot-cli.mjs`: the folder of a Pokebots build, when the computer has one.
  const official = officialUserDataDir();
  const own = join(dirname(official), "Pokebots");
  return existsSync(own) ? own : official;
}

function officialUserDataDir(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "OpenBot");
  if (process.platform === "win32")
    return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "OpenBot");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "OpenBot");
}

/** The pairing store dir of a home install: `<userData>/session-runners`. */
export function defaultPairingDir(userDataDir?: string): string {
  return join(userDataDir ?? defaultUserDataDir(), "session-runners");
}

export function ensureRunnerDir(dir?: string): string {
  const root = dir ?? defaultRunnerDir();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    mkdirSync(join(root, "work"), { recursive: true, mode: 0o700 });
    mkdirSync(join(root, "profile"), { recursive: true, mode: 0o700 });
  } catch {
    // The folders exist with another mode: leave them.
  }
  return root;
}

function runnerIdPath(dir: string): string {
  return join(dir, "runner-id");
}

function runnerServersPath(dir: string): string {
  return join(dir, "servers.json");
}

/** The one id of this machine as a runner. Kept in `runner-id`. */
export function readRunnerId(dir: string): string {
  return readOrCreateRunnerId(runnerIdPath(dir));
}

/** The id the home knows this runner by: one hash of this machine and the home URL. */
export function homeServerId(homeUrl: string): string {
  return createHash("sha256").update(`runner-server\n${homeUrl}`).digest("base64url").slice(0, 32);
}

function parseServersFile(path: string): RunnerServersFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { version: 1, servers: [] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`The paired homes file is not JSON: ${path}.`);
  }
  if (
    !isDynamicRecord(value) ||
    value.version !== 1 ||
    !Array.isArray(value.servers) ||
    !value.servers.every(isPairedHome)
  )
    throw new Error(`The paired homes file is invalid: ${path}.`);
  return { version: 1, servers: value.servers };
}

export function loadPairedHomes(dir: string): RunnerPairedHome[] {
  return parseServersFile(runnerServersPath(dir)).servers;
}

function writeJsonPrivate(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  // Renamed into place so a crash cannot leave half a file; the mode stays 0600.
  try {
    renameSync(temporary, path);
  } catch {
    writeFileSync(path, readFileSync(temporary), { mode: 0o600 });
    try {
      unlinkSync(temporary);
    } catch {
      // The copy is in place; the leftover temp file holds the same secret and stays 0600.
    }
  }
}

/** Stores or replaces the pairing of one home URL. The token file stays 0600. */
export function savePairedHome(dir: string, home: RunnerPairedHome): void {
  const servers = parseServersFile(runnerServersPath(dir)).servers.filter((entry) => entry.id !== home.id);
  servers.push(home);
  servers.sort((left, right) => left.homeUrl.localeCompare(right.homeUrl));
  writeJsonPrivate(runnerServersPath(dir), { version: 1, servers });
}

export function removePairedHome(dir: string, id: string): boolean {
  const servers = parseServersFile(runnerServersPath(dir)).servers;
  if (!servers.some((entry) => entry.id === id)) return false;
  writeJsonPrivate(runnerServersPath(dir), { version: 1, servers: servers.filter((entry) => entry.id !== id) });
  return true;
}

/**
 * Reads a secret from a file: a pairing code with `--code-file`, or any
 * secret a terminal must never echo. Trims whitespace, refuses an empty
 * file, and never logs the path contents.
 */
export function readSecretFile(path: string): string {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`The secret file cannot be read: ${path}.`);
  }
  const secret = text.trim();
  if (!secret) throw new Error(`The secret file is empty: ${path}.`);
  return secret;
}
