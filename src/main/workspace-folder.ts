// The folder of the agents and their shared files is `~/Pokebots`. Releases before this one used
// `~/OpenBot`, and the official OpenBot app still does, on the same computer too.
//
// A new install uses `~/Pokebots`. An existing install moves its folder once, only when the folder is
// provably its own. The move is one `rename` (no copy), then a link from the old path, so each path that
// is stored in the database, a routine, a script or a git worktree still opens. When something is not
// certain, the folder stays where it is and no file changes.
//
// A small marker file inside the folder records the state, so a start after a crash finishes the move,
// and a rollback stays a rollback.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statfsSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { legacyAgentId } from "@pokebots/contracts/validation";

const WORKSPACE_FOLDER_NAME = "Pokebots";
export const PREVIOUS_WORKSPACE_FOLDER_NAME = "OpenBot";
const WORKSPACE_MARKER_FILE = ".pokebots-folder.json";

/** A rename needs no space, but the database and the marker need some to be written after it. */
const MINIMUM_FREE_BYTES = 100 * 1024 * 1024;
const SUBFOLDERS = ["Agents", "Bots", "Servers", "Shared"];
/** Work for other servers (`session-runner-client.ts`). Releases before the move already put it in `~/Pokebots`. */
const SESSIONS_FOLDER = "Sessions";

type WorkspaceFolderStatus =
  /** A new install in `~/Pokebots`. */
  | "new"
  /** Already in `~/Pokebots`. */
  | "current"
  /** This start moved the folder. */
  | "moved"
  /** The user moved it back. It stays. */
  | "rolled-back"
  // The rest keep `~/OpenBot` and change nothing.
  | "shared"
  | "unknown-owner"
  | "target-exists"
  | "linked"
  | "mounted"
  | "low-disk"
  | "in-use"
  | "missing"
  | "failed";

export interface WorkspaceFolder {
  /** The folder to use for this start. */
  root: string;
  status: WorkspaceFolderStatus;
  detail?: string;
}

export interface WorkspaceFolderOptions {
  home: string;
  /** The data folder of this install. It holds `openbot.db`. */
  userData: string;
  /** Data folders of other apps that use `~/OpenBot`, such as the official app's. */
  otherDataFolders?: readonly string[];
  /** Claude Code configuration folders, which name their session folders after the path. */
  claudeConfigFolders?: readonly string[];
  platform?: NodeJS.Platform;
  /** The program that runs. A folder that holds it is not moved. */
  executablePath?: string;
  freeBytes?: (folder: string) => number;
  usedByAnotherProcess?: ((folder: string) => boolean) | undefined;
  mounted?: (folder: string, home: string) => boolean;
  /** For tests of an interruption: a throw here stops the move as a crash does. */
  onStep?: (step: "marked" | "adopted" | "renamed" | "linked") => void;
}

type MarkerState = "moving" | "current" | "rolling-back" | "rolled-back";
interface Marker {
  state: MarkerState;
  /** The data folder of the install that wrote the marker. */
  owner: string;
  /** True when the folder came from `~/OpenBot`, so stored paths need the link. */
  moved: boolean;
}

interface AgentRecords {
  ids: string[];
  workspaces: string[];
}

