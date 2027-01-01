// The folder of the agents and their shared files is `~/Pokebots`. Releases before this one used
// `~/OpenBot`, and the official OpenBot app still does, on the same computer too.
//
// A new install uses `~/Pokebots`. An existing install changes over once, only as far as it can prove
// which folders are its own:
//
// - A build with its own data folder runs next to the official app. It takes its own folders and leaves
//   the rest (`workspace-split.ts`).
// - Any other build, such as a server, moves the whole folder with one `rename` (no copy), then makes a
//   link from the old path, so each path that is stored in the database, a routine, a script or a git
//   worktree still opens.
//
// When something is not certain, the folder stays where it is and no file changes.
//
// A small marker file inside `~/Pokebots` records the state, so a start after a crash finishes the work,
// and a rollback stays a rollback.

import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { legacyAgentId } from "@pokebots/contracts/validation";
import {
  type AgentRecords,
  aliasClaudeSessions,
  busy,
  entry,
  errorCode,
  freeBytes,
  inside,
  link,
  MINIMUM_FREE_BYTES,
  mounted,
  names,
  PREVIOUS_WORKSPACE_FOLDER_NAME,
  readAgentRecords,
  readMarker,
  SESSIONS_FOLDER,
  samePlace,
  WORKSPACE_FOLDER_NAME,
  WORKSPACE_MARKER_FILE,
  type WorkspaceFolder,
  type WorkspaceFolderOptions,
  writeMarker,
} from "./workspace-files";
import { separateWorkspace, unsplitWorkspace } from "./workspace-split";

export { PREVIOUS_WORKSPACE_FOLDER_NAME, type WorkspaceFolder, type WorkspaceFolderOptions } from "./workspace-files";

const SUBFOLDERS = ["Agents", "Bots", "Servers", "Shared"];

export function prepareWorkspaceFolder(options: WorkspaceFolderOptions): WorkspaceFolder {
  const previous = join(options.home, PREVIOUS_WORKSPACE_FOLDER_NAME);
  const target = join(options.home, WORKSPACE_FOLDER_NAME);

  const interrupted = finishRollback(previous, target, options);
  if (interrupted) return interrupted;

  const separate = options.separate === true;
  const records = readAgentRecords(options.userData);
  const targetMarker = readMarker(target);
  // Only the install that split the folder finishes or undoes it.
  if (targetMarker?.split && targetMarker.owner === options.userData) {
    const journal = targetMarker.split;
    if (targetMarker.state === "unsplitting" || targetMarker.state === "unsplit")
      return unsplitWorkspace(previous, target, options);
    if (targetMarker.state !== "splitting") return { root: target, status: "current" };
    if (records === null || records === "unreadable") {
      return { root: previous, status: "unknown-owner", detail: "The agent list cannot be read." };
    }
    return separateWorkspace({ previous, target, records, options, journal, narrow: journal.narrow });
  }
  if (targetMarker) {
    const previousEntry = entry(previous);
    const wholeLink = previousEntry?.isSymbolicLink() === true && samePlace(previous, target);
    // An official app that is installed later must not write into this folder through that link.
    if (separate && wholeLink && targetMarker.moved && targetMarker.owner === options.userData) {
      if (records === null || records === "unreadable") return { root: target, status: "current" };
      const result = separateWorkspace({ previous, target, records, options, journal: null, narrow: true });
      return result.status === "split" ? result : { ...result, detail: `Not separated yet (${result.status}).` };
    }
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
      if (samePlace(previous, target)) aliasMovedSessions(options, previous, target);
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

  if (records === "unreadable")
    return { root: previous, status: "unknown-owner", detail: "The agent list cannot be read." };
  if (previousEntry.isSymbolicLink()) return { root: previous, status: "linked" };
  if (separate) return separateWorkspace({ previous, target, records, options, journal: null, narrow: false });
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
 * Moves the folders back to `~/OpenBot` and leaves a link for each in `~/Pokebots`, so paths written
 * since the move still open. Later starts keep `~/OpenBot`. Run it while the app is closed, or before
 * it starts.
 */
export function rollbackWorkspaceFolder(options: WorkspaceFolderOptions): WorkspaceFolder {
  const previous = join(options.home, PREVIOUS_WORKSPACE_FOLDER_NAME);
  const target = join(options.home, WORKSPACE_FOLDER_NAME);
  const interrupted = finishRollback(previous, target, options);
  if (interrupted) return interrupted;
  const marker = readMarker(target);
  if (marker?.split && marker.owner === options.userData) return unsplitWorkspace(previous, target, options);
  if (!marker?.moved)
    return { root: marker ? target : previous, status: "failed", detail: "There is no move to undo." };
  const previousEntry = entry(previous);
  if (previousEntry !== null && !(previousEntry.isSymbolicLink() && samePlace(previous, target)))
    return { root: target, status: "failed", detail: `${previous} exists and is not the link to ${target}.` };
  if (busy([target], options)) return { root: target, status: "in-use" };
  writeMarker(target, { ...marker, state: "rolling-back" });
  return finishRollback(previous, target, options) ?? { root: target, status: "failed" };
}

/** Finishes a rollback of the whole folder that started, at any step. Returns null when there is none. */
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
  aliasMovedSessions(options, target, previous);
  if (marker.state === "rolling-back") writeMarker(previous, { ...marker, state: "rolled-back" });
  return { root: previous, status: "rolled-back" };
}

function reasonToKeep(
  previous: string,
  target: string,
  records: AgentRecords,
  options: WorkspaceFolderOptions,
): Pick<WorkspaceFolder, "status" | "detail"> | null {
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
    if (busy([target], options)) return { status: "in-use" };
  }
  if ((options.mounted ?? mounted)(previous, options.home)) return { status: "mounted" };
  const free = (options.freeBytes ?? freeBytes)(options.home);
  if (free < MINIMUM_FREE_BYTES) return { status: "low-disk" };
  if (busy([previous], options)) return { status: "in-use" };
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
  aliasMovedSessions(options, previous, target);
  return { root: target, status: "moved" };
}

/** The sessions of the whole folder and of each folder below it. */
function aliasMovedSessions(options: WorkspaceFolderOptions, from: string, to: string): void {
  aliasClaudeSessions(options.claudeConfigFolders, [
    { from, to, below: false },
    ...SUBFOLDERS.map((child) => ({ from: join(from, child), to: join(to, child) })),
  ]);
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
