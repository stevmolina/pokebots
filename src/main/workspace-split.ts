// The split of `~/OpenBot`, for a build that runs next to the official OpenBot app. Both apps used that
// folder, so this install takes only what its records prove is its own:
//
// - An agent or local server folder that only this install records moves to `~/Pokebots`, with a link at
//   its old path, so each stored path still opens. The official app ignores a link that it does not know.
// - A folder that both installs record, and the shared folder, have no single owner. They are copied.
//   The original is never moved, changed or deleted.
// - Everything else stays where it is.
//
// A move of the whole folder (`workspace-folder.ts`) leaves a link at `~/OpenBot`, and an official app
// that is installed later would write into `~/Pokebots` through it. The same work replaces that link
// with a real folder ("narrow").
//
// The marker holds the plan before a file changes, so a start after a crash finishes it.

import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { legacyAgentId } from "@pokebots/contracts/validation";
import { readForeignDatabase } from "./foreign-database";
import {
  type AgentRecords,
  aliasClaudeSessions,
  busy,
  entry,
  errorCode,
  freeBytes,
  hasAgentFiles,
  inside,
  link,
  MINIMUM_FREE_BYTES,
  mounted,
  names,
  queryAgentRecords,
  readMarker,
  SESSIONS_FOLDER,
  type SplitJournal,
  samePlace,
  WORKSPACE_MARKER_FILE,
  type WorkspaceFolder,
  type WorkspaceFolderOptions,
  writeMarker,
} from "./workspace-files";

/** The folders whose entries each have an owner. */
const OWNED_PARENTS = ["Agents", "Bots", "Servers"];
const SHARED_FOLDER = "Shared";
const COPY_SUFFIX = ".pokebots-copy";
/** Files that a system or this app puts in a folder by itself. */
const IGNORED_NAMES = new Set([".DS_Store", WORKSPACE_MARKER_FILE, `${WORKSPACE_MARKER_FILE}.tmp`]);
/** What stays in `~/Pokebots` when the whole-folder link goes: this app's own. */
const OWN_TOP_LEVEL = new Set([...OWNED_PARENTS, SESSIONS_FOLDER, "backups"]);

interface SplitRequest {
  previous: string;
  target: string;
  records: AgentRecords;
  options: WorkspaceFolderOptions;
  /** The plan of a split that stopped before its end. */
  journal: SplitJournal | null;
  narrow: boolean;
}

interface Owned {
  has: (item: string) => boolean;
}

/** Splits, or finishes a split. When something is not certain, no file changes. */
export function separateWorkspace(request: SplitRequest): WorkspaceFolder {
  const { previous, target, options, journal, narrow } = request;
  // First, so that each stored path opens whatever happens next.
  if (journal) relink(previous, target, journal, options);
  const kept = (status: WorkspaceFolder["status"], detail?: string): WorkspaceFolder => ({
    root: narrow ? target : previous,
    status,
    ...(detail ? { detail } : {}),
  });

  if (!journal && !narrow && !usableTarget(target)) return kept("target-exists");
  const theirs = otherOwned(previous, target, options);
  if (theirs === "unreadable") return kept("shared", "The other app's agent list cannot be read.");
  const planned = plan(request, theirs);
  if (planned.linked) return kept("linked", planned.linked);

  const blocked = reasonToWait(request, planned.journal);
  if (blocked) return kept(blocked);

  try {
    apply(request, planned.journal);
  } catch (error) {
    // A crash in a test has no code. A file system error has one.
    if (!(error instanceof Error && "code" in error)) throw error;
    if (!narrow) undo(previous, target, planned.journal, options, journal?.copied === true);
    return kept("failed", errorCode(error));
  }
  const { links, returns, copies } = planned.journal;
  const returned = returns.length > 0 ? `, gave ${returns.length} back` : "";
  return {
    root: target,
    status: "split",
    detail: `moved ${links.length}, copied ${copies.length}${returned}, left ${planned.unknown} that no app records`,
  };
}

/**
 * Moves this install's folders back to `~/OpenBot` and keeps a link in `~/Pokebots` for each. Files that
 * were added to a copy come back too, and no file is overwritten. The copies stay.
 */
