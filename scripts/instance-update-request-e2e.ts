// Checks the updates that an instance asks for in the app (docs/docker.md#updates-from-the-app): an
// install never waits for a download, an install that fails or is killed leaves the container running,
// and two image prunes at once are no error. It runs the real `docker/instances/openbot-instance` as
// root in an Ubuntu container, with stand-ins for `docker` and `systemctl`.
// `scripts/instance-backup-e2e.ts` checks the same script against a real Docker daemon.
//
//   bun scripts/instance-update-request-e2e.ts
//
// It needs Docker and the image ubuntu:24.04. The report is
// `.openbot-build/instance-update-request-e2e/report.json`.
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, ".openbot-build/instance-update-request-e2e");

/** The stand-in for `docker`: images, tags and the container openbot-main, as files in /t/fake. */
const FAKE_DOCKER = String.raw`#!/bin/bash
F=/t/fake
echo "$*" >>$F/log
tagfile() { echo "$F/tags/$(printf '%s' "$1" | tr '/:' '__')"; }
resolve() {
  case $1 in sha256:*) [ -f $F/images/$1 ] && echo "$1"; return ;; openbot-main) cat $F/container; return ;; esac
  local t; t=$(tagfile "$1"); [ -f "$t" ] && cat "$t"
}
for last; do :; done
case $1 in
  info) echo "[name=seccomp]" ;;
  image)
    case $2 in
      inspect) resolve "$last" || exit 1 ;;
      rm) [ -f "$F/images/$3" ] || rm -f "$(tagfile "$3")" ;;
      prune)
        if ! mkdir $F/prune-running 2>/dev/null; then echo "a prune operation is already running" >&2; exit 1; fi
        rmdir $F/prune-running ;;
    esac ;;
  inspect)
    case $3 in
      *State.Running*) cat $F/running ;;
      *State.Paused*) echo false ;;
      *State.Pid*) exit 1 ;;
      *image.revision*) id=$(resolve "$4") || exit 1; cut -d'|' -f2,3 $F/images/$id ;;
      *image.version*) id=$(resolve "$4") || exit 1; cut -d'|' -f1 $F/images/$id ;;
      *Config.Env*) echo OPENBOT_IMAGE_REVISION=1111111 ;;
      *state-schema*) echo 70-1 ;;
      '{{.Created}}') echo 2026-01-01T00:00:00Z ;;
      *) cat $F/container ;;
    esac ;;
  exec) [ "$(cat $F/running)" = true ] && printf 'version=0.73.0\nserver=online\nrestart_ready=true\n' ;;
  tag) id=$(resolve "$2") || exit 1; echo "$id" >"$(tagfile "$3")" ;;
  stop) echo false >$F/running ;;
  start | restart) echo true >$F/running ;;
  compose)
    shift
    while [[ $1 == --* ]]; do shift 2; done
    ref=$(printenv OPENBOT_IMAGE || echo pokebots):$(printenv OPENBOT_TAG || echo latest)
    case $1 in
      config) echo "$ref" ;;
      pull)
        # The tag moves before the download ends here, the worst case for an install beside it.
        cp $F/registry "$(tagfile pokebots:latest)"
        if [ -e $F/slow-pull ]; then touch $F/pulling; sleep "$(cat $F/slow-pull)"; rm -f $F/pulling; fi ;;
      up)
        if [ -e $F/fail-up ]; then rm $F/fail-up; echo false >$F/running; exit 1; fi
        if [ -e $F/slow-up ]; then touch $F/upping; sleep "$(cat $F/slow-up)"; fi
        cat "$(tagfile "$ref")" >$F/container
        echo true >$F/running
        if [ -e $F/die-after-up ] && [ "$(cat $F/container)" = "$(cat $F/die-after-up)" ]; then
          echo false >$F/running; touch $F/died; sleep 30
        fi ;;
    esac ;;
esac
`;

