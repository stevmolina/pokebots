// End-to-end check of the update from the app on a VPS (docs/docker.md#updates-from-the-app-on-a-vps-pokebots).
// It runs the real `docker/vps-update/openbot-vps-update` as root in an Ubuntu container, with a
// stand-in `docker` command that keeps images, tags and one Pokebots container as files. A loop in that
// container acts as `openbot-vps-update.path`. The real `HostedUpdateAdapter` of the app runs here
// and talks to the script only through the request and status folders, as the container app does.
//
// It checks that:
// - the bash rule (`newer_build`) and the app rule (`isNewerServerBuild`) give the same answers;
// - `stage` writes the version, commit and time of a newer build, and nothing for an older one;
// - `stage` makes one small copy of the app state a day, while the server runs. It pauses the container
//   for the last changes, and the copy leaves out agent folders, downloads and provider sign-ins;
// - a copy that was killed does not leave the container paused;
// - the app offers the staged build as "0.73.0+<commit>", and never an older build;
// - when the host stages a newer build after the download, the app names that build when it
//   installs, and the install takes the staged image without a new download;
// - an install request stops the container, copies the app state, moves openbot-vps:current and makes
//   the container again, in that order, and only the newest copies stay;
// - an image that does not come back is rolled back to the old image and the copied app state, and
//   everything that a copy does not have stays as it is on the volume;
// - an install that cannot copy the app state changes nothing and starts the server again;
// - a shell install defers when work starts, readiness is unknown, or there is no newer build;
// - only an app request with nothing newer restarts the container;
// - the prepare step: the app asks the host for `update-prepare` while the server still serves, and
//   the host checks the disk space. The container is not stopped, and the app does not shut down
//   before the host reports "ready". Work that starts during the check makes the restart wait for
//   idle again. The record of the install in installs.log has the time that the app was unavailable;
// - an install does not wait for a pull or a live backup, restarts at once when nothing is staged, and
//   an install that is killed leaves the container running; two prunes at once are no error;
// - an old host (no capability) and an old app (no prepare request) install as before, a prepare
//   that the host never takes ends and removes its request, and the wait for the new build compares
//   the image, not only "online".
//
//   bun scripts/vps-update-e2e.ts
//
// It needs Docker and the image ubuntu:24.04, and installs rsync in it. The report is
// `.openbot-build/vps-update-e2e/report.json`.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import {
  CONTAINER_INSTALL_TIMEOUT_MS,
  HostedUpdateAdapter,
  isNewerServerBuild,
  PREPARE_CAPABILITY,
  parseStagedBuild,
  type ServerImageBuild,
  serverBuildVersion,
  serverImageBuild,
} from "../src/main/hosted-update-adapter";
import { RequestedUpdate } from "../src/main/requested-update";
import { UpdateService } from "../src/main/update-service";

const root = resolve(import.meta.dirname, "..");
const reportRoot = join(root, ".openbot-build", "vps-update-e2e");
const work = join(reportRoot, "work");
const fake = join(work, "fake");
const container = `vps-update-e2e-${randomBytes(4).toString("hex")}`;
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

type Image = { id: string; labels: string; schema: string };
const OLD = { id: "sha256:aaaa", labels: "0.73.0-custom|5dfb288b7|2026-11-26T02:29:12Z" };
const NEW = { id: "sha256:bbbb", labels: "0.73.0-custom|9c41d2e07|2026-11-26T19:04:00Z" };
const OLDER = { id: "sha256:cccc", labels: "0.73.0-custom|1503cf943|2026-11-18T01:30:00Z" };
const BROKEN = { id: "sha256:dddd", labels: "0.73.0-custom|e0e0e0e0e|2026-11-27T08:00:00Z", schema: "71-1" };
const NEXT = { id: "sha256:eeee", labels: "0.74.0-custom|f1f1f1f1f|2026-11-28T08:00:00Z" };
/** A build that the timer stages after the app downloaded NEW. */
const LATER = { id: "sha256:ffff", labels: "0.73.0-custom|a1b2c3d4e|2026-11-26T20:00:00Z" };
/** The build of the prepare scenario: newer than LATER, older than BROKEN. */
const PREP = { id: "sha256:1111", labels: "0.73.0-custom|7a7a7a7a7|2026-11-26T21:00:00Z", schema: "70-1" };
/** A build with the database format of PREP that does not come back online, and one that does. */
const BROKEN_SAME = { id: "sha256:2222", labels: "0.73.0-custom|b2b2b2b2b|2026-11-27T09:00:00Z", schema: "70-1" };
const SAME = { id: "sha256:3333", labels: "0.73.0-custom|c3c3c3c3c|2026-11-27T10:00:00Z", schema: "70-1" };
/** The builds of the concurrency and watchdog cases, oldest first. The last one has another database format. */
const overlapBuild = (index: number, schema: string): Image => ({
  id: `sha256:9${index}`,
  labels: `0.73.0-custom|9${index}9${index}9${index}9|2026-11-29T0${index}:00:00Z`,
  schema,
});
const P1 = overlapBuild(1, "70-1");
const P2 = overlapBuild(2, "70-1");
const P3 = overlapBuild(3, "70-1");
const P4 = overlapBuild(4, "70-1");
const P5 = overlapBuild(5, "72-1");
/** The app state: a copy has it, and a rollback restores it. */
const STATE_FILES = [
  ".config/OpenBot/openbot.db-wal",
  ".config/OpenBot/settings.json",
  ".config/OpenBot/attachments/picture.png",
  ".config/OpenBot/Partitions/openbot-browser/Cookies",
  ".config/OpenBot/Partitions/openbot-browser/Network/Cookies",
  ".config/OpenBot/Partitions/openbot-browser/Local Storage/leveldb/000003.log",
  ".config/openbot-container/keyring-password",
  ".local/share/keyrings/login.keyring",
  "OpenBot/Shared/Data/agent-data.db",
];
/** What an update does not change or what can be downloaded again: no copy has it, and a rollback leaves it. */
const OTHER_FILES = [
  ".bun/install/cache/left-pad@1.3.0/package.json",
  ".npm/_cacache/index-v5/aa/bb",
  ".cache/ms-playwright/chromium-1200/chrome",
  ".claude/settings.json",
  ".config/gh/hosts.yml",
  ".config/OpenBot/Cache/Cache_Data/data_0",
  ".config/OpenBot/Partitions/openbot-browser/Cache/Cache_Data/data_1",
  ".config/OpenBot/Partitions/openbot-browser/Code Cache/js/index",
  ".config/OpenBot/Partitions/openbot-browser/Service Worker/CacheStorage/entry",
  ".config/OpenBot/provider-accounts/claude/token.json",
  ".config/OpenBot/provider-runtimes/claude/bin/claude",
  ".config/OpenBot/provider-state/claude.json",
  ".config/OpenBot/runtimes/node/bin/node",
  ".local/share/pnpm/store/index",
  "OpenBot/Agents/alpha/README.md",
  "OpenBot/Agents/alpha/node_modules/left-pad/index.js",
  "OpenBot/Shared/Files/report.pdf",
];
const DATABASE = ".config/OpenBot/openbot.db";
const COPIES = "/work/backups/openbot-e2e-state";
const COPY = /^\d{8}T\d{6}Z$/u;