export function prepareWorkspaceFolder(options: WorkspaceFolderOptions): WorkspaceFolder {
  const previous = join(options.home, PREVIOUS_WORKSPACE_FOLDER_NAME);
  const target = join(options.home, WORKSPACE_FOLDER_NAME);

  const interrupted = finishRollback(previous, target, options);
  if (interrupted) return interrupted;

  const records = readAgentRecords(options.userData);
  const targetMarker = readMarker(target);
  if (targetMarker) {
    const previousEntry = entry(previous);
    const ours =
      previousEntry === null ||
      samePlace(previous, target) ||
      targetMarker.owner === options.userData ||
      records === null ||
      (records !== "unreadable" && records.workspaces.some((path) => inside(target, path)));
    if (ours) {
      // Also after a crash between the rename and the link.
      if (previousEntry === null && targetMarker.moved) link(target, previous, options);
      if (targetMarker.state === "moving") writeMarker(target, { ...targetMarker, state: "current" });
      if (samePlace(previous, target)) aliasClaudeSessions(options.claudeConfigFolders, previous, target);
      return { root: target, status: "current" };
    }
  }

  // A new install has no data, so it starts in the new folder and leaves the old one as it is.
  if (records === null) {
    if (!usableAsNew(target)) return { root: previous, status: "target-exists" };
    mkdirSync(target, { recursive: true, mode: 0o700 });
    writeMarker(target, { state: "current", owner: options.userData, moved: false });
    return { root: target, status: "new" };
  }

  const previousEntry = entry(previous);
  if (previousEntry === null) {
    // A drive that is not connected must not make the agents start in an empty folder.
    if (records === "unreadable" || records.workspaces.some((path) => inside(previous, path)))
      return { root: previous, status: "missing" };
    if (!usableAsNew(target)) return { root: previous, status: "target-exists" };
    mkdirSync(target, { recursive: true, mode: 0o700 });
    writeMarker(target, { state: "current", owner: options.userData, moved: false });
    return { root: target, status: "new" };
  }

  const kept = reasonToKeep(previous, target, records, options);
  if (kept) return { root: previous, ...kept };
  return move(previous, target, options);
}

export function describeWorkspaceFolder(folder: WorkspaceFolder): string {
  return `Agent folder ${folder.root} (${folder.status}${folder.detail ? `: ${folder.detail}` : ""}).`;
}

/** The default Claude Code folder, the one from the environment, and one for each extra account. */
export function claudeConfigFolders(home: string, userData: string, environment: NodeJS.ProcessEnv): string[] {
  const servers = join(userData, "local-servers");
  const accounts = [userData, ...names(servers).map((server) => join(servers, server))].flatMap((data) =>
    names(join(data, "provider-accounts")).map((account) => join(data, "provider-accounts", account)),
  );
  const own = environment.CLAUDE_CONFIG_DIR?.trim();
  return [join(home, ".claude"), ...(own ? [own] : []), ...accounts];
}

/**
 * The folder for this start. It never stops the app: after an unexpected error it takes the folder
 * that is there.
 */
export function workspaceFolderAtStart(options: WorkspaceFolderOptions, rollBack: boolean): WorkspaceFolder {
  try {
    return rollBack ? rollbackWorkspaceFolder(options) : prepareWorkspaceFolder(options);
  } catch (error) {
    const previous = join(options.home, PREVIOUS_WORKSPACE_FOLDER_NAME);
    const root = existsSync(previous) ? previous : join(options.home, WORKSPACE_FOLDER_NAME);
    return { root, status: "failed", detail: errorCode(error) };
  }
}

/**
 * Moves the folder back to `~/OpenBot` and leaves a link at `~/Pokebots`, so paths written since the
 * move still open. Later starts keep `~/OpenBot`. Run it while the app is closed, or before it starts.
 */
export function rollbackWorkspaceFolder(options: WorkspaceFolderOptions): WorkspaceFolder {
  const previous = join(options.home, PREVIOUS_WORKSPACE_FOLDER_NAME);
  const target = join(options.home, WORKSPACE_FOLDER_NAME);
  const interrupted = finishRollback(previous, target, options);
  if (interrupted) return interrupted;
  const marker = readMarker(target);
  if (!marker?.moved)
    return { root: marker ? target : previous, status: "failed", detail: "There is no move to undo." };
  const previousEntry = entry(previous);
  if (previousEntry !== null && !(previousEntry.isSymbolicLink() && samePlace(previous, target)))
    return { root: target, status: "failed", detail: `${previous} exists and is not the link to ${target}.` };
  if (busy(target, options)) return { root: target, status: "in-use" };
  writeMarker(target, { ...marker, state: "rolling-back" });
  return finishRollback(previous, target, options) ?? { root: target, status: "failed" };
}

