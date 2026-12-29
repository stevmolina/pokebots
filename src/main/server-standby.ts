/**
 * The standby of a server update in a container (`docker/vps-update/openbot-vps-update`). The host
 * makes the new container while the old one still serves. The container loads the app, opens no file
 * of the data folder, reports "warm", and waits for a grant. The host writes the grant only after it
 * proved that the old container stopped. Then this process takes the owner lock of the data folder,
 * unlocks the keyring, and the start goes on as a normal one.
 *
 * Call it before anything reads or writes `userData` or the keyring. A failure ends the process: it
 * never continues without the lock.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** The status folder of the host, which the container mounts read-only. */
const GRANT_FILE = "/var/lib/openbot-update/status/standby-grant";
const POLL_MS = 50;
const DEFAULT_GRANT_SECONDS = 900;
/** The old server is stopped when the grant comes, so the lock is free. */
const LOCK_SECONDS = 30;

/** Kept open until the process ends: the lock is on this open file. */
let ownerLock: number | null = null;

function report(line: string): void {
  process.stderr.write(`Standby: ${line}\n`);
}

function granted(nonce: string): boolean {
  try {
    return readFileSync(GRANT_FILE, "utf8").trim() === nonce;
  } catch {
    return false;
  }
}

export async function awaitStandbyTakeover(env: NodeJS.ProcessEnv): Promise<void> {
  const nonce = env.POKEBOTS_STANDBY_NONCE;
  if (!nonce) return;
  const seconds = Number(env.POKEBOTS_STANDBY_SECONDS) || DEFAULT_GRANT_SECONDS;
  delete env.POKEBOTS_STANDBY_NONCE;
  delete env.POKEBOTS_STANDBY_SECONDS;
  const cacheHome = env.POKEBOTS_STANDBY_CACHE_HOME;
  delete env.POKEBOTS_STANDBY_CACHE_HOME;
  const runtime = env.XDG_RUNTIME_DIR;
  const home = env.HOME;
  if (!runtime || !home) throw new Error("A standby needs XDG_RUNTIME_DIR and HOME.");

  writeFileSync(join(runtime, "standby-warm"), `${nonce}\n`, { mode: 0o600 });
  report("warm.");
  const deadline = Date.now() + seconds * 1_000;
  while (!granted(nonce)) {
    if (Date.now() >= deadline) {
      report(`no grant in ${seconds} s. This standby ends.`);
      process.exit(1);
    }
    await delay(POLL_MS);
  }

  if (cacheHome) env.XDG_CACHE_HOME = cacheHome;
  else delete env.XDG_CACHE_HOME;

  const state = join(home, ".config", "openbot-container");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  ownerLock = openSync(join(state, "owner.lock"), "a", 0o600);
  try {
    // `flock` locks the open file that this process shares with it, so the lock stays when it exits.
    execFileSync("flock", ["-w", String(LOCK_SECONDS), "3"], { stdio: ["ignore", "ignore", "inherit", ownerLock] });
  } catch {
    report("another Pokebots server uses the data folder. This standby ends.");
    process.exit(1);
  }
  const keyring = execFileSync(join(process.resourcesPath, "hosting", "openbot-unlock-keyring"), {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
  if (keyring) env.GNOME_KEYRING_CONTROL = keyring;
  report("granted. The start goes on.");
}