/** The time that the app was unavailable in an install after a prepare, for the update budgets. */
let unavailableSeconds: number | undefined;

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "pass" : "FAIL"} ${name}: ${detail}\n`);
}

function run(command: string, args: string[], input?: string) {
  const result = spawnSync(command, args, { encoding: "utf8", input, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

/** A command as root in the Ubuntu container, with the settings of the script. */
function shell(command: string) {
  return run("docker", ["exec", "--interactive", container, "bash", "-euo", "pipefail", "-c", command]);
}

function script(...args: string[]) {
  return shell(`OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update ${args.join(" ")}`);
}

// The script writes as root with umask 077, which a Linux host cannot read through the bind mount.
const read = (path: string) =>
  readFile(path, "utf8").then(
    (text) => text.trim(),
    (error: NodeJS.ErrnoException) =>
      error.code === "EACCES" && path.startsWith(work) ? readIn(`/work${path.slice(work.length)}`) : "",
  );

/** The paths of `paths` that are files in folder `folder` of the Ubuntu container. */
function present(folder: string, paths: string[]): string[] {
  const result = shell(
    `cd ${JSON.stringify(folder)} && for path in ${paths.map((path) => JSON.stringify(path)).join(" ")}; do if [ -f "$path" ]; then echo "$path"; fi; done`,
  );
  return result.stdout.split("\n").filter(Boolean);
}

/** A file in the Ubuntu container, read as root: the copies are root only. */
function readIn(path: string): string {
  return shell(`cat ${JSON.stringify(path)} 2>/dev/null || true`).stdout.trim();
}

/** The complete copies of the app state, oldest first. */
function copies(): string[] {
  return shell(`ls ${COPIES} 2>/dev/null || true`)
    .stdout.split("\n")
    .filter((name) => COPY.test(name))
    .sort();
}

/** The stand-in for `docker`: images, tags and one container, as files in /work/fake. */
const FAKE_DOCKER = String.raw`#!/bin/bash
F=/work/fake
echo "$*" >>"$F/log"
# What the state file of an app request holds at each call of the script.
echo "$1 $(cat /work/update/status/state 2>/dev/null)" >>"$F/states"
tagfile() { echo "$F/tags/$(printf '%s' "$1" | tr '/:' '__')"; }
resolve() {
  if [ -f "$F/images/$1" ]; then echo "$1"; return 0; fi
  if [ "$1" = openbot-openbot-1 ] && [ -f "$F/container" ]; then cat "$F/container"; return 0; fi
  local t; t=$(tagfile "$1")
  if [ -f "$t" ]; then cat "$t"; return 0; fi
  return 1
}
for last; do :; done
case "$1" in
  pull)
    pulled=$(cat "$F/registry")
    if [ -e "$F/slow-pull" ]; then touch "$F/pulling"; sleep "$(cat "$F/slow-pull")"; rm -f "$F/pulling"; fi
    echo "$pulled" >"$(tagfile "$last")" ;;
  image)
    case "$2" in
      inspect) resolve "$last" || exit 1 ;;
      rm) echo "$3" >>"$F/removed"; if [ ! -f "$F/images/$3" ]; then rm -f "$(tagfile "$3")"; fi ;;
      prune)
        if ! mkdir "$F/prune-running" 2>/dev/null; then echo "a prune operation is already running" >&2; exit 1; fi
        if [ -e "$F/slow-prune" ]; then sleep "$(cat "$F/slow-prune")"; fi
        rmdir "$F/prune-running" ;;
    esac ;;
  inspect)
    case "$3" in
      *state-schema*) id=$(resolve "$4") || exit 1; cat "$F/schemas/$id" 2>/dev/null || true ;;
      *Labels*) id=$(resolve "$4") || exit 1; cat "$F/images/$id" ;;
      *State.Running*) cat "$F/running" ;;
      *State.Paused*) if [ -e "$F/paused" ]; then echo true; else echo false; fi ;;
      *Mounts*) echo /work/data ;;
      *Image*) [ -f "$F/container" ] || exit 1; cat "$F/container" ;;
    esac ;;
  exec)
    [ "$(cat "$F/running")" = true ] || exit 1
    id=$(cat "$F/container")
    # The read-ahead of the database.
    if [ "$3" = sh ]; then exit 0; fi
    # The boot marks of the app. Without $F/boot-marks, the image is an older one that writes none.
    if [ "$3" = head ]; then
      [ -f "$F/boot-marks" ] || exit 1
      started=$(date +%s%3N)
      if [ "$(cat "$F/boot-marks")" = stale ] || [[ $last == *.previous.json ]]; then started=1; fi
      printf '{"processStartedAt":%s,"ready":900,"online":5000}' "$started"
      exit 0
    fi
    server=online
    if grep -qxF "$id" "$F/offline-images" 2>/dev/null; then server=offline; fi
    case "$(cat "$F/readiness" 2>/dev/null)" in
      unavailable) printf 'restart_ready=true\n'; exit 1 ;;
      missing) ;;
      busy) printf 'restart_ready=false\nrestart_blockers=agent-turn\n' ;;
      race) printf 'restart_ready=true\n'; echo busy >"$F/readiness" ;;
      *) printf 'restart_ready=true\n' ;;
    esac
    printf 'version=%s\nserver=%s\n' "$(cut -d'|' -f1 "$F/images/$id" | sed 's/-custom$//')" "$server" ;;
  tag) id=$(resolve "$2") || exit 1; echo "$id" >"$(tagfile "$3")" ;;
  # OpenBot writes its last changes when it stops, as SQLite does when it closes.
  stop) echo false >"$F/running"; echo "stopped $(cat "$F/container")" >>/work/data/.config/OpenBot/shutdown.log ;;
  start|restart) echo true >"$F/running" ;;
  # The server writes until it is paused: here a change of the same size, in the same second.
  pause)
    touch "$F/paused"
    if [ -e "$F/write-at-pause" ]; then
      printf 'DATABASE\n' >/work/data/.config/OpenBot/openbot.db
      touch -d @1764000000.200000000 /work/data/.config/OpenBot/openbot.db
    fi ;;
  unpause) rm "$F/paused" ;;
  compose)
    case "$2" in
      config) echo openbot-vps:current ;;
      up)
        if [ -e "$F/slow-up" ]; then touch "$F/upping"; sleep "$(cat "$F/slow-up")"; rm -f "$F/upping"; fi
        cat "$(tagfile openbot-vps:current)" >"$F/container"
        echo true >"$F/running"
        ls "/work/backups/openbot-e2e-state" >"$F/copies-at-start"
        # A new version with another database format changes its data when it starts, as a migration does.
        if [ -e "$F/die-after-up" ] && [ "$(cat "$F/container")" = "$(cat "$F/die-after-up")" ]; then
          echo false >"$F/running"
          echo migrated >/work/data/.config/OpenBot/openbot.db
          touch "$F/died"
          sleep 30
        fi
        if [ "$(cat "$F/container")" = sha256:dddd ]; then
          echo migrated >/work/data/.config/OpenBot/openbot.db
          echo migrated >/work/data/.config/OpenBot/settings.json
          rm /work/data/.local/share/keyrings/login.keyring
          echo changed >/work/data/.config/OpenBot/provider-state/claude.json
          echo new >/work/data/.config/OpenBot/made-by-new-version
          mkdir -p /work/data/OpenBot/Agents/alpha/made-by-new-version && echo new >/work/data/OpenBot/Agents/alpha/made-by-new-version/file
        fi ;;
    esac ;;
  info) echo "[name=seccomp]" ;;
  manifest) [ -f "$F/manifest" ] || exit 1; cat "$F/manifest" ;;