/** Finishes a rollback that started, at any step. Returns null when there is none. */
function finishRollback(previous: string, target: string, options: WorkspaceFolderOptions): WorkspaceFolder | null {
  if (readMarker(target)?.state === "rolling-back") {
    const previousEntry = entry(previous);
    if (previousEntry?.isSymbolicLink()) unlinkSync(previous);
    else if (previousEntry !== null) return { root: target, status: "failed", detail: `${previous} exists.` };
    renameSync(target, previous);
    options.onStep?.("renamed");
  }
  const marker = readMarker(previous);
  if (marker?.state !== "rolling-back" && marker?.state !== "rolled-back") return null;
  if (entry(target) === null) link(previous, target, options);
  aliasClaudeSessions(options.claudeConfigFolders, target, previous);
  if (marker.state === "rolling-back") writeMarker(previous, { ...marker, state: "rolled-back" });
  return { root: previous, status: "rolled-back" };
}

function reasonToKeep(
  previous: string,
  target: string,
  records: AgentRecords | "unreadable",
  options: WorkspaceFolderOptions,
): { status: WorkspaceFolderStatus; detail?: string } | null {
  if (records === "unreadable") return { status: "unknown-owner", detail: "The agent list cannot be read." };
  if (entry(previous)?.isSymbolicLink()) return { status: "linked" };
  const other = options.otherDataFolders?.find(
    (folder) => resolve(folder) !== resolve(options.userData) && existsSync(join(folder, "openbot.db")),
  );
  if (other) return { status: "shared", detail: `Another install keeps its data in ${other}.` };
  if (!records.workspaces.some((path) => inside(previous, path)))
    return { status: "unknown-owner", detail: `No agent of this install works in ${previous}.` };
  const foreign = foreignEntry(previous, records, options.userData);
  if (foreign) return { status: "shared", detail: `This install does not know ${foreign}.` };
  const targetEntry = entry(target);
  if (targetEntry !== null && !(targetEntry.isSymbolicLink() && samePlace(previous, target))) {
    // An empty folder is what a crash leaves after the sessions moved over.
    const interrupted = readMarker(previous)?.state === "moving" && isEmptyFolder(target);
    if (!interrupted && !holdsOnlySessions(target)) return { status: "target-exists" };
    if (entry(join(previous, SESSIONS_FOLDER)) !== null && !interrupted) return { status: "target-exists" };
    if ((options.mounted ?? mounted)(target, options.home)) return { status: "mounted" };
    if (busy(target, options)) return { status: "in-use" };
  }
  if ((options.mounted ?? mounted)(previous, options.home)) return { status: "mounted" };
  const free = (options.freeBytes ?? freeBytes)(options.home);
  if (free < MINIMUM_FREE_BYTES) return { status: "low-disk" };
  if (busy(previous, options)) return { status: "in-use" };
  return null;
}

function move(previous: string, target: string, options: WorkspaceFolderOptions): WorkspaceFolder {
  // The link that an undone rollback left at the new path.
  if (entry(target)?.isSymbolicLink() && samePlace(previous, target)) unlinkSync(target);
  writeMarker(previous, { state: "moving", owner: options.userData, moved: true });
  options.onStep?.("marked");
  const sessions = join(previous, SESSIONS_FOLDER);
  let adopted = false;
  try {
    if (entry(target)?.isDirectory()) {
      if (holdsOnlySessions(target)) {
        renameSync(join(target, SESSIONS_FOLDER), sessions);
        adopted = true;
        options.onStep?.("adopted");
      }
      // Refuses a folder that is not empty.
      rmdirSync(target);
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error)) throw error;
    if (adopted) returnSessions(sessions, target);
    rmSync(join(previous, WORKSPACE_MARKER_FILE), { force: true });
    return { root: previous, status: "failed", detail: errorCode(error) };
  }
  try {
    renameSync(previous, target);
  } catch (error) {
    if (adopted) returnSessions(sessions, target);
    rmSync(join(previous, WORKSPACE_MARKER_FILE), { force: true });
    return { root: previous, status: "failed", detail: errorCode(error) };
  }
  options.onStep?.("renamed");
  try {
    link(target, previous, options);
  } catch (error) {
    // Without the link, stored paths do not open, so the move is undone.
    renameSync(target, previous);
    if (adopted) returnSessions(sessions, target);
    rmSync(join(previous, WORKSPACE_MARKER_FILE), { force: true });
    return { root: previous, status: "failed", detail: errorCode(error) };
  }
  options.onStep?.("linked");
  writeMarker(target, { state: "current", owner: options.userData, moved: true });
  aliasClaudeSessions(options.claudeConfigFolders, previous, target);
  return { root: target, status: "moved" };
}