export function unsplitWorkspace(previous: string, target: string, options: WorkspaceFolderOptions): WorkspaceFolder {
  const marker = readMarker(target);
  const journal = marker?.split;
  if (!marker || !journal) return { root: previous, status: "failed", detail: "There is no split to undo." };
  if (marker.state === "unsplit") return { root: previous, status: "rolled-back" };
  if (marker.state !== "unsplitting") {
    const used = journal.links.map((item) => join(target, item)).filter((path) => entry(path)?.isDirectory());
    if (busy(used, options)) return { root: target, status: "in-use" };
    writeMarker(target, { ...marker, state: "unsplitting" });
    options.onStep?.("marked");
  }
  mkdirSync(previous, { recursive: true, mode: 0o700 });
  for (const item of journal.links) {
    const old = join(previous, item);
    const moved = join(target, item);
    if (entry(old)?.isSymbolicLink() && samePlace(old, moved)) unlinkSync(old);
    if (entry(old) === null && entry(moved)?.isDirectory()) {
      mkdirSync(dirname(old), { recursive: true, mode: 0o700 });
      renameSync(moved, old);
      options.onStep?.("renamed");
    }
    if (entry(moved) === null && entry(old)?.isDirectory()) {
      mkdirSync(dirname(moved), { recursive: true, mode: 0o700 });
      link(old, moved, options);
      options.onStep?.("linked");
    }
  }
  for (const item of journal.copies) {
    if (entry(join(target, item)) === null) continue;
    addMissing(join(target, item), join(previous, item));
    options.onStep?.("copied");
  }
  rewriteReferences(
    [...journal.links, ...journal.copies].map((item) => join(previous, item)),
    journal.copies.map((item) => ({ from: join(target, item), to: join(previous, item) })),
  );
  aliasClaudeSessions(
    options.claudeConfigFolders,
    journal.links.map((item) => ({ from: join(target, item), to: join(previous, item) })),
  );
  writeMarker(target, { ...marker, state: "unsplit" });
  return { root: previous, status: "rolled-back" };
}

/** A folder that is absent, or holds only what this app put there before a split. */
function usableTarget(target: string): boolean {
  const found = entry(target);
  if (found === null) return true;
  if (!found.isDirectory()) return false;
  return names(target).every((name) => name === SESSIONS_FOLDER || name === ".DS_Store");
}

/** The folders that an install records, as paths below the agent folder. */
function owned(records: AgentRecords, roots: readonly string[], dataFolder: string): Set<string> {
  const items = new Set<string>();
  for (const id of records.ids) {
    for (const item of [`Agents/${id}`, `Bots/${legacyAgentId(id)}`, `Agents/${legacyAgentId(id)}`, `Bots/${id}`]) {
      items.add(item);
      items.add(`${item}.openbot-stage`);
    }
  }
  for (const workspace of records.workspaces) {
    const root = roots.find((candidate) => inside(candidate, workspace));
    if (!root) continue;
    const [parent, name] = relative(root, workspace).split(/[\\/]/u);
    if (parent && name && OWNED_PARENTS.includes(parent)) items.add(`${parent}/${name}`);
  }
  for (const server of names(join(dataFolder, "local-servers"))) items.add(`Servers/${server}`);
  return items;
}

/** What the other installs record. "unreadable" when one of them has agents that cannot be read. */
function otherOwned(previous: string, target: string, options: WorkspaceFolderOptions): Owned | "unreadable" {
  const sets: Set<string>[] = [];
  for (const folder of options.otherDataFolders ?? []) {
    if (resolve(folder) === resolve(options.userData)) continue;
    const database = join(folder, "openbot.db");
    let records: AgentRecords = { ids: [], workspaces: [] };
    if (existsSync(database)) {
      try {
        records = readForeignDatabase(database, queryAgentRecords);
      } catch {
        return "unreadable";
      }
    } else if (hasAgentFiles(folder)) return "unreadable";
    sets.push(owned(records, [previous, target], folder));
  }
  return { has: (item) => sets.some((set) => set.has(item)) };
}