esac
`;

async function setRegistry(image: { id: string }): Promise<void> {
  await writeFile(join(fake, "registry"), `${image.id}\n`);
}

async function fakeLog(): Promise<string[]> {
  return (await read(join(fake, "log"))).split("\n").filter(Boolean);
}

async function waitFor(what: string, test: () => Promise<boolean>, limitMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if (await test()) return true;
    await delay(200);
  }
  process.stdout.write(`timed out waiting for ${what}\n`);
  return false;
}

/** The bash rule, from the real script: one line of six fields for each case. */
function bashRule(cases: string[][]): boolean[] {
  const input = `${cases.map((fields) => fields.map((field) => field || "_").join("\t")).join("\n")}\n`;
  const result = shell(
    [
      `source <(sed '/^main "\\$@"$/d' /opt/vps-update/openbot-vps-update)`,
      "while IFS=$'\\t' read -r a b c d e f; do",
      '  [ "$a" = _ ] && a=; [ "$b" = _ ] && b=; [ "$c" = _ ] && c=; [ "$d" = _ ] && d=; [ "$e" = _ ] && e=; [ "$f" = _ ] && f=',
      '  if newer_build "$a" "$b" "$c" "$d" "$e" "$f"; then echo yes; else echo no; fi',
      `done <<'CASES'\n${input}CASES`,
    ].join("\n"),
  );
  if (result.status !== 0) throw new Error(`bash rule failed: ${result.stderr}`);
  return result.stdout
    .trim()
    .split("\n")
    .map((line) => line === "yes");
}

async function ruleParity(): Promise<void> {
  // version, commit, time of the candidate, then of the running image.
  const cases: Array<{ fields: string[]; newer: boolean; note: string }> = [
    {
      fields: ["0.73.0", "9c41d2e07", "2026-11-26T19:04:00Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: true,
      note: "same version, later commit",
    },
    {
      fields: ["0.73.0", "1503cf943", "2026-11-18T01:30:00Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "same version, earlier commit",
    },
    {
      fields: ["0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "same build",
    },
    {
      fields: ["0.73.0", "5dfb288b7", "2026-11-27T02:29:12Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "same commit, later time",
    },
    {
      fields: ["0.73.0", "9c41d2e07", "2026-11-26T19:04:00Z", "0.73.0", "5dfb288b7", ""],
      newer: true,
      note: "running image has no time",
    },
    { fields: ["0.73.0", "9c41d2e07", "", "0.73.0", "5dfb288b7", ""], newer: false, note: "no times" },
    {
      fields: ["0.73.0", "", "2026-11-26T19:04:00Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "no commit",
    },
    { fields: ["0.74.0", "", "", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"], newer: true, note: "newer version" },
    {
      fields: ["0.72.0", "9c41d2e07", "2026-11-30T00:00:00Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "older version, later time",
    },
    { fields: ["0.73.10", "", "", "0.73.9", "", ""], newer: true, note: "numeric order of versions" },
    {
      fields: ["", "9c41d2e07", "2026-11-26T19:04:00Z", "0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z"],
      newer: false,
      note: "no version",
    },
  ];
  const bash = bashRule(cases.map(({ fields }) => fields));
  cases.forEach(({ fields, newer, note }, index) => {
    const [version, revision, created, runningVersion, runningRevision, runningCreated] = fields;
    const candidate = serverImageBuild(version, revision, created);
    const running = serverImageBuild(runningVersion, runningRevision, runningCreated);
    const app = candidate !== null && running !== null && isNewerServerBuild(candidate, running);
    check(
      `rule: ${note}`,
      app === newer && bash[index] === newer,
      `expected ${newer}, app ${app}, bash ${bash[index]}`,
    );
  });
}

/**
 * Runs beside an install, and installs that die. Slow stand-ins for the pull, the copy and `compose
 * up` hold each run at a known point.
 */
const OVERLAPS = String.raw`
export OPENBOT_VPS_UPDATE_CONFIG=/work/env
U=/opt/vps-update/openbot-vps-update
F=/work/fake
UP=/work/update
ms() { date +%s%3N; }
report() { if eval "$2"; then ok=1; else ok=0; fi; printf 'CASE|%s|%s|%s
' "$1" "$ok" "$3"; }
wait_for() { for _ in $(seq 200); do if eval "$1"; then return 0; fi; sleep 0.05; done; return 1; }
running() { cat $F/running; }
image() { cat $F/container; }
stage_build() { echo "$1" >$F/registry; $U stage >>/work/overlaps.log 2>&1; }
# Writes the request as the app does, runs it as the path unit does, and sets ELAPSED to the time
# until the condition holds.
install_until() {
  local start
  start=$(ms)
  touch $UP/requests/update-install
  $U request >/work/install.log 2>&1 &
  INSTALL=$!
  wait_for "$1"
  ELAPSED=$(($(ms) - start))
}

for kind in timer request; do
  if [ $kind = timer ]; then first=sha256:91 second=sha256:92; else first=sha256:93 second=sha256:94; fi
  stage_build $first
  echo $second >$F/registry
  echo 4 >$F/slow-pull
  if [ $kind = timer ]; then $U stage >/work/stage.log 2>&1 & else
    touch $UP/requests/update-stage
    $U request >/work/stage.log 2>&1 &
  fi
  STAGE=$!
  wait_for '[ -e $F/pulling ]'
  install_until '[ "$(image)" = '$first' ]'
  pulling=$([ -e $F/pulling ] && echo yes || echo no)
  wait $INSTALL; installed=$?
  wait $STAGE; staged=$?
  rm -f $F/slow-pull
  report "an install does not wait for the pull of a stage $kind"     "[ $ELAPSED -lt 2000 ] && [ $pulling = yes ] && [ $installed = 0 ] && [ $staged = 0 ]"     "$ELAPSED ms, pull still running: $pulling, exits $installed $staged"
  report "the stage $kind then offers the newer build and leaves no state"     "[ \$(cat $UP/host/staged-image) = $second ] && [ -e $UP/status/staged.ready ] && [ ! -e $UP/status/state ] && [ \$(cat $F/tags/openbot-vps_staged) = $second ]"     "staged $(cat $UP/host/staged-image 2>/dev/null), state $(cat $UP/status/state 2>/dev/null || echo none)"
done

# A live backup: its first copy takes 4 s.
printf '#!/bin/bash
case "$*" in *partial.live*) if [ -e /work/fake/slow-copy ]; then touch /work/fake/copying; sleep 4; rm /work/fake/slow-copy; fi ;; esac
exec /usr/bin/rsync "$@"
' >/usr/local/bin/rsync
chmod 0755 /usr/local/bin/rsync
copies_before=$(ls /work/backups/openbot-e2e-state)
touch $F/slow-copy
$U backup >/work/backup.log 2>&1 &
BACKUP=$!
wait_for '[ -e $F/copying ]'
install_until '[ "$(image)" = sha256:94 ]'
wait $INSTALL; installed=$?
wait $BACKUP; backup=$?
rm -f /usr/local/bin/rsync $F/copying
report "an install does not wait for a live backup" "[ $ELAPSED -lt 2000 ] && [ $installed = 0 ]" "$ELAPSED ms, exit $installed"
report "the backup that an install overlapped keeps no copy"   "[ $backup = 0 ] && grep -q 'an install ran during it' /work/backup.log && [ \"\$(ls /work/backups/openbot-e2e-state)\" = \"$copies_before\" ]"   "exit $backup, $(tail -n 1 /work/backup.log)"

# Nothing staged: the app has stopped its work, so no download.
echo 4 >$F/slow-pull
pulls=$(grep -c '^pull' $F/log)
restarts=$(grep -c '^restart' $F/log)
install_until '[ "$(grep -c "^restart" '$F'/log)" -gt '$restarts' ]'
wait $INSTALL; installed=$?
rm -f $F/slow-pull
report "with nothing staged the container restarts at once, without a pull"   "[ $ELAPSED -lt 2000 ] && [ $installed = 0 ] && [ $(grep -c '^pull' $F/log) = $pulls ] && [ $(running) = true ]"   "$ELAPSED ms, $(($(grep -c '^pull' $F/log) - pulls)) pulls"

# A script that dies after the stop. TERM runs its trap; KILL leaves the repair to "resume".
for signal in TERM KILL; do
  stage_build sha256:95
  echo 30 >$F/slow-up
  rm -f $F/upping
  touch $UP/requests/update-install
  setsid $U request >/work/killed.log 2>&1 &
  RUN=$!
  wait_for '[ -e $F/upping ]'
  stopped=$(running)
  rm $F/slow-up
  kill -$signal -- -$RUN
  wait $RUN 2>/dev/null
  if [ $signal = KILL ]; then
    report "a killed install leaves a record of itself" "[ -e $UP/host/open-install ] && [ $(running) = false ]" "running $(running)"
    $U resume >>/work/killed.log 2>&1
  fi
  report "an install that gets $signal after the stop leaves the old build running"     "[ $stopped = false ] && [ $(running) = true ] && [ \$(image) = sha256:94 ] && [ ! -e $UP/host/open-install ]"     "running $(running), image $(image), $(tail -n 1 /work/killed.log)"
  rm -f $UP/status/state
done

# The new build changes the database and dies, and then the host script is killed.
stage_build sha256:95
printf 'before the install
' >/work/data/.config/OpenBot/openbot.db
echo sha256:95 >$F/die-after-up
rm -f $F/died
touch $UP/requests/update-install
setsid $U request >/work/killed.log 2>&1 &
RUN=$!
wait_for '[ -e $F/died ]'
kill -KILL -- -$RUN
wait $RUN 2>/dev/null
rm $F/die-after-up
$U resume >>/work/killed.log 2>&1
report "a killed install of a build that died goes back to the old build and its data"   "[ $(running) = true ] && [ $(image) = sha256:94 ] && [ \"\$(cat /work/data/.config/OpenBot/openbot.db)\" = 'before the install' ]"   "running $(running), image $(image), database $(cat /work/data/.config/OpenBot/openbot.db)"
rm -f $UP/status/state

# A prepare holds its image, also when a tick pulls a newer one.
stage_build sha256:95
touch $UP/requests/update-prepare
$U request >/work/prepare.log 2>&1
stage_build sha256:2222
echo sha256:aaaa >$F/registry
$U stage >>/work/overlaps.log 2>&1
report "a stage keeps the prepared image"   "[ \$(cat $UP/host/staged-image) = sha256:95 ] && [ \$(cat $F/tags/openbot-vps_staged) = sha256:95 ]"   "staged $(cat $UP/host/staged-image 2>/dev/null)"