/** Makes `path` open `folder`. Relative, so it also holds in a container that mounts the home elsewhere. */
function link(folder: string, path: string, options: WorkspaceFolderOptions): void {
  // A Windows junction needs an absolute target and no administrator rights.
  if ((options.platform ?? process.platform) === "win32") symlinkSync(folder, path, "junction");
  else symlinkSync(relative(dirname(path), folder), path, "dir");
}

/** The agents of this install. Null for a new install. */
function readAgentRecords(userData: string): AgentRecords | "unreadable" | null {
  const database = join(userData, "openbot.db");
  if (!existsSync(database)) {
    // Releases before the database kept the agents in these files.
    return ["bots.json", "agents.json"].some((name) => existsSync(join(userData, name))) ? "unreadable" : null;
  }
  let connection: DatabaseSync | undefined;
  try {
    connection = new DatabaseSync(database, { readOnly: true });
    const rows = connection
      .prepare("SELECT agent_id AS id, json_extract(agent_json, '$.workspacePath') AS path FROM projection_agents")
      .all();
    return {
      ids: rows.flatMap((row) => (typeof row.id === "string" ? [row.id] : [])),
      workspaces: rows.flatMap((row) => (typeof row.path === "string" ? [row.path] : [])),
    };
  } catch {
    return "unreadable";
  } finally {
    connection?.close();
  }
}

/** An agent folder or local server folder that this install did not make, or null. */
function foreignEntry(folder: string, records: AgentRecords, userData: string): string | null {
  const ids = new Set(records.ids.flatMap((id) => [id, legacyAgentId(id)]));
  for (const parent of ["Agents", "Bots"]) {
    const found = names(join(folder, parent)).find(
      (name) => !name.startsWith(".") && !ids.has(name.replace(/\.openbot-stage$/u, "")),
    );
    if (found) return `${parent}/${found}`;
  }
  const server = names(join(folder, "Servers")).find(
    (name) => !name.startsWith(".") && !existsSync(join(userData, "local-servers", name)),
  );
  return server ? `Servers/${server}` : null;
}

/**
 * Claude Code keeps each session in `projects/<path with - for each other character>`. After the move the
 * process has the new path, so the new name must open the old session folder. Nothing is moved.
 */
function aliasClaudeSessions(configFolders: readonly string[] = [], from: string, to: string): void {
  const slug = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");
  for (const configFolder of configFolders) {
    const projects = join(configFolder, "projects");
    for (const name of names(projects)) {
      const ofWorkspace =
        name === slug(from) || SUBFOLDERS.some((child) => `${name}-`.startsWith(`${slug(join(from, child))}-`));
      if (!ofWorkspace || !entry(join(projects, name))?.isDirectory()) continue;
      const alias = join(projects, slug(to) + name.slice(slug(from).length));
      if (entry(alias) !== null) continue;
      try {
        symlinkSync(name, alias, "junction");
      } catch {
        // The app then starts a new provider session. The chat stays.
      }
    }
  }
}

function busy(folder: string, options: WorkspaceFolderOptions): boolean {
  const executable = options.executablePath;
  if (executable && inside(folder, executable)) return true;
  return (options.usedByAnotherProcess ?? ((path) => usedByAnotherProcess(path, options.platform)))(folder);
}