const CASES = String.raw`
set -u
F=/t/fake
I=/t/instances/openbot-instance
D=/srv/openbot/main
ms() { date +%s%3N; }
report() { if eval "$2" >/dev/null; then ok=1; else ok=0; fi; printf 'CASE|%s|%s|%s\n' "$1" "$ok" "$3"; }
wait_for() { for _ in $(seq 200); do if eval "$1"; then return 0; fi; sleep 0.05; done; return 1; }
running() { cat $F/running; }
image() { cat $F/container; }
staged() { cat $D/update-status/staged.ready 2>/dev/null; }
request() { touch $D/update-requests/update-$1; $I update-request main >>/t/$1.log 2>&1; }
# Writes the install request as the app does and sets ELAPSED to the time until the condition holds.
install_until() {
  local start
  start=$(ms)
  touch $D/update-requests/update-install
  $I update-request main >/t/install.log 2>&1 &
  INSTALL=$!
  wait_for "$1"
  ELAPSED=$(($(ms) - start))
}
count() { grep -c "$1" $F/log; }

mkdir -p /t/fake/images /t/fake/tags /t/instances /t/bin /etc/systemd/system /srv/openbot/main/data /backups
cp /opt/instances/* /t/instances/
# The test has no log socket or firewall, so ready() passes.
sed -i 's|^\[ "\$[{]BASH_SOURCE\[0\]}" = "\$0" \] .. return 0$|ready() { :; }|' $I
cp /opt/instances/*@.path /opt/instances/*@.service /etc/systemd/system/
cp /t/fake-docker /t/bin/docker
printf '#!/bin/bash\ncase "$*" in *lxcfs*) exit 1 ;; esac\n' >/t/bin/systemctl
printf '#!/bin/bash\n' >/t/bin/mountpoint
chmod 0755 /t/bin/* $I
export PATH=/t/bin:$PATH
printf 'OPENBOT_BACKUP_DIR=/backups\nOPENBOT_AUTO_UPDATE_HOURS=0\n' >/t/instances/main.env
for n in 1 2 3 4 5 6 7; do echo "0.73.0|$n$n$n$n$n$n$n|2026-12-0$n""T00:00:00Z" >$F/images/sha256:$n; done
echo sha256:1 >$F/container
echo true >$F/running
echo sha256:1 >$F/tags/pokebots_latest
echo sha256:1 >$F/registry

$I up main >/t/up.log 2>&1
report "up publishes the prepare capability after its units watch" \
  '[ "$(cat $D/update-status/capabilities)" = update-prepare-v1 ]' "$(cat $D/update-status/capabilities 2>&1)"

echo sha256:2 >$F/registry
echo 4 >$F/slow-pull
pulls=$(count ' pull')
restarts=$(count '^restart')
install_until '[ "$(count "^restart")" -gt '$restarts' ]'
wait $INSTALL; code=$?
rm $F/slow-pull
report "with nothing staged the container restarts at once, without a pull" \
  '[ $ELAPSED -lt 2000 ] && [ $code = 0 ] && [ $(count " pull") = $pulls ] && [ $(running) = true ] && [ ! -e $D/update-status/state ]' \
  "$ELAPSED ms, exit $code"

request stage
report "a stage request offers the newer build" '[ "$(staged)" = "0.73.0 2222222 2026-12-02T00:00:00Z" ]' "$(staged)"

# The next stage request pulls build 3 while the app installs build 2.
echo sha256:3 >$F/registry
echo 4 >$F/slow-pull
touch $D/update-requests/update-stage
$I update-request main >/t/stage-slow.log 2>&1 &
STAGE=$!
wait_for '[ -e $F/pulling ]'
install_until '[ "$(image)" = sha256:2 ]'
pulling=$([ -e $F/pulling ] && echo yes || echo no)
wait $INSTALL; code=$?
wait $STAGE; stage=$?
rm $F/slow-pull
report "an install does not wait for the pull of a stage request, and takes the build that was offered" \
  '[ $ELAPSED -lt 2000 ] && [ $pulling = yes ] && [ $code = 0 ] && [ $stage = 0 ] && [ $(image) = sha256:2 ]' \
  "$ELAPSED ms, pull still running: $pulling, image $(image)"
report "the pull that the install overlapped then offers its build" \
  '[ "$(staged)" = "0.73.0 3333333 2026-12-03T00:00:00Z" ] && [ ! -e $D/update-status/state ]' "$(staged)"

echo 4 >$F/slow-pull
$I auto-update main >/t/auto.log 2>&1 &
AUTO=$!
wait_for '[ -e $F/pulling ]'
install_until '[ "$(image)" = sha256:3 ]'
wait $INSTALL; code=$?
wait $AUTO; auto=$?
rm $F/slow-pull
report "an install does not wait for the pull of the automatic update" \
  '[ $ELAPSED -lt 2000 ] && [ $code = 0 ] && [ $(image) = sha256:3 ]' "$ELAPSED ms, exits $code $auto"

echo sha256:4 >$F/registry
request stage
touch $F/fail-up
request install; code=$?
report "a start that fails leaves the old build running" \
  '[ $(running) = true ] && [ $(image) = sha256:3 ] && [ ! -e $D/install-open ]' "exit $code, running $(running), image $(image)"
rm -f $D/auto-update-failed

for signal in TERM KILL; do
  echo sha256:5 >$F/registry
  request stage
  echo 30 >$F/slow-up
  rm -f $F/upping
  touch $D/update-requests/update-install
  setsid $I update-request main >/t/killed.log 2>&1 &
  RUN=$!
  wait_for '[ -e $F/upping ]'
  rm $F/slow-up
  # The stand-in stops the container only with a copy, so stop it here as compose does.
  echo false >$F/running
  kill -$signal -- -$RUN
  wait $RUN 2>/dev/null
  if [ $signal = KILL ]; then $I resume main >>/t/killed.log 2>&1; fi
  report "an install that gets $signal leaves the old build running" \
    '[ $(running) = true ] && [ $(image) = sha256:3 ] && [ ! -e $D/install-open ]' \
    "running $(running), image $(image), $(tail -n 1 /t/killed.log)"
  rm -f $D/update-status/state
done

echo sha256:6 >$F/registry
request stage
echo sha256:6 >$F/die-after-up
rm -f $F/died
touch $D/update-requests/update-install
setsid $I update-request main >/t/killed.log 2>&1 &
RUN=$!
wait_for '[ -e $F/died ]'
kill -KILL -- -$RUN
wait $RUN 2>/dev/null
rm $F/die-after-up
$I resume main >>/t/killed.log 2>&1
report "a killed install of a build that died goes back to the old build" \
  '[ $(running) = true ] && [ $(image) = sha256:3 ]' "running $(running), image $(image)"
rm -f $D/update-status/state

request stage
request prepare; code=$?
echo sha256:7 >$F/registry
request stage
report "a prepare reports ready, and a later stage keeps its image" \
  '[ $code = 0 ] && grep -q "^ready " $D/update-status/prepare && [ "$(staged)" = "0.73.0 6666666 2026-12-06T00:00:00Z" ] && [ ! -e $D/update-status/state ]' \
  "$(cat $D/update-status/prepare), staged $(staged)"
rm -f $D/prepared

# A host restart during an install, on an instance that does not update by itself.
echo OPENBOT_AUTO_UPDATE=off >>/t/instances/main.env
echo "$(image) - -" >$D/install-open
echo false >$F/running
$I auto-update main >>/t/auto.log 2>&1
report "the timer starts the container of an unfinished install, also with auto-update off" \
  '[ $(running) = true ] && [ ! -e $D/install-open ]' "running $(running)"

flock /run/lock/openbot-image-prune.lock sleep 2 &
HOLDER=$!
sleep 0.2
: >/t/stage.log
request stage; locked=$?
wait $HOLDER
mkdir $F/prune-running
request stage; refused=$?
rmdir $F/prune-running
report "a prune beside another prune is skipped without an error" \
  '[ $locked = 0 ] && [ $refused = 0 ] && [ $(grep -c "another image prune runs" /t/stage.log) -ge 3 ] && ! grep -q "Could not delete" /t/stage.log' \
  "exits $locked $refused, $(grep -c 'another image prune runs' /t/stage.log) skips"
`;

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const setup = `mkdir -p /t && cat >/t/fake-docker <<'FAKE'\n${FAKE_DOCKER}FAKE\nchmod 0755 /t/fake-docker\n`;
const run = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--interactive",
    "--volume",
    `${resolve(root, "docker/instances")}:/opt/instances:ro`,
    "ubuntu:24.04",
    "bash",
    "-s",
  ],
  { encoding: "utf8", input: `${setup}${CASES}`, maxBuffer: 16 * 1024 * 1024, timeout: 300_000 },
);
if (run.error) throw run.error;
for (const line of run.stdout.split("\n")) {
  if (!line.startsWith("CASE|")) continue;
  const [, name = "", ok, detail = ""] = line.split("|");
  results.push({ name, ok: ok === "1", detail });
  process.stdout.write(`${ok === "1" ? "pass" : "FAIL"} ${name}: ${detail}\n`);
}
const passed = run.status === 0 && results.length === 13 && results.every((result) => result.ok);
await mkdir(out, { recursive: true });
await writeFile(
  resolve(out, "report.json"),
  `${JSON.stringify({ passed, checkedAt: new Date().toISOString(), results, stderr: run.stderr }, null, 2)}\n`,
);
if (!passed) process.stdout.write(`${results.length} cases, exit ${run.status}\n${run.stderr.slice(-2000)}\n`);
process.stdout.write(`${passed ? "PASS" : "FAIL"} ${resolve(out, "report.json")}\n`);
if (!passed) process.exit(1);