# Two prunes: another script holds the shared lock, then Docker itself refuses.
flock /work/prune-lock sleep 3 &
HOLDER=$!
sleep 0.2
$U stage >/work/prune.log 2>&1; locked=$?
wait $HOLDER
mkdir $F/prune-running
$U stage >>/work/prune.log 2>&1; refused=$?
rmdir $F/prune-running
report "a prune beside another prune is skipped without an error"   "[ $locked = 0 ] && [ $refused = 0 ] && [ $(grep -c 'another image prune runs' /work/prune.log) -ge 3 ] && ! grep -qE 'ERROR|Could not delete' /work/prune.log"   "exits $locked $refused, $(grep -c 'another image prune runs' /work/prune.log) skips"
`;

async function overlaps(): Promise<void> {
  await writeFile(join(work, "overlaps.sh"), OVERLAPS);
  const result = shell("bash /work/overlaps.sh");
  const cases = result.stdout.split("\n").filter((line) => line.startsWith("CASE|"));
  for (const line of cases) {
    const [, name = "", ok, detail = ""] = line.split("|");
    check(name, ok === "1", detail);
  }
  check("all overlap cases ran", cases.length === 13, `${cases.length} cases, ${result.stderr.slice(-800)}`);
}

/**
 * The Engine API of a download with two layers of 100 and 300 bytes. It writes down what the state file
 * holds after each line, as the app can read it then.
 */
const FAKE_PULL = `#!/bin/bash
case "$*" in *--unix-socket*) ;; *) exit 1 ;; esac
line() { echo "$1"; sleep 0.4; cat /work/update/status/state >>/work/fake/pull-states; }
for id in aaaaaaaaaaaa bbbbbbbbbbbb; do line '{"status":"Pulling fs layer","progressDetail":{},"id":"'$id'"}'; done
line '{"status":"Downloading","progressDetail":{"current":50,"total":100},"progress":"[=>  ]","id":"aaaaaaaaaaaa"}'
line '{"status":"Download complete","progressDetail":{},"id":"aaaaaaaaaaaa"}'
line '{"status":"Downloading","progressDetail":{"current":100,"total":300},"progress":"[==> ]","id":"bbbbbbbbbbbb"}'
line '{"status":"Download complete","progressDetail":{},"id":"bbbbbbbbbbbb"}'
`;

/** A build with another database format than every build before it, so that its install makes a copy. */
const STEPS: Image = { id: "sha256:7e57", labels: "0.73.0-custom|d4d4d4d4d|2026-11-30T08:00:00Z", schema: "73-1" };

const PROGRESS = String.raw`
export OPENBOT_VPS_UPDATE_CONFIG=/work/env DOCKER_SOCKET=/work/fake/socket PATH=/work/progress-bin:$PATH
U=/opt/vps-update/openbot-vps-update
F=/work/fake
UP=/work/update
report() { if eval "$2"; then ok=1; else ok=0; fi; printf 'CASE|%s|%s|%s\n' "$1" "$ok" "$3"; }
record() { echo '{"at":"x","from":"a","to":"b","result":"'$1'","downtimeSeconds":'$2',"boot":null}'; }
request() { touch $UP/requests/update-$1; $U request >>/work/progress.log 2>&1; }
rm -f $UP/host/prepared $UP/status/state $F/pull-states
touch $F/socket
echo '{"SchemaV2Manifest":{"layers":[{"size":100,"digest":"sha256:aaaaaaaaaaaa0000"},{"size":300,"digest":"sha256:bbbbbbbbbbbb0000"}]}}' >$F/manifest

{ record installed 40.2; record rolled-back 500.0; record installed 90.0; } >$UP/host/installs.log
echo sha256:7e57 >$F/registry
request stage
report "with two installs on record there is no time estimate" "[ ! -e $UP/status/estimate ]" "$(cat $UP/status/estimate 2>/dev/null || echo none)"
percents=$(grep -o 'downloading [0-9]*' $F/pull-states | uniq | awk '{print $2}' | paste -sd' ')
report "a download writes the percent of the bytes that arrived" "[ '$percents' = '12 25 50 99' ]" "$percents"
report "a finished request leaves no state" "[ ! -e $UP/status/state ]" "$(cat $UP/status/state 2>/dev/null || echo none)"

record installed 61.4 >>$UP/host/installs.log
request stage
report "with three installs the estimate is their median, in whole seconds" "[ \"\$(cat $UP/status/estimate)\" = 62 ]" "$(cat $UP/status/estimate 2>/dev/null || echo none)"

printf '#!/bin/bash\necho "rsync $(cat /work/update/status/state 2>/dev/null)" >>/work/fake/states\nexec /usr/bin/rsync "$@"\n' >/work/progress-bin/rsync
chmod 0755 /work/progress-bin/rsync
: >$F/states
request install; code=$?
steps=$(grep -o 'installing [a-z]*' $F/states | uniq | awk '{print $2}' | paste -sd' ')
report "an install names its steps in order" "[ $code = 0 ] && [ '$steps' = 'backup restart check' ]" "exit $code, $steps"
rm -f /work/progress-bin/rsync $F/manifest $F/socket
`;

async function progress(): Promise<void> {
  await writeFile(
    join(fake, "images", STEPS.id),
    `${STEPS.labels}
`,
  );
  await writeFile(
    join(fake, "schemas", STEPS.id),
    `${STEPS.schema}
