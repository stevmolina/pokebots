// The Pokebots build keeps its data in its own folder, so it and the official OpenBot app can be
// installed and run side by side without sharing bots, sign-ins or the single-instance lock.
//
// `electron-builder.custom.yml` adds `openbotUserDataName: "Pokebots"` to the bundled `package.json`.
// A stock build has no such field and keeps the default folder ("OpenBot").
// Earlier Pokebots builds used the "OpenBot" folder. On the first start with the new folder name,
// that folder is moved over once, so the person stays signed in. The keychain item stays
// "OpenBot Safe Storage" (the app name does not change), so encrypted files still open.

import { existsSync, readFileSync, readlinkSync, renameSync } from "node:fs";
import { join } from "node:path";

const LEGACY_FOLDER_NAME = "OpenBot";
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/u;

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

export type OwnDataFolderMove = "moved" | "kept" | "fresh" | "busy" | "failed";

/**
 * Moves the legacy "OpenBot" folder to the build's own folder when the own folder does not exist yet.
 * While a running app holds the legacy folder, or when the move fails, this start keeps using the legacy
 * folder and the move is tried again next start, so nobody is signed out by an empty new folder.
 * A stale lock left by a crash does not block the move.
 */
export function prepareOwnDataFolder(appData: string, name: string): { path: string; move: OwnDataFolderMove } {
  const target = join(appData, name);
  if (existsSync(target)) return { path: target, move: "kept" };
  if (name === "Pokebots Desktop") return { path: target, move: "fresh" };
  const legacy = join(appData, LEGACY_FOLDER_NAME);
  if (!existsSync(legacy)) return { path: target, move: "fresh" };
  if (lockPresent(legacy)) return { path: legacy, move: "busy" };
  try {
    renameSync(legacy, target);
    return { path: target, move: "moved" };
  } catch {
    return { path: legacy, move: "failed" };
  }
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
