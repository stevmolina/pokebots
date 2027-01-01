// The files that the move (`workspace-folder.ts`) and the split (`workspace-split.ts`) of the agent
// folder share: the marker, the agent records, and the checks before a folder is touched.

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statfsSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const WORKSPACE_FOLDER_NAME = "Pokebots";
export const PREVIOUS_WORKSPACE_FOLDER_NAME = "OpenBot";
export const WORKSPACE_MARKER_FILE = ".pokebots-folder.json";
/** Work for other servers (`session-runner-client.ts`). Releases before the move already put it in `~/Pokebots`. */
export const SESSIONS_FOLDER = "Sessions";
/** A rename needs no space, but the database and the marker need some to be written after it. */
export const MINIMUM_FREE_BYTES = 100 * 1024 * 1024;

type WorkspaceFolderStatus =
  /** A new install in `~/Pokebots`. */
  | "new"
  /** Already in `~/Pokebots`. */
  | "current"
  /** This start moved the folder. */
  | "moved"
  /** This start moved this install's agents to `~/Pokebots`, and left the rest in `~/OpenBot`. */
  | "split"
  /** The user moved it back. It stays. */
  | "rolled-back"
  // The rest change nothing that is not named in `detail`.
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

/** A point where a test stops the work, as a crash does. */
type WorkspaceStep = "marked" | "unlinked" | "returned" | "copied" | "adopted" | "renamed" | "linked" | "rewritten";

export interface WorkspaceFolderOptions {
  home: string;
  /** The data folder of this install. It holds `openbot.db`. */
  userData: string;
  /** Data folders of other apps that use `~/OpenBot`, such as the official app's. */
  otherDataFolders?: readonly string[];
  /**
   * True for a build with its own data folder. It runs next to the official app, so it never takes
   * the whole of `~/OpenBot`: only the folders that its records prove are its own.
   */
  separate?: boolean;
  /** Claude Code configuration folders, which name their session folders after the path. */
  claudeConfigFolders?: readonly string[];
  platform?: NodeJS.Platform;
  /** The program that runs. A folder that holds it is not moved. */
  executablePath?: string;
  freeBytes?: (folder: string) => number;
  usedByAnotherProcess?: ((folders: readonly string[]) => boolean) | undefined;
  mounted?: (folder: string, home: string) => boolean;
  /** For tests of an interruption: a throw here stops the work as a crash does. */
  onStep?: (step: WorkspaceStep) => void;
}

/** What a split does, written before it does it. Each item is a path below the agent folder. */
export interface SplitJournal {
  /** This install's folders: in `~/Pokebots`, with a link at the old path. */
  links: string[];
  /** The official app's folders that are in `~/Pokebots`, moved back to `~/OpenBot`. */
  returns: string[];
  /** Folders and files with no single owner: each app gets its own copy. */
  copies: string[];
  /** True after a move of the whole folder, whose link this work replaces. */
  narrow: boolean;
  /** True when each copy was made once. A later try only adds to them. */
  copied?: boolean;
}

type MarkerState =
  // The move of the whole folder.
  | "moving"
  | "current"
  | "rolling-back"
  | "rolled-back"
  // The split. Releases before it do not know these names, and then keep what is there.
  | "splitting"
  | "unsplitting"
  | "unsplit";
const MARKER_STATES: ReadonlySet<string> = new Set<MarkerState>([
  "moving",
  "current",
  "rolling-back",
  "rolled-back",
  "splitting",
  "unsplitting",
  "unsplit",
]);

function isMarkerState(value: unknown): value is MarkerState {
  return typeof value === "string" && MARKER_STATES.has(value);
}

interface Marker {
  state: MarkerState;
  /** The data folder of the install that wrote the marker. */
  owner: string;
  /** True when the whole folder came from `~/OpenBot`, so stored paths need the link. */
  moved: boolean;
  split?: SplitJournal;
}

export interface AgentRecords {
  ids: string[];
  workspaces: string[];
}

/** The agents of an install. Null for a new install. */
export function readAgentRecords(userData: string): AgentRecords | "unreadable" | null {
  const database = join(userData, "openbot.db");
  // Releases before the database kept the agents in these files.
  if (!existsSync(database)) return hasAgentFiles(userData) ? "unreadable" : null;
  let connection: DatabaseSync | undefined;
  try {
    connection = new DatabaseSync(database, { readOnly: true });
    return queryAgentRecords(connection);
  } catch {
    return "unreadable";
  } finally {
    connection?.close();
  }
}

export function hasAgentFiles(userData: string): boolean {
  return ["bots.json", "agents.json"].some((name) => existsSync(join(userData, name)));
}