`,
  );
  await mkdir(join(work, "progress-bin"), { recursive: true });
  await writeFile(join(work, "progress-bin", "curl"), FAKE_PULL);
  await chmod(join(work, "progress-bin", "curl"), 0o755);
  await writeFile(join(work, "progress.sh"), PROGRESS);
  const result = shell("bash /work/progress.sh");
  const cases = result.stdout.split("\n").filter((line) => line.startsWith("CASE|"));
  for (const line of cases) {
    const [, name = "", ok, detail = ""] = line.split("|");
    check(name, ok === "1", detail);
  }
  check("all progress cases ran", cases.length === 5, `${cases.length} cases, ${result.stderr.slice(-800)}`);

  // The app side, on the files that the script wrote and on the ones that an older script writes.
  const state = join(work, "update/status/state");
  const estimate = join(work, "update/status/estimate");
  const paths = {
    requests: join(work, "update/requests"),
    state,
    stagedReady: join(work, "update/status/staged.ready"),
  };
  const adapter = new HostedUpdateAdapter({ currentVersion: "0.73.0", arch: "x64", paths: { ...paths, estimate } });
  const read = async (text: string) => {
    shell(`echo ${JSON.stringify(text)} >/work/update/status/state && chmod 0644 /work/update/status/state`);
    return JSON.stringify(await adapter.installProgress());
  };
  const readings = [await read("installing backup"), await read("downloading 37"), await read("preparing")];
  check(
    "the app reads the step, percent and time of the new script",
    readings.join() ===
      [
        '{"step":"backup","percent":null,"restartSeconds":62}',
        '{"step":"download","percent":37,"restartSeconds":62}',
        '{"step":"prepare","percent":null,"restartSeconds":62}',
      ].join(),
    readings.join(" "),
  );
  shell(`rm /work/update/status/estimate`);
  const older = [await read("installing"), await read("waiting")];
  shell(`rm /work/update/status/state`);
  check(
    "the app reads the states of an older script as no step and no time",
    older.every((value) => value === '{"step":null,"percent":null,"restartSeconds":null}'),
    older.join(" "),
  );
}

async function main(): Promise<void> {
  await rm(reportRoot, { recursive: true, force: true });
  for (const folder of [
    "fake/images",
    "fake/schemas",
    "fake/tags",
    "update/requests",
    "update/status",
    "update/host",
    "stack",
    "backups",
    "data",
  ])
    await mkdir(join(work, folder), { recursive: true });
  for (const image of [OLD, NEW, OLDER, BROKEN, NEXT, LATER, PREP, BROKEN_SAME, SAME, P1, P2, P3, P4, P5]) {
    await writeFile(join(fake, "images", image.id), `${image.labels}\n`);
    if ("schema" in image) await writeFile(join(fake, "schemas", image.id), `${image.schema}\n`);
  }
  await writeFile(join(fake, "container"), `${OLD.id}\n`);
  await writeFile(join(fake, "running"), "true\n");
  await writeFile(join(fake, "offline-images"), `${BROKEN.id}\n${BROKEN_SAME.id}\n`);
  await writeFile(join(fake, "tags", "openbot-vps_current"), `${OLD.id}\n`);
  await mkdir(join(work, "bin"), { recursive: true });
  // The disk is full while /work/no-space exists, and looking at it takes 4 s while /work/slow-disk
  // exists, so that the test can look at the server during a prepare. Only the path unit loop has this
  // folder in its PATH.
  await writeFile(
    join(work, "bin", "df"),
    '#!/bin/bash\nif [ -e /work/slow-disk ]; then sleep 4; fi\nif [ -e /work/no-space ]; then printf "Avail\\n1\\n"; exit; fi\nexec /usr/bin/df "$@"\n',
  );
  await chmod(join(work, "bin", "df"), 0o755);
  await writeFile(join(fake, "docker"), FAKE_DOCKER);
  await chmod(join(fake, "docker"), 0o755);
  for (const path of [...STATE_FILES, ...OTHER_FILES, DATABASE, ".config/OpenBot/shutdown.log"]) {
    await mkdir(join(work, "data", path, ".."), { recursive: true });
    await writeFile(join(work, "data", path), path === DATABASE ? "database\n" : `${path}\n`);
  }
  await writeFile(
    join(work, "env"),
    [
      "DOCKER=/work/fake/docker",
      "STACK_DIR=/work/stack",
      "UPDATE_DIR=/work/update",
      "BACKUP_DIR=/work/backups",
      "BACKUP_NAME=e2e",
      "BACKUP_KEEP=3",
      "VOLUME_DIR=/work/data",
      "LOCK_FILE=/work/lock",
      "PRUNE_LOCK_FILE=/work/prune-lock",
      "HEALTH_TIMEOUT_SECONDS=4",
      "POLL_SECONDS=0.2",
      // The container has no curl, so the account service probe fails. Without this, a build that
      // does not come back waits 30 minutes for the account service before the rollback.
      "ACCOUNT_OUTAGE_TIMEOUT_SECONDS=4",
      "PULL_SPACE_DIR=/work",
      "PULL_MIN_FREE_BYTES=1",
      "",
    ].join("\n"),
  );
  // An agent can make links in the volume. A copy keeps them as links, and never follows them.
  await mkdir(join(work, "outside"), { recursive: true });
  await writeFile(join(work, "outside", "secret"), "root only\n");
  await symlink("/work/outside", join(work, "data/OpenBot/Shared/Data/link"));

  const started = run("docker", [
    "run",
    "--detach",
    "--name",
    container,
    "--volume",
    `${work}:/work`,
    "--volume",
    `${join(root, "docker", "vps-update")}:/opt/vps-update:ro`,
    "ubuntu:24.04",
    "sleep",
    "infinity",
  ]);
  if (started.status !== 0) throw new Error(`docker run failed: ${started.stderr}`);
  try {
    const rsync = shell(
      "apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends rsync >/dev/null",
    );
    if (rsync.status !== 0) throw new Error(`rsync did not install: ${rsync.stderr}`);
    // A whole second plus 0.1 s, so that the change at the pause is in the same second.
    shell(`touch -d @1764000000.100000000 /work/data/${DATABASE}`);
    await ruleParity();

    // `stage` downloads nothing when the disk is nearly full.
    await setRegistry(NEW);
    const pullsBefore = (await fakeLog()).filter((line) => line.startsWith("pull")).length;
    const full = shell(
      "PULL_MIN_FREE_BYTES=999999999999999 OPENBOT_VPS_UPDATE_CONFIG=/dev/null DOCKER=/work/fake/docker STACK_DIR=/work/stack UPDATE_DIR=/work/update LOCK_FILE=/work/lock PRUNE_LOCK_FILE=/work/prune-lock PULL_SPACE_DIR=/work /opt/vps-update/openbot-vps-update stage",
    );
    check(
      "stage skips the download on a nearly full disk",
      full.status !== 0 &&
        full.stderr.includes("Not downloading") &&
        (await fakeLog()).filter((line) => line.startsWith("pull")).length === pullsBefore,
      `exit ${full.status}: ${full.stderr.trim().split("\n").at(-1)}`,
    );

    // `stage` with a newer build of the same version. There is no copy yet, so it makes one.
    await writeFile(join(fake, "write-at-pause"), "");
    const logAtDaily = (await fakeLog()).length;
    let result = script("stage");
    check(
      "stage writes a newer build",
      (await read(join(work, "update/status/staged.ready"))) === "0.73.0 9c41d2e07 2026-11-26T19:04:00Z",
      `exit ${result.status}: ${await read(join(work, "update/status/staged.ready"))}`,
    );
    check(
      "stage deletes the untagged images",
      (await fakeLog()).includes("image prune --force --filter label=org.opencontainers.image.title=OpenBot"),
      "no image prune in the docker log",
    );
    check(
      "stage never replaces the container",
      (await read(join(fake, "container"))) === OLD.id &&
        !(await fakeLog()).some((line) => line.startsWith("compose up")),
      "the container still runs the old image",
    );

    await rm(join(fake, "write-at-pause"));
    const daily = copies();
    const pauseLog = (await fakeLog()).slice(logAtDaily).filter((line) => /^(pause|unpause|stop)/u.test(line));
    check(
      "stage makes the daily copy while the server runs, with one short pause",
      daily.length === 1 &&
        pauseLog.join() === "pause openbot-openbot-1,unpause openbot-openbot-1" &&
        (await read(join(fake, "running"))) === "true",
      `copies ${daily.join()}, ${pauseLog.join()}, ${result.stderr.split("\n").find((line) => line.includes("Paused")) ?? "no pause line"}`,
    );
    const first = `${COPIES}/${daily[0]}`;
    check(
      "the copy has the change from just before the pause",
      readIn(`${first}/${DATABASE}`) === "DATABASE",
      `${DATABASE}: "${readIn(`${first}/${DATABASE}`)}"`,
    );
    const copiedState = present(first, STATE_FILES);
    const copiedOther = present(first, OTHER_FILES);
    check(
      "the copy has the app state and nothing else",
      copiedState.length === STATE_FILES.length && copiedOther.length === 0,
      `${copiedState.length} of ${STATE_FILES.length} state files, others: ${copiedOther.join() || "none"}`,
    );
    const link = shell(
      `cd ${first}/OpenBot/Shared/Data && readlink link; find ${first} -name secret | wc -l; stat -c %a ${COPIES}`,
    );
    check(
      "the copy does not follow a link that an agent made, and only root can read it",
      link.stdout.trim() === "/work/outside\n0\n700",
      link.stdout.trim().replaceAll("\n", ","),
    );

    // The next tick finds a young copy. An old one makes it copy again.
    script("stage");
    const young = copies().length;
    result = shell(
      "sleep 1; BACKUP_MAX_AGE_SECONDS=1 OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update stage",
    );
    check(
      "a later stage copies again only when the newest copy is old",
      young === 1 && copies().length === 2,
      `${young} with a young copy, ${copies().length} with an old one`,
    );

    // A copy that is killed in its pause: the unit runs `resume` after it.
    shell("touch /work/fake/paused /work/update/host/paused");
    const heldLock = shell(
      `flock /work/lock sleep 2 & sleep 0.3; OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update resume; if [ -e /work/fake/paused ]; then echo paused; fi; wait`,
    );
    result = script("resume");
    const fakeFiles = await readdir(fake);
    check(
      "resume unpauses the container of a killed copy, and leaves the pause of a running one",
      heldLock.stdout.trim() === "paused" && result.status === 0 && !fakeFiles.includes("paused"),
      `with the lock held "${heldLock.stdout.trim()}", then ${fakeFiles.includes("paused") ? "paused" : "running"}`,
    );
    // A pause that takes too long ends without a copy, and the server runs again.
    result = shell(
      `printf '#!/bin/bash\nif [ -e /work/fake/paused ]; then sleep 20; fi\nexec /usr/bin/rsync "$@"\n' >/usr/local/bin/rsync && chmod 0755 /usr/local/bin/rsync; PAUSE_LIMIT_SECONDS=1 OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update backup; code=$?; exit $code`,
    );
    shell("rm /usr/local/bin/rsync");
    check(
      "a pause that takes too long ends, without a copy",
      result.status !== 0 &&
        copies().length === 2 &&
        !(await readdir(fake)).includes("paused") &&
        shell(`ls ${COPIES}`).stdout.split("\n").filter(Boolean).length === 2,
      `exit ${result.status}, ${result.stderr.trim().split("\n").at(-1)}`,
    );

    // `stage` with an older build removes the offer.
    await setRegistry(OLDER);
    result = script("stage");
    const olderStaged = await read(join(work, "update/status/staged.ready"));
    check(
      "stage offers no older build",
      result.status === 0 && olderStaged === "",
      `exit ${result.status}, staged "${olderStaged}", ${result.stderr.trim().split("\n").at(-1)}`,
    );

    // The app side: the real adapter, through the folders only. A loop acts as the path unit.
    shell(
      "nohup bash -c 'while [ ! -e /work/stop-watcher ] && sleep 0.2; do if [ -e /work/update/requests/update-stage ] || [ -e /work/update/requests/update-prepare ] || [ -e /work/update/requests/update-install ]; then PATH=/work/bin:$PATH OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update request >>/work/path-unit.log 2>&1 || true; fi; done; touch /work/watcher-stopped' >/dev/null 2>&1 &",
    );
    const running: ServerImageBuild | null = serverImageBuild("0.73.0", "5dfb288b7", "2026-11-26T02:29:12Z");
    if (!running) throw new Error("The running build is not valid.");
    const adapter = new HostedUpdateAdapter({
      currentVersion: "0.73.0",
      arch: "x64",
      paths: {
        requests: join(work, "update/requests"),
        state: join(work, "update/status/state"),
        stagedReady: join(work, "update/status/staged.ready"),
      },
      imageBuild: running,
      pollIntervalMs: 200,
      checkWaitMs: 20_000,
    });
    const oldHost = await adapter.prepareInstall();
    check(
      "an app with a host that has no capability does not ask for a prepare",
      oldHost === "unsupported" && !(await readdir(join(work, "update/requests"))).includes("update-prepare"),
      `prepareInstall ${oldHost}, requests ${(await readdir(join(work, "update/requests"))).join(",") || "none"}`,
    );
    const older = await adapter.checkForUpdates();
    check(
      "app offers no older build",
      older.isUpdateAvailable === false,
      `available ${older.isUpdateAvailable}, version ${older.updateInfo.version}`,
    );

    await setRegistry(NEW);
    const offer = await adapter.checkForUpdates();
    check(
      "app check stages and offers the build",
      offer.isUpdateAvailable && offer.updateInfo.version === "0.73.0+9c41d2e07",
      `available ${offer.isUpdateAvailable}, version ${offer.updateInfo.version}`,
    );
    let downloaded = "";
    adapter.on("update-downloaded", (info) => {
      downloaded = info.version;
    });
    await adapter.downloadUpdate();
    check("app download ends with the build", downloaded === "0.73.0+9c41d2e07", `update-downloaded ${downloaded}`);

    // The update service of the app, as the server runs it, downloads NEW. Then the timer stages
    // LATER, as on the Personal VPS on 2026-11-27: the window named NEW, and the host installed LATER.
    const service = new UpdateService(adapter, {
      currentVersion: "0.73.0",
      enabled: true,
      autoDownload: false,
      beforeInstall: async () => undefined,
      platform: "linux",
      initialCheckDelayMs: 3_600_000,
      checkIntervalMs: 3_600_000,
    });
    service.start(false);
    await Effect.runPromise(service.checkForUpdates());
    await Effect.runPromise(service.downloadUpdate());
    const ready = await waitFor("the download of the service", async () => service.getStatus().phase === "ready");
    check(
      "the service has the download ready",
      ready && service.getStatus().availableVersion === "0.73.0+9c41d2e07",
      `${service.getStatus().phase} ${service.getStatus().availableVersion}`,
    );
    await setRegistry(LATER);
    result = script("stage");
    const readyVersion = await adapter.readyVersion();
    check(
      "the adapter names the build that the host staged last",
      readyVersion === "0.73.0+a1b2c3d4e",
      `exit ${result.status}, readyVersion ${readyVersion}`,
    );

    // The state changed after the daily copy.
    await writeFile(join(work, "data", DATABASE), "newest\n");

    // Install, as the app does after its shutdown. The registry has a newer image now, which the
    // install must not download: it installs the image that the app named.
    await setRegistry(NEXT);
    await writeFile(join(fake, "boot-marks"), "fresh\n");
    const logBefore = (await fakeLog()).length;
    await Effect.runPromise(service.installUpdate());
    check(
      "the service names the staged build when it installs",
      service.getStatus().phase === "installing" && service.getStatus().availableVersion === "0.73.0+a1b2c3d4e",
      `${service.getStatus().phase} ${service.getStatus().availableVersion}`,
    );
    const installed = await waitFor(
      "the install",
      async () =>
        (await read(join(fake, "container"))) === LATER.id &&
        (await read(join(work, "update/host/installs.log"))).includes('"installed"'),
    );
    const installLog = (await fakeLog()).slice(logBefore);
    const stopAt = installLog.findIndex((line) => line.startsWith("stop"));
    const tagAt = installLog.indexOf(`tag ${LATER.id} openbot-vps:current`);
    const upAt = installLog.findIndex((line) => line.startsWith("compose up -d --pull never openbot"));
    check(
      "install request swaps the container to the staged image",
      installed && stopAt >= 0 && stopAt < tagAt && tagAt < upAt,
      `container ${await read(join(fake, "container"))}, steps ${JSON.stringify(installLog.filter((line) => /^(stop|tag|compose up)/u.test(line)))}`,
    );
    check(
      "the install does not download again",
      !installLog.some((line) => line.startsWith("pull")),
      JSON.stringify(installLog.filter((line) => line.startsWith("pull"))),
    );
    const beforeStart = (await read(join(fake, "copies-at-start"))).split("\n").filter((name) => COPY.test(name));
    const installCopy = `${COPIES}/${beforeStart.at(-1)}`;
    check(
      "the copy runs after the stop and before the new container",
      beforeStart.length === 3 &&
        readIn(`${installCopy}/${DATABASE}`) === "newest" &&
        readIn(`${installCopy}/.config/OpenBot/shutdown.log`).endsWith(`stopped ${OLD.id}`),
      `${beforeStart.length} copies at the start, database "${readIn(`${installCopy}/${DATABASE}`)}", shutdown.log "${readIn(`${installCopy}/.config/OpenBot/shutdown.log`).split("\n").at(-1)}"`,
    );
    const installRecord = JSON.parse((await read(join(work, "update/host/installs.log"))).split("\n").at(-1) ?? "{}");
    check(
      "install records the downtime and its phases",
      typeof installRecord.downtimeSeconds === "number" &&
        installRecord.to === "0.73.0 a1b2c3d4e" &&
        ["stop", "copy", "start", "online"].every((phase) => typeof installRecord.phases?.[phase] === "number") &&
        installRecord.backup === beforeStart.at(-1),
      JSON.stringify(installRecord),
    );
    check(
      "the install record has the boot marks of the new and the earlier start",
      installRecord.boot?.online === 5000 && installRecord.previousBoot?.processStartedAt === 1,
      JSON.stringify({ boot: installRecord.boot, previousBoot: installRecord.previousBoot }),
    );
    await rm(join(fake, "boot-marks"));

    check(
      "install clears the offer",
      (await read(join(work, "update/status/staged.ready"))) === "",
      "staged.ready is gone",
    );

    // The new app runs NEW now. The old image is not offered again.
    const nowRunning = serverImageBuild("0.73.0", "a1b2c3d4e", "2026-11-26T20:00:00Z");
    if (!nowRunning) throw new Error("The new build is not valid.");
    const afterInstall = new HostedUpdateAdapter({
      currentVersion: "0.73.0",
      arch: "x64",
      paths: {
        requests: join(work, "update/requests"),
        state: join(work, "update/status/state"),
        stagedReady: join(work, "update/status/staged.ready"),
      },
      imageBuild: nowRunning,
      pollIntervalMs: 200,
    });
    await setRegistry(OLD);
    const downgrade = await afterInstall.checkForUpdates();
    check(
      "no downgrade after the install",
      downgrade.isUpdateAvailable === false,
      `available ${downgrade.isUpdateAvailable}`,
    );

    // A newer version is offered as a plain version.
    await setRegistry(NEXT);
    const next = await afterInstall.checkForUpdates();
    check(
      "a newer version is offered",
      next.isUpdateAvailable && next.updateInfo.version === "0.74.0+f1f1f1f1f",
      `version ${next.updateInfo.version}`,
    );
    const staged = parseStagedBuild(await read(join(work, "update/status/staged.ready")));
    check(
      "staged text reads back",
      staged !== null && serverBuildVersion(staged) === "0.74.0+f1f1f1f1f",
      JSON.stringify(staged),
    );

    // The prepare step. A new host says so in status/capabilities, after its path unit watches
    // `update-prepare`. The app asks first and installs after, so the server serves during the check.
    await setRegistry(PREP);
    result = script("stage");
    await writeFile(join(work, "update/status/capabilities"), `${PREPARE_CAPABILITY}\n`);
    const prepareStatePaths = {
      requests: join(work, "update/requests"),
      state: join(work, "update/status/state"),
      stagedReady: join(work, "update/status/staged.ready"),
      capabilities: join(work, "update/status/capabilities"),
      prepareResult: join(work, "update/status/prepare"),
    };
    const prepAdapter = new HostedUpdateAdapter({
      currentVersion: "0.73.0",
      arch: "x64",
      paths: prepareStatePaths,
      imageBuild: nowRunning,
      pollIntervalMs: 200,
      checkWaitMs: 20_000,
    });
    const logAtPrepare = (await fakeLog()).length;
    const shutdowns: Array<{ stops: number; running: string; prepared: string; prepares: number }> = [];
    const announced: string[] = [];
    let busy = false;
    const prepService = new UpdateService(prepAdapter, {
      currentVersion: "0.73.0",
      enabled: true,
      autoDownload: false,
      // What the app has done when it shuts down: the host must not have stopped the container, and
      // the prepare must be over.
      beforeInstall: async () => {
        shutdowns.push({
          stops: (await fakeLog()).slice(logAtPrepare).filter((line) => line.startsWith("stop")).length,
          running: await read(join(fake, "running")),
          prepared: await read(join(work, "update/status/prepare")),
          prepares: (await read(join(work, "update/host/prepares.log"))).split("\n").filter(Boolean).length,
        });
      },
      platform: "linux",
      initialCheckDelayMs: 3_600_000,
      checkIntervalMs: 3_600_000,
    });
    prepService.start(false);
    await Effect.runPromise(prepService.checkForUpdates());
    await Effect.runPromise(prepService.downloadUpdate());
    const prepReady = await waitFor(
      "the download of the prepare service",
      async () => prepService.getStatus().phase === "ready",
    );
    const requested = new RequestedUpdate({
      updater: prepService,
      describeReadiness: () => ({ safeToRestart: !busy, reasons: busy ? ["agent-turn"] : [] }),
      preference: {
        autoDownload: false,
        allowRemoteUpdates: true,
        autoInstall: false,
        autoUpdateProviders: false,
        keepAgentsRunning: false,
      },
      savePreference: (change) =>
        Effect.succeed({
          autoDownload: false,
          allowRemoteUpdates: true,
          autoInstall: false,
          autoUpdateProviders: false,
          keepAgentsRunning: false,
          ...change,
        }),
      log: () => undefined,
      announce: (state) => announced.push(state),
      pollMs: 200,
      graceMs: 50,
    });
    // A full disk must end the request before shutdown, even for an immediate install.
    await writeFile(join(work, "no-space"), "");
    await Effect.runPromise(requested.start({ id: "member-1", name: "Renzo" }, "now"));
    const failed = await waitFor("the failed prepare", async () => requested.snapshot().errorCode === "install_failed");
    const failedStatus = requested.snapshot();
    check(
      "a disk without room for the copy cancels the restart and leaves the server online for another request",
      failed &&
        failedStatus.restart === null &&
        failedStatus.phase === "ready" &&
        shutdowns.length === 0 &&
        !announced.includes("restarting") &&
        (await read(join(fake, "running"))) === "true" &&
        (await read(join(work, "update/status/prepare"))).startsWith("failed "),
      `shutdowns ${shutdowns.length}, error ${failedStatus.errorCode}, announced ${announced.join(",")}`,
    );
    await rm(join(work, "no-space"));
    await writeFile(join(work, "slow-disk"), "");
    await Effect.runPromise(requested.start({ id: "member-1", name: "Renzo" }, "when-idle"));
    const preparing = await waitFor(
      "the prepare to start",
      async () => (await read(join(work, "update/status/state"))) === "preparing",
    );
    busy = true;
    const whilePreparing = {
      running: await read(join(fake, "running")),
      stops: (await fakeLog()).slice(logAtPrepare).filter((line) => line.startsWith("stop")).length,
      shutdowns: shutdowns.length,
      announced: [...announced],
      message: prepService.getStatus().message,
      phase: prepService.getStatus().phase,
      waitingFor: requested.snapshot().restart?.waitingFor.join() ?? null,
    };
    check(
      "while the host prepares, the server serves and the app has not shut down",
      prepReady &&
        preparing &&
        whilePreparing.running === "true" &&
        whilePreparing.stops === 0 &&
        whilePreparing.shutdowns === 0 &&
        !whilePreparing.announced.includes("restarting") &&
        whilePreparing.phase === "ready" &&
        whilePreparing.message === "Preparing a backup copy for the update. The server keeps working." &&
        // Clients show the backup as what the restart waits for.
        whilePreparing.waitingFor === "backup",
      JSON.stringify(whilePreparing),
    );
    const prepared = await waitFor(
      "the prepare to end",
      async () => (await read(join(work, "update/status/prepare"))).startsWith("ready "),
      40_000,
    );
    await rm(join(work, "slow-disk"));
    // The host writes the record just after the result that the app reads.
    await waitFor("the prepare record", async () =>
      (await read(join(work, "update/host/prepares.log"))).includes('"ready"'),
    );
    const prepareRecord = JSON.parse((await read(join(work, "update/host/prepares.log"))).split("\n").at(-1) ?? "{}");
    check(
      "the prepare reports ready without a stop, a pause or a copy",
      prepared &&
        prepareRecord.result === "ready" &&
        prepareRecord.seconds >= 3 &&
        copies().join() === beforeStart.join() &&
        !(await fakeLog()).slice(logAtPrepare).some((line) => /^(pause|stop)/u.test(line)),
      `${JSON.stringify(prepareRecord)}, copies ${copies().length}`,
    );
    // Work started during the prepare. The restart waits for idle again, and shuts nothing down.
    await waitFor(
      "the idle recheck",
      async () => requested.snapshot().restart?.waitingFor.includes("agent-turn") === true,
    );
    const held = requested.snapshot();
    check(
      "work that starts during the prepare makes the restart wait for idle again",
      shutdowns.length === 0 &&
        held.phase === "ready" &&
        held.restart?.waitingFor.join() === "agent-turn" &&
        (await read(join(fake, "running"))) === "true" &&
        (await read(join(fake, "container"))) === LATER.id,
      `shutdowns ${shutdowns.length}, phase ${held.phase}, waiting for ${held.restart?.waitingFor.join()}`,
    );
    busy = false;
    const prepInstalled = await waitFor(
      "the install after the prepare",
      async () =>
        (await read(join(fake, "container"))) === PREP.id &&
        (await read(join(work, "update/host/installs.log"))).includes('"to":"0.73.0 7a7a7a7a7","result":"installed"'),
      60_000,
    );
    const afterLog = (await fakeLog()).slice(logAtPrepare);
    const prepInstall = JSON.parse((await read(join(work, "update/host/installs.log"))).split("\n").at(-1) ?? "{}");
    check(
      "the app shuts down only after the prepare, and the host stops the container once",
      prepInstalled &&
        shutdowns.length === 1 &&
        shutdowns[0]?.stops === 0 &&
        shutdowns[0]?.running === "true" &&
        shutdowns[0]?.prepared.startsWith("ready ") &&
        afterLog.filter((line) => line.startsWith("stop")).length === 1 &&
        announced.at(-1) === "restarting",
      `shutdowns ${JSON.stringify(shutdowns)}, stops ${afterLog.filter((line) => line.startsWith("stop")).length}, announced ${announced.join(",")}`,
    );
    check(
      "an older image without boot marks still gets an install record",
      prepInstall.result === "installed" && prepInstall.boot === null && prepInstall.previousBoot === null,
      JSON.stringify(prepInstall),
    );
    await waitFor("the old copy to go", async () => copies().length === 3);
    check(
      "only the newest 3 copies stay",
      copies().length === 3 && !copies().includes(beforeStart[0] ?? "") && copies().at(-1) === prepInstall.backup,
      copies().join(", "),
    );
    unavailableSeconds = prepInstall.unavailableSeconds;
    check(
      "the install after a prepare records the time that the app was unavailable",
      prepInstall.to === "0.73.0 7a7a7a7a7" &&
        typeof prepInstall.unavailableSeconds === "number" &&
        prepInstall.unavailableSeconds >= prepInstall.downtimeSeconds &&
        prepInstall.unavailableSeconds < 3,
      JSON.stringify(prepInstall),
    );
    check(
      "a container server does not exit before its host stops it",
      CONTAINER_INSTALL_TIMEOUT_MS > 300_000 &&
        /installTimeoutMs: CONTAINER_INSTALL_TIMEOUT_MS/u.test(
          await readFile(join(root, "src/main/application-services.ts"), "utf8"),
        ),
      `${CONTAINER_INSTALL_TIMEOUT_MS} ms in application-services.ts`,
    );
    const wrongImage = shell(
      [
        "export OPENBOT_VPS_UPDATE_CONFIG=/work/env HEALTH_TIMEOUT_SECONDS=2",
        "source <(sed '/^main \"\\$@\"$/d' /opt/vps-update/openbot-vps-update)",
        "if wait_healthy sha256:zzzz 0 2>/dev/null; then echo healthy; else echo refused; fi",
        'if wait_healthy "$(cat /work/fake/container)" 1 2>/dev/null; then echo healthy; else echo refused; fi',
      ].join("\n"),
    );
    check(
      "the wait for the new build checks the image, not only that the server is online",
      wrongImage.stdout.trim() === "refused\nhealthy",
      wrongImage.stdout.trim().replaceAll("\n", ","),
    );

    // The script runs directly from here on, so the path unit stops.
    await writeFile(join(work, "stop-watcher"), "");
    await waitFor(
      "the path unit loop to stop",
      async () =>
        (await read(join(work, "watcher-stopped"))) !== "" || (await readdir(work)).includes("watcher-stopped"),
    );

    // A host that does not take the prepare request (its path unit is off): the app gives up and
    // removes the request, so it cannot run after the install request.
    const silentHost = new HostedUpdateAdapter({
      currentVersion: "0.73.0",
      arch: "x64",
      paths: prepareStatePaths,
      imageBuild: nowRunning,
      pollIntervalMs: 100,
      prepareWaitMs: 800,
    });
    const silent = await silentHost.prepareInstall();
    check(
      "a prepare that the host never takes fails and removes its request",
      silent === "failed" && !(await readdir(join(work, "update/requests"))).includes("update-prepare"),
      `prepareInstall ${silent}, requests ${(await readdir(join(work, "update/requests"))).join(",") || "none"}`,
    );

    // An image that does not come back online is rolled back with the app state from before.
    await setRegistry(BROKEN);
    shell("echo online >/work/update/host/server-state");
    result = script("stage");
    const offered = await read(join(work, "update/status/staged.ready"));
    for (const readiness of ["busy", "missing", "unavailable", "race"]) {
      await writeFile(join(fake, "readiness"), readiness);
      const before = (await fakeLog()).length;
      result = script("install");
      const calls = (await fakeLog()).slice(before);
      check(
        `shell install defers when readiness is ${readiness}`,
        result.status === 75 &&
          offered !== "" &&
          (await read(join(work, "update/status/staged.ready"))) === offered &&
          !(await read(join(work, "update/status/state"))) &&
          !calls.some((line) => /^(stop|restart|tag|compose up)/u.test(line)),
        `exit ${result.status}, probes ${calls.filter((line) => line.startsWith("exec ")).length}`,
      );
    }
    await writeFile(join(fake, "readiness"), "idle");
    // Without the database there is nothing to go back to, so nothing changes.
    const copiesBefore = copies().join();
    shell(`mv /work/data/${DATABASE} /work/database`);
    result = script("install");
    shell(`mv /work/database /work/data/${DATABASE}`);
    check(
      "an install that cannot copy the database changes nothing and starts the server again",
      result.status !== 0 &&
        (await read(join(fake, "container"))) === PREP.id &&
        (await read(join(fake, "running"))) === "true" &&
        copies().join() === copiesBefore &&
        (await read(join(work, "update/status/staged.ready"))) === offered,
      `exit ${result.status}, ${result.stderr.trim().split("\n").at(-1)}`,
    );

    const stateBefore = shell(
      `cd /work/data && sha256sum ${[DATABASE, ...STATE_FILES].map((path) => JSON.stringify(path)).join(" ")}`,
    ).stdout;
    result = script("install");
    const stateAfter = shell(
      `cd /work/data && sha256sum ${[DATABASE, ...STATE_FILES].map((path) => JSON.stringify(path)).join(" ")}`,
    ).stdout;
    check(
      "a failed install rolls back the image and the app state",
      result.status !== 0 &&
        (await read(join(fake, "container"))) === PREP.id &&
        stateBefore !== "" &&
        stateAfter === stateBefore &&
        present("/work/data", [".config/OpenBot/made-by-new-version"]).length === 0 &&
        result.stderr.includes("Restored the app state of") &&
        (await read(join(work, "update/host/failed-image"))) === BROKEN.id &&
        (await read(join(work, "update/host/installs.log"))).split("\n").at(-1)?.includes('"rolled-back"') === true,
      `exit ${result.status}, container ${await read(join(fake, "container"))}, state ${stateAfter === stateBefore ? "same" : "changed"}, ${result.stderr.split("\n").find((line) => line.includes("Restored")) ?? "no restore line"}`,
    );
    const others = present("/work/data", OTHER_FILES);
    check(
      "the rollback leaves everything else on the volume",
      others.length === OTHER_FILES.length &&
        present("/work/data", ["OpenBot/Agents/alpha/made-by-new-version/file"]).length === 1 &&
        (await read(join(work, "data/.config/OpenBot/provider-state/claude.json"))) === "changed" &&
        copies().length === 3,
      `${others.length} of ${OTHER_FILES.length} files, copies ${copies().length}`,
    );
    result = script("stage");
    check(
      "the failed image is not offered again",
      (await read(join(work, "update/status/staged.ready"))) === "",
      `staged "${await read(join(work, "update/status/staged.ready"))}"`,
    );

    // A build with the same database format: the old image opens the data as it is, so no copy is made,
    // also when the build fails or the disk has no room for a copy.
    const sameFormat = async (image: { id: string }, name: string) => {
      await setRegistry(image);
      script("stage");
      const copiesBefore = copies().join();
      const start = (await fakeLog()).length;
      const installed = shell(
        "BACKUP_MIN_FREE_BYTES=999999999999999 OPENBOT_VPS_UPDATE_CONFIG=/work/env /opt/vps-update/openbot-vps-update install",
      );
      const record = JSON.parse((await read(join(work, "update/host/installs.log"))).split("\n").at(-1) ?? "{}");
      return { installed, record, name, copied: copies().join() !== copiesBefore, log: (await fakeLog()).slice(start) };
    };
    await writeFile(join(work, "data", DATABASE), "written after the last copy\n");
    await writeFile(join(fake, "boot-marks"), "stale\n");
    const failedSame = await sameFormat(BROKEN_SAME, "failed");
    await rm(join(fake, "boot-marks"));
    check(
      "boot marks of a start before this install are not recorded",
      failedSame.record.boot === null && failedSame.record.previousBoot === null,
      JSON.stringify(failedSame.record),
    );
    check(
      "a failed install with the same database format starts the old image on the same data, without a copy",
      failedSame.installed.status !== 0 &&
        !failedSame.copied &&
        failedSame.record.result === "rolled-back" &&
        failedSame.record.backup === "" &&
        failedSame.log.includes(`tag ${BROKEN_SAME.id} openbot-vps:current`) &&
        (await read(join(fake, "container"))) === PREP.id &&
        (await read(join(fake, "running"))) === "true" &&
        (await read(join(work, "data", DATABASE))) === "written after the last copy" &&
        (await read(join(work, "update/host/failed-image"))) === BROKEN_SAME.id,
      `container ${await read(join(fake, "container"))}, database "${await read(join(work, "data", DATABASE))}", ${JSON.stringify(failedSame.record)}`,
    );
    const updatedSame = await sameFormat(SAME, "installed");
    check(
      "an install with the same database format makes no copy, also on a nearly full disk",
      updatedSame.installed.status === 0 &&
        !updatedSame.copied &&
        updatedSame.record.result === "installed" &&
        updatedSame.record.phases.copy === 0 &&
        (await read(join(fake, "container"))) === SAME.id &&
        (await read(join(work, "data", DATABASE))) === "written after the last copy",
      JSON.stringify(updatedSame.record),
    );

    const beforeShell = (await fakeLog()).length;
    result = script("install");
    check(
      "a shell install with nothing staged leaves the container alone",
      result.status === 0 &&
        !(await fakeLog()).slice(beforeShell).some((line) => /^(restart|stop|compose up)/u.test(line)),
      `exit ${result.status}`,
    );
    // The app already shut down and cannot answer a probe. Its handoff still needs a restart.
    await writeFile(join(fake, "readiness"), "missing");
    await writeFile(join(work, "update/requests/update-install"), "");
    const beforeRestart = (await fakeLog()).length;
    result = script("request");
    const restartLog = (await fakeLog()).slice(beforeRestart);
    check(
      "an app handoff with nothing staged restarts only",
      result.status === 0 &&
        restartLog.some((line) => line.startsWith("restart")) &&
        !restartLog.some((line) => line.startsWith("compose up")),
      JSON.stringify(restartLog.filter((line) => /^(restart|compose)/u.test(line))),
    );
    await overlaps();
    await progress();
  } finally {
    for (const log of ["path-unit.log"])
      await writeFile(join(reportRoot, log.split("/").at(-1) ?? log), await read(join(work, log)));
    // Root made files in the work folder, which the next run of this user must delete.
    shell(`chown -R ${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0} /work`);
    run("docker", ["rm", "--force", container]);
  }
}

let failure: unknown = null;
try {
  await main();
} catch (error) {
  failure = error;
  check("run", false, error instanceof Error ? error.message : String(error));
}
const passed = results.every((result) => result.ok);
await mkdir(reportRoot, { recursive: true });
await writeFile(
  join(reportRoot, "report.json"),
  `${JSON.stringify({ passed, checkedAt: new Date().toISOString(), unavailableSeconds, results }, null, 2)}\n`,
);
process.stdout.write(`${passed ? "PASS" : "FAIL"} ${join(reportRoot, "report.json")}\n`);
if (failure || !passed) process.exit(1);