function plan(request: SplitRequest, theirs: Owned) {
  const { previous, target, records, options, journal, narrow } = request;
  const mine = owned(records, [previous, target], options.userData);
  const source = narrow ? target : previous;
  const links = new Set(journal?.links);
  const returns = new Set(journal?.returns);
  const copies = new Set(journal?.copies);
  let unknown = 0;
  let linked: string | null = null;

  for (const parent of OWNED_PARENTS) {
    // The parent itself can be a link to another disk. Nothing is moved through it.
    if (entry(join(source, parent))?.isSymbolicLink()) linked = `${parent} is a link.`;
    for (const name of names(join(source, parent))) {
      if (name.startsWith(".") || name.endsWith(COPY_SUFFIX)) continue;
      const item = `${parent}/${name}`;
      const found = entry(join(source, item));
      const ours = mine.has(item);
      const other = theirs.has(item);
      if (!ours && !other) {
        if (!links.has(item) && !returns.has(item) && !copies.has(item)) unknown += 1;
        continue;
      }
      if (found?.isSymbolicLink()) {
        // A link that this work made. A link that the user made stays, and then nothing changes.
        if (ours && !other && samePlace(join(previous, item), join(target, item))) links.add(item);
        else if (ours) linked = `${item} is a link.`;
        continue;
      }
      if (ours && other) copies.add(item);
      else if (ours) links.add(item);
      else if (narrow) returns.add(item);
    }
  }
  const common = narrow
    ? names(target).filter(
        (name) => !OWN_TOP_LEVEL.has(name) && !IGNORED_NAMES.has(name) && !name.endsWith(COPY_SUFFIX),
      )
    : names(previous).filter((name) => name === SHARED_FOLDER);
  for (const name of common) {
    if (entry(join(source, name))?.isSymbolicLink()) linked = `${name} is a link.`;
    else copies.add(name);
  }
  const result: SplitJournal = {
    links: [...links],
    returns: [...returns],
    copies: [...copies],
    narrow,
    copied: journal?.copied === true,
  };
  return { journal: result, unknown, linked };
}

function reasonToWait(request: SplitRequest, journal: SplitJournal): WorkspaceFolder["status"] | null {
  const { previous, target, options, narrow } = request;
  const source = narrow ? target : previous;
  const present = [...journal.links, ...journal.copies]
    .map((item) => join(source, item))
    .filter((path) => entry(path) !== null && !entry(path)?.isSymbolicLink());
  const isMounted = options.mounted ?? mounted;
  const folders = [source, ...present.filter((path) => entry(path)?.isDirectory())];
  if (folders.some((folder) => isMounted(folder, options.home))) return "mounted";
  const size = journal.copies.reduce((total, item) => total + treeSize(join(source, item)), 0);
  if ((options.freeBytes ?? freeBytes)(options.home) < size + MINIMUM_FREE_BYTES) return "low-disk";
  // A move back changes the whole of `~/Pokebots`, so no process may use any of it.
  if (busy(narrow ? [target] : present, options)) return "in-use";
  return null;
}