export function queryAgentRecords(database: DatabaseSync): AgentRecords {
  const rows = database
    .prepare("SELECT agent_id AS id, json_extract(agent_json, '$.workspacePath') AS path FROM projection_agents")
    .all();
  return {
    ids: rows.flatMap((row) => (typeof row.id === "string" ? [row.id] : [])),
    workspaces: rows.flatMap((row) => (typeof row.path === "string" ? [row.path] : [])),
  };
}

/** Makes `path` open `folder`. Relative, so it also holds in a container that mounts the home elsewhere. */
export function link(folder: string, path: string, options: WorkspaceFolderOptions): void {
  // A Windows junction needs an absolute target and no administrator rights.
  if ((options.platform ?? process.platform) === "win32") symlinkSync(folder, path, "junction");
  else symlinkSync(relative(dirname(path), folder), path, "dir");
}

/**
 * Claude Code keeps each session in `projects/<path with - for each other character>`. After a move the
 * process has the new path, so the new name must open the old session folder. A folder that both apps
 * keep gets its own copy. Nothing is moved.
 */
export function aliasClaudeSessions(
  configFolders: readonly string[] = [],
  folders: readonly { from: string; to: string; below?: boolean }[],
  copy = false,
): void {
  const slug = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");
  for (const configFolder of configFolders) {
    const projects = join(configFolder, "projects");
    for (const name of names(projects)) {
      const match = folders.find(
        ({ from, below = true }) => name === slug(from) || (below && name.startsWith(`${slug(from)}-`)),
      );
      if (!match || !entry(join(projects, name))?.isDirectory()) continue;
      const alias = join(projects, slug(match.to) + name.slice(slug(match.from).length));
      if (entry(alias) !== null) continue;
      try {
        if (copy) cpSync(join(projects, name), alias, { recursive: true, preserveTimestamps: true });
        else symlinkSync(name, alias, "junction");
      } catch {
        // The app then starts a new provider session. The chat stays.
      }
    }
  }
}

export function busy(folders: readonly string[], options: WorkspaceFolderOptions): boolean {
  const executable = options.executablePath;
  if (executable && folders.some((folder) => inside(folder, executable))) return true;
  if (folders.length === 0) return false;
  return (options.usedByAnotherProcess ?? ((paths) => usedByAnotherProcess(paths, options.platform)))(folders);
}

/** True when another process works in one of the folders or has a file of it open. */
export function usedByAnotherProcess(
  folders: readonly string[],
  platform: NodeJS.Platform = process.platform,
): boolean {
  // Windows refuses to rename a folder that is in use, so the rename itself is the check.
  if (platform === "win32") return false;
  const real = folders.map((folder) => realpathSync(folder));
  const uses = (path: string) => real.some((folder) => inside(folder, path));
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
        return point !== undefined && inside(real, point);
      });
  } catch {
    return false;
  }
}

export function freeBytes(folder: string): number {
  const stats = statfsSync(folder);
  return stats.bavail * stats.bsize;
}

export function entry(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

export function names(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

export function samePlace(first: string, second: string): boolean {
  try {
    return realpathSync(first) === realpathSync(second);
  } catch {
    return false;
  }
}

export function inside(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}${sep}`);
}

/** The marker of a real folder. A link is not followed: its folder is read under its own name. */
export function readMarker(folder: string): Marker | null {
  if (!entry(folder)?.isDirectory()) return null;
  try {
    const value = JSON.parse(readFileSync(join(folder, WORKSPACE_MARKER_FILE), "utf8"));
    const state = value?.state;
    if (!isMarkerState(state)) return null;
    const marker: Marker = {
      state,
      owner: typeof value.owner === "string" ? value.owner : "",
      moved: value.moved === true,
    };
    if (value.split) {
      marker.split = {
        links: itemList(value.split.links),
        returns: itemList(value.split.returns),
        copies: itemList(value.split.copies),
        narrow: value.split.narrow === true,
        copied: value.split.copied === true,
      };
    }
    return marker;
  } catch {
    return null;
  }
}

/** Only names below the agent folder, so a changed marker cannot name a path outside it. */
function itemList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => {
    if (typeof item !== "string") return false;
    const parts = item.split("/");
    return parts.length <= 2 && parts.every((part) => part !== "" && part !== "." && part !== "..");
  });
}

/** Written beside and renamed over, so a crash leaves the old marker or the new one. */
export function writeMarker(folder: string, marker: Marker): void {
  const path = join(folder, WORKSPACE_MARKER_FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

export function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "unknown";
}
