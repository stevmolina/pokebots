// Checks how often `openbot-instance auto-update` updates an instance (docs/docker.md#automatic-updates-pokebots).
// It runs the real script in a Debian container. The clock, the container and the images are stand-ins,
// because the check is of the schedule: `scripts/instance-backup-e2e.ts` checks the backup and the restore.
// The clock goes through 48 hours in steps of 30 minutes, and each step has a new image.
//
//   bun scripts/instance-auto-update-e2e.ts
//
// It needs Docker, also a remote one through DOCKER_HOST. Writes .openbot-build/instance-auto-update-e2e/report.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const OUT = resolve(import.meta.dirname, "../.openbot-build/instance-auto-update-e2e");
const script = readFileSync(resolve(import.meta.dirname, "../docker/instances/openbot-instance")).toString("base64");

/** One line for each scenario: its name, the updates of the first and second day, and the hours of the updates. */
const harness = `
set -euo pipefail
mkdir -p /t/instances /t/data/main
echo ${script} | base64 -d >/t/instances/openbot-instance
cd /t
source /t/instances/openbot-instance
set +e
DATA=/t/data
LOCKS=/t
# 14:13 UTC, so the night window of 04:00 is open from 14 to 15.5 hours after it.
START=1790000000
date() {
  if [ "$1" = +%s ]; then echo "$now"; else command date "$@"; fi
}
docker() {
  case "$*" in
    *'{{.State.Running}}'*) echo true ;;
    # The boot marks. Without /t/marks, the image is an older one that writes none.
    *'head -c'*) [ -f /t/marks ] || return 1; printf '{"processStartedAt":%s,"online":5000}' "$(command date +%s%3N)" ;;
    *'{{.Created}}'*) command date -u -d "@$(</t/created)" +%Y-%m-%dT%H:%M:%S.123456789Z ;;
    *'image inspect'*) echo "image-$(( (now - START) / 1800 ))" ;;
    *'{{.Image}}'*) echo "$(</t/image)" ;;
  esac
}
compose() { [ "$2" != config ] || echo image:latest; }
release_version() { echo 0.73.0; }
instance_status() { echo server=online; if [ -f /t/busy ]; then echo restart_ready=false; else echo restart_ready=true; fi; }
run_step() { :; }
needs_copy() { return 1; }
wait_healthy() { :; }
# The timeout program would look for a docker program, not for the stand-in function.
timeout() { shift; "$@"; }
start() { echo "$now" >/t/created; docker image inspect >/t/image; echo $(( (now - START) / 3600 )) >>/t/updates; }
scenario() {
  local name=$1 setting=$2 busy_until=$3 person_at=\${4:-0} i
  printf 'OPENBOT_BACKUP_DIR=/t/backups\\n%s\\n' "$setting" >/t/instances/main.env
  echo "$START" >/t/created
  echo image-0 >/t/image
  : >/t/updates
  for i in $(seq 1 96); do
    now=$((START + i * 1800))
    rm -f /t/busy
    [ "$i" -ge "$busy_until" ] || touch /t/busy
    # A person installs in the day: the container is new, and it is not an automatic update.
    [ "$i" -ne "$person_at" ] || echo "$now" >/t/created
    (auto_update_one main) >>/t/log 2>&1
  done
  echo "$name|$(tr '\\n' ' ' </t/updates)"
}
HERE=/t/instances
scenario default "" 0
scenario every-image OPENBOT_AUTO_UPDATE_HOURS=0 0
scenario custom-hour OPENBOT_NIGHT_UPDATE_HOUR=7 0
scenario bad-hour OPENBOT_NIGHT_UPDATE_HOUR=25 0
scenario busy-to-the-end-of-the-window "" 31
scenario busy-through-the-night "" 40
scenario person-in-the-day "" 0 20
scenario person-in-the-window "" 28 28
scenario interval OPENBOT_AUTO_UPDATE_HOURS=20 0
scenario busy-until-30h OPENBOT_AUTO_UPDATE_HOURS=20 60
scenario bad-value OPENBOT_AUTO_UPDATE_HOURS=daily 0
scenario off OPENBOT_AUTO_UPDATE=off 0
echo "record-without-marks|$(tail -n 1 /t/data/main/installs.log)"
touch /t/marks
scenario with-marks OPENBOT_AUTO_UPDATE_HOURS=0 0 >/dev/null
echo "record-with-marks|$(tail -n 1 /t/data/main/installs.log)"
`;

const result = spawnSync("docker", ["run", "--rm", "--interactive", "debian:stable-slim", "bash", "-s"], {
  encoding: "utf8",
  input: harness,
});
if (result.error) throw result.error;
const lines = result.stdout
  .trim()
  .split("\n")
  .map((line) => line.split("|"));
const record = (name: string) => JSON.parse(lines.find(([first]) => first === name)?.[1] ?? "null");
const updates = Object.fromEntries(
  lines
    .filter(([name = ""]) => !name.startsWith("record-"))
    .map(([name = "", hours = ""]) => [name, hours.split(" ").filter(Boolean).map(Number)]),
);
mkdirSync(OUT, { recursive: true });
writeFileSync(
  resolve(OUT, "report.json"),
  `${JSON.stringify(
    {
      updateHours: updates,
      records: [record("record-without-marks"), record("record-with-marks")],
      stderr: result.stderr,
    },
    null,
    2,
  )}\n`,
);
process.stdout.write(`${JSON.stringify(updates)}\n${result.stderr}`);
assert.equal(result.status, 0, "The script must run.");
assert.deepEqual(updates.default, [14, 38], "By default, one update each night, with the images of the day.");
assert.deepEqual(updates["custom-hour"], [17, 41], "OPENBOT_NIGHT_UPDATE_HOUR moves the window.");
assert.deepEqual(updates["bad-hour"], [14, 38], "An hour that does not exist uses the default.");
assert.deepEqual(
  updates["busy-to-the-end-of-the-window"],
  [15, 38],
  "It waits in the window until the agents are idle.",
);
assert.deepEqual(updates["busy-through-the-night"], [38], "A server that is busy all night waits for the next night.");
assert.deepEqual(updates["person-in-the-day"], [14, 38], "An install by a person does not move the window.");
assert.deepEqual(updates["person-in-the-window"], [38], "After an install in the window, the next night is next.");
assert.deepEqual(updates.interval, [20, 40], "An administrator can keep an interval in hours.");
assert.equal(updates["every-image"]?.length, 96, "With 0, each new image is installed.");
assert.deepEqual(updates["busy-until-30h"], [30], "A due update waits until the agents are idle.");
assert.deepEqual(updates["bad-value"], [14, 38], "A value that is not a number uses the default.");
assert.deepEqual(updates.off, [], "OPENBOT_AUTO_UPDATE=off installs nothing.");
assert.equal(record("record-without-marks")?.result, "installed", "An install without boot marks is recorded.");
assert.equal(record("record-without-marks")?.boot, null, "An older image has no boot marks.");
assert.equal(record("record-with-marks")?.boot?.online, 5000, "The record has the boot marks of the new start.");