function apply(request: SplitRequest, journal: SplitJournal): void {
  const { previous, target, options, narrow } = request;
  const marker = { owner: options.userData, moved: false, split: journal };
  mkdirSync(target, { recursive: true, mode: 0o700 });
  writeMarker(target, { ...marker, state: "splitting" });
  options.onStep?.("marked");

  if (narrow) {
    if (entry(previous)?.isSymbolicLink()) {
      unlinkSync(previous);
      options.onStep?.("unlinked");
    }
    mkdirSync(previous, { recursive: true, mode: 0o700 });
  }
  for (const item of journal.returns) {
    if (entry(join(target, item)) === null || entry(join(previous, item)) !== null) continue;
    mkdirSync(dirname(join(previous, item)), { recursive: true, mode: 0o700 });
    renameSync(join(target, item), join(previous, item));
    options.onStep?.("returned");
  }
  for (const item of journal.copies) {
    const from = join(narrow ? target : previous, item);
    const to = join(narrow ? previous : target, item);
    if (entry(from) === null) continue;
    // A folder in `~/OpenBot` can hold the other app's files, and a copy that an earlier try finished can
    // hold newer work, so each only gets what it does not have.
    if (narrow || journal.copied) addMissing(from, to);
    else copyWhole(from, to);
    options.onStep?.("copied");
  }
  // From here on a pointer can name a copy, so a later try must not make the copies again.
  journal.copied = true;
  writeMarker(target, { ...marker, state: "splitting" });
  for (const item of journal.links) {
    const old = join(previous, item);
    const moved = join(target, item);
    if (entry(old)?.isDirectory() && entry(moved) === null) {
      mkdirSync(dirname(moved), { recursive: true, mode: 0o700 });
      renameSync(old, moved);
      options.onStep?.("renamed");
    }
    if (entry(moved) === null) continue;
    if (entry(old) === null) {
      mkdirSync(dirname(old), { recursive: true, mode: 0o700 });
      link(moved, old, options);
      options.onStep?.("linked");
    } else if (!samePlace(old, moved)) {
      throw Object.assign(new Error(`Both ${old} and ${moved} exist.`), { code: "CONFLICT" });
    }
  }

  // Pointers inside the folders of this install must name its copies, not the originals.
  rewriteReferences(
    [...journal.links, ...journal.copies].map((item) => join(target, item)),
    journal.copies.map((item) => ({ from: join(previous, item), to: join(target, item) })),
    { previous, own: [...journal.links, ...journal.copies].map((item) => join(previous, item)) },
  );
  if (narrow) {
    rewriteReferences(
      journal.copies.map((item) => join(previous, item)),
      journal.copies.map((item) => ({ from: join(target, item), to: join(previous, item) })),
    );
  }
  options.onStep?.("rewritten");
  const pair = (item: string) => ({ from: join(previous, item), to: join(target, item) });
  aliasClaudeSessions(options.claudeConfigFolders, journal.links.map(pair));
  aliasClaudeSessions(options.claudeConfigFolders, journal.copies.map(pair), true);
  writeMarker(target, { ...marker, state: "current" });
}

/** Makes the link of each folder that moved, after a crash between the move and the link. */
function relink(previous: string, target: string, journal: SplitJournal, options: WorkspaceFolderOptions): void {
  if (journal.narrow && entry(previous)?.isSymbolicLink()) return;
  for (const item of journal.links) {
    const old = join(previous, item);
    const moved = join(target, item);
    if (entry(old) !== null || !entry(moved)?.isDirectory()) continue;
    mkdirSync(dirname(old), { recursive: true, mode: 0o700 });
    link(moved, old, options);
  }
}

/**
 * Puts everything back after a split that failed. The copies are this work's own, so they go, except
 * copies from an earlier try: those can hold newer work, so they stay for the next start.
 */
function undo(
  previous: string,
  target: string,
  journal: SplitJournal,
  options: WorkspaceFolderOptions,
  keepCopies: boolean,
): void {
  for (const item of journal.links.toReversed()) {
    const old = join(previous, item);
    const moved = join(target, item);
    try {
      if (!entry(moved)?.isDirectory()) continue;
      if (entry(old)?.isSymbolicLink() && samePlace(old, moved)) unlinkSync(old);
      if (entry(old) !== null) continue;
      try {
        renameSync(moved, old);
      } catch {
        link(moved, old, options);
      }
    } catch {
      // The link, or the next start, keeps the path open.
    }
  }
  // A folder that could not go back stays, with the marker, and the next start finishes the split.
  if (keepCopies || journal.links.some((item) => entry(join(target, item)) !== null)) return;
  // The pointers in those folders name the originals again.
  rewriteReferences(
    journal.links.map((item) => join(previous, item)),
    journal.copies.map((item) => ({ from: join(target, item), to: join(previous, item) })),
  );
  for (const item of journal.copies) {
    rmSync(join(target, item), { recursive: true, force: true });
    rmSync(join(target, `${item}${COPY_SUFFIX}`), { recursive: true, force: true });
  }
  rmSync(join(target, WORKSPACE_MARKER_FILE), { force: true });
  for (const folder of [...OWNED_PARENTS.map((parent) => join(target, parent)), target]) {
    try {
      // Refuses a folder that is not empty.
      rmdirSync(folder);
    } catch {
      // It holds something, such as the sessions.
    }
  }
}

