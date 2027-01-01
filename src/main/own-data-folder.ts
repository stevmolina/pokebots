// The Pokebots build keeps its data in its own folder, so it and the official OpenBot app can be
// installed and run side by side without sharing bots, sign-ins or the single-instance lock.
//
// `electron-builder.custom.yml` adds `openbotUserDataName: "Pokebots"` to the bundled `package.json`.
// A stock build has no such field and keeps the default folder ("OpenBot").
// Earlier Pokebots builds used the "OpenBot" folder, which the official app also uses. On the first
// start with the new folder name, that folder is moved over once, so the person stays signed in, but
// only when it is proven to be from Pokebots and the official app is not installed. The keychain item
// stays "OpenBot Safe Storage" (the app name does not change), so encrypted files still open.

import { existsSync, readFileSync, readlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { readForeignDatabase } from "./foreign-database";

const LEGACY_FOLDER_NAME = "OpenBot";
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/u;
/** Files that only Pokebots writes. The official app has none of them. */
const POKEBOTS_FILES = [
  "openbot-agent-computer-v1.json",
  "openbot-claude-ai-tools-v1.json",
  "openbot-home-agent-rules-v1.json",
  "openbot-keeper-connector-v1.json",
  "openbot-onepassword-machines-v1.json",
  "openbot-thread-auto-archive-v1.json",
];

/** The data folder name that this build asks for, or null for the default. */
export function readOwnDataFolderName(appPath: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(appPath, "package.json"), "utf8"));
    const name =
      typeof manifest === "object" && manifest !== null && "openbotUserDataName" in manifest
        ? manifest.openbotUserDataName
        : null;
    if (typeof name !== "string" || !NAME_PATTERN.test(name) || name === LEGACY_FOLDER_NAME) return null;
    return name;
  } catch {
    return null;
  }
}

export type OwnDataFolderMove = "moved" | "kept" | "fresh" | "not-ours" | "busy" | "failed";

/**
 * Moves the legacy "OpenBot" folder to the build's own folder when the own folder does not exist yet and
 * the legacy folder is proven to be from Pokebots. Otherwise this start is fresh and the folder stays.
 * While a running app holds the legacy folder, or when the move fails, this start keeps using the legacy
 * folder and the move is tried again next start, so nobody is signed out by an empty new folder.
 * A stale lock left by a crash does not block the move.
 */
export function prepareOwnDataFolder(
  appData: string,
  name: string,
  officialAppInstalled: boolean,
): { path: string; move: OwnDataFolderMove } {
  const target = join(appData, name);
  if (existsSync(target)) return { path: target, move: "kept" };
  if (name === "Pokebots Desktop") return { path: target, move: "fresh" };
  const legacy = join(appData, LEGACY_FOLDER_NAME);
  if (!existsSync(legacy)) return { path: target, move: "fresh" };
  if (officialAppInstalled || !fromPokebots(legacy)) return { path: target, move: "not-ours" };
  if (lockPresent(legacy)) return { path: legacy, move: "busy" };
  try {
    renameSync(legacy, target);
    return { path: target, move: "moved" };
  } catch {
    return { path: legacy, move: "failed" };
  }
}

/**
 * True when Pokebots wrote this data folder and the official app has not used its database since. The
 * schema version does not tell: both apps used the numbers from 66 for their own changes. Only Pokebots
 * has the `run_on` column, and only the official app has the search and sync tables.
 */
function fromPokebots(folder: string): boolean {
  const database = join(folder, "openbot.db");
  if (existsSync(database)) {
    try {
      const schema = readForeignDatabase(database, (connection) => ({
        pokebots:
          connection.prepare("SELECT 1 FROM pragma_table_info('projection_agents') WHERE name = 'run_on'").get() !==
          undefined,
        official:
          connection
            .prepare("SELECT 1 FROM sqlite_master WHERE name IN ('thread_message_search_map', 'sync_message_changes')")
            .get() !== undefined,
      }));
      if (schema.official) return false;
      if (schema.pokebots) return true;
    } catch {
      return false;
    }
  }
  return POKEBOTS_FILES.some((file) => existsSync(join(folder, file)));
}

/** True while a running app holds the folder: Chromium's `SingletonLock` links to "<host>-<pid>". */
function lockPresent(folder: string): boolean {
  let target: string;
  try {
    target = readlinkSync(join(folder, "SingletonLock"));
  } catch {
    return false;
  }
  const pid = Number(target.slice(target.lastIndexOf("-") + 1));
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