/** True when another process works in the folder or has a file of it open. */
export function usedByAnotherProcess(folder: string, platform: NodeJS.Platform = process.platform): boolean {
  // Windows refuses to rename a folder that is in use, so the rename itself is the check.
  if (platform === "win32") return false;
  const real = realpathSync(folder);
  const uses = (path: string) => path === real || path.startsWith(`${real}${sep}`);
  if (platform === "linux") {
    return names("/proc")
      .filter((name) => /^\d+$/u.test(name) && Number(name) !== process.pid)
      .some((pid) => {
        const descriptors = names(`/proc/${pid}/fd`).map((fd) => `/proc/${pid}/fd/${fd}`);
        return [`/proc/${pid}/cwd`, ...descriptors].some((path) => {
          try {
            return uses(readlinkSync(path));
          } catch {
            return false;
          }
        });
      });
  }
  const listing = spawnSync("/usr/sbin/lsof", ["-w", "-Fpn", "-u", String(process.getuid?.() ?? 0)], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: 30_000,
  });
  // `lsof` also ends with 1 after a warning, with a full list. Without a list the folder counts as in
  // use, and a later start tries again.
  if (listing.error || listing.signal || !listing.stdout) return true;
  return listedInside(listing.stdout, uses);
}

/** Whether `lsof -Fpn` output names a path of another process that `uses` accepts. */
export function listedInside(listing: string, uses: (path: string) => boolean): boolean {
  let pid = 0;
  return listing.split("\n").some((line) => {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    return line.startsWith("n") && pid !== process.pid && uses(line.slice(1));
  });
}

/** True for a mount point, and for a folder that has one inside. */
export function mounted(folder: string, home: string): boolean {
  if (lstatSync(folder).dev !== lstatSync(home).dev) return true;
  if (process.platform !== "linux") return false;
  const real = realpathSync(folder);
  try {
    return readFileSync("/proc/self/mountinfo", "utf8")
      .split("\n")
      .some((line) => {
        const point = line
          .split(" ")[4]
          ?.replace(/\\(\d{3})/g, (_, code) => String.fromCharCode(Number.parseInt(code, 8)));
        return point !== undefined && (point === real || point.startsWith(`${real}/`));
      });
  } catch {
    return false;
  }
}

function freeBytes(folder: string): number {
  const stats = statfsSync(folder);
  return stats.bavail * stats.bsize;
}

function entry(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function names(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

function samePlace(first: string, second: string): boolean {
  try {
    return realpathSync(first) === realpathSync(second);
  } catch {
    return false;
  }
}

function inside(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}${sep}`);
}

/** Puts the sessions back where the session runner looks for them, after a move that did not finish. */
function returnSessions(sessions: string, target: string): void {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  renameSync(sessions, join(target, SESSIONS_FOLDER));
}

function isEmptyFolder(folder: string): boolean {
  try {
    return entry(folder)?.isDirectory() === true && readdirSync(folder).length === 0;
  } catch {
    return false;
  }
}

/** True when the folder holds the sessions of this app and nothing else. */
function holdsOnlySessions(folder: string): boolean {
  return (
    entry(folder)?.isDirectory() === true &&
    names(folder).join() === SESSIONS_FOLDER &&
    entry(join(folder, SESSIONS_FOLDER))?.isDirectory() === true
  );
}

/** A new install takes a folder that is absent or empty, or that an install of this app made. */
function usableAsNew(folder: string): boolean {
  const found = entry(folder);
  if (found === null) return true;
  if (!found.isDirectory()) return false;
  return names(folder).length === 0 || holdsOnlySessions(folder) || readMarker(folder) !== null;
}

/** The marker of a real folder. A link is not followed: its folder is read under its own name. */
function readMarker(folder: string): Marker | null {
  if (!entry(folder)?.isDirectory()) return null;
  try {
    const value = JSON.parse(readFileSync(join(folder, WORKSPACE_MARKER_FILE), "utf8"));
    const state = value?.state;
    if (state !== "moving" && state !== "current" && state !== "rolling-back" && state !== "rolled-back") return null;
    return { state, owner: typeof value.owner === "string" ? value.owner : "", moved: value.moved === true };
  } catch {
    return null;
  }
}

/** Written beside and renamed over, so a crash leaves the old marker or the new one. */
function writeMarker(folder: string, marker: Marker): void {
  const path = join(folder, WORKSPACE_MARKER_FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "unknown";
}