/** Copies to a folder beside the destination first, so the destination is never half made. */
function copyWhole(from: string, to: string): void {
  const staging = `${to}${COPY_SUFFIX}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  cpSync(from, staging, {
    recursive: true,
    preserveTimestamps: true,
    // A relative link stays relative.
    verbatimSymlinks: true,
    // A copy-on-write clone where the disk has it, as APFS does.
    mode: constants.COPYFILE_FICLONE,
    // A socket or a pipe belongs to the process that made it.
    filter: (source) => {
      const found = entry(source);
      return found !== null && (found.isFile() || found.isDirectory() || found.isSymbolicLink());
    },
  });
  rmSync(to, { recursive: true, force: true });
  renameSync(staging, to);
}

/** Copies what the destination does not have. No file in it changes. */
function addMissing(from: string, to: string): void {
  if (entry(to) === null) {
    copyWhole(from, to);
    return;
  }
  if (!entry(from)?.isDirectory() || !entry(to)?.isDirectory()) return;
  for (const name of names(from)) addMissing(join(from, name), join(to, name));
}

function treeSize(path: string): number {
  const found = entry(path);
  if (!found) return 0;
  if (!found.isDirectory()) return found.size;
  return names(path).reduce((total, name) => total + treeSize(join(path, name)), 0);
}

/**
 * Points absolute links and git pointers below `trees` from each `from` to its `to`, when the
 * destination exists. A repository in the shared folder and a worktree in an agent folder name each
 * other with absolute paths, so without this a commit in the copy would write into the original.
 *
 * With `foreign`, a copied repository also forgets each worktree that is in a folder of the official app,
 * so that no git command in the copy can remove it. Only the record in the copy goes.
 */
function rewriteReferences(
  trees: readonly string[],
  folders: readonly { from: string; to: string }[],
  foreign?: { previous: string; own: readonly string[] },
): void {
  if (folders.length === 0) return;
  const moved = (path: string): string | null => {
    const match = folders.find(({ from }) => inside(from, path));
    if (!match) return null;
    const next = join(match.to, relative(match.from, path));
    return existsSync(next) ? next : null;
  };
  const visit = (path: string, name: string, parents: readonly string[]): void => {
    const found = entry(path);
    if (!found) return;
    try {
      if (found.isSymbolicLink()) {
        const points = readlinkSync(path);
        const next = isAbsolute(points) ? moved(points) : null;
        if (next === null) return;
        replace(path, (beside) => symlinkSync(next, beside));
      } else if (found.isDirectory()) {
        if (name === "node_modules" || (name === "objects" && parents.at(-1) === ".git")) return;
        for (const child of names(path)) visit(join(path, child), child, [...parents, name]);
      } else if (name === ".git" || (name === "gitdir" && parents.at(-2) === "worktrees")) {
        const text = readFileSync(path, "utf8").trimEnd();
        const prefix = name === ".git" ? "gitdir: " : "";
        if (!text.startsWith(prefix)) return;
        const points = text.slice(prefix.length);
        const next = moved(points);
        if (next !== null) replace(path, (beside) => writeFileSync(beside, `${prefix}${next}\n`));
        else if (name === "gitdir" && foreign && isForeign(points, foreign) && existsSync(join(dirname(path), "HEAD")))
          rmSync(dirname(path), { recursive: true });
      }
    } catch {
      // One pointer that cannot change must not stop the split.
    }
  };
  for (const tree of trees) visit(tree, "", []);
}

function isForeign(path: string, { previous, own }: { previous: string; own: readonly string[] }): boolean {
  return inside(previous, path) && !own.some((folder) => inside(folder, path));
}

/** Made beside and renamed over, so a failure or a crash leaves the old pointer or the new one. */
function replace(path: string, make: (beside: string) => void): void {
  const beside = `${path}.pokebots-new`;
  rmSync(beside, { force: true });
  make(beside);
  renameSync(beside, path);
}
