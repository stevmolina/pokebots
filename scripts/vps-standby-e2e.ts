// End-to-end check of the standby install of `docker/vps-update/openbot-vps-update` (docs/docker.md).
// It runs the real script in an Ubuntu container with a stand-in `docker` command that keeps several
// containers as files. The stand-in acts as the app of each container: a container with the standby
// marker does not own the data until it reads the grant, each other running container owns it. At each
// `docker` call it records a violation when two containers own the data.
//
// It checks that:
// - the standby is made and warmed while the old server serves, then the old one stops, the grant
//   comes, and the new container takes the name of the old one;
// - a script that is killed at each step, also with a restart of the host, leaves one server that runs
//   after the next run, and no standby;
// - no standby runs (and the install goes as before) with the switch off, too little memory, another
//   database format, an image without the label, a published port, the host network, or a running
//   server that does not hold the lock;
// - a standby that never gets warm is removed, one that fails after the grant is removed before the old
//   server starts again, and the old server never starts while a standby did not stop;
// - after a standby install, a container that Compose makes again gets the serving name back;
// - a standby that nobody installs is removed by a later run, and a shell install warms first.
//
//   bun scripts/vps-standby-e2e.ts
//
// It needs Docker and the image ubuntu:24.04. The report is `.openbot-build/vps-standby-e2e/report.json`.
// With a keeper (KEEPER=1), it also checks the marker, when the keeper moves to the new image, a rollback
// with and without a restored copy, and the start of an app that could not join its keeper.
//
// The check with the real app is `scripts/standby-app-e2e.ts`.

import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Schema } from "effect";

const root = resolve(import.meta.dirname, "..");
const reportRoot = join(root, ".openbot-build", "vps-standby-e2e");
const work = join(reportRoot, "work");
const container = `vps-standby-e2e-${randomBytes(4).toString("hex")}`;
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

const SERVING = "openbot-openbot-1";
/** The fields of an installs.log line that this check reads. */
const InstallRecord = Schema.Struct({
  result: Schema.String,
  path: Schema.optionalKey(Schema.String),
  phases: Schema.Record(Schema.String, Schema.Number),
});
const readRecord = Schema.decodeUnknownSync(Schema.fromJsonString(InstallRecord));

const OLD = "sha256:aaaa";
const NEW = "sha256:bbbb";
const NEXT = "sha256:cccc";
const BAD = "sha256:dddd";

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "pass" : "FAIL"} ${name}: ${detail}\n`);
}

/** The stand-in for `docker`. `F` is the folder of one case, from the settings of the script. */
const FAKE_DOCKER = String.raw`#!/bin/bash
F=$CASE/fake
U=$CASE/update
C=$F/ct
get() { cat "$C/$1/$2" 2>/dev/null; }
put() { printf '%s\n' "$3" >"$C/$1/$2"; }
find_ct() {
  local d
  if [ -d "$C/$1" ]; then echo "$1"; return 0; fi
  for d in "$C"/*; do [ "$(cat "$d/name")" = "$1" ] && { echo "${"$"}{d##*/}"; return 0; }; done
  return 1
}
tagfile() { echo "$F/tags/$(printf '%s' "$1" | tr '/:' '__')"; }
image_of() {
  if [ -d "$F/images/$1" ]; then echo "$1"; return 0; fi
  [ -f "$(tagfile "$1")" ] && cat "$(tagfile "$1")"
}
# What the app of each container does: a standby owns the data only after its grant.
apps() {
  local d id owners=0 names=""
  for d in "$C"/*; do
    [ -d "$d" ] || continue
    id=${"$"}{d##*/}
    [ "$id" != idK ] && [ "$(get $id status)" = running ] || continue
    if [ "$(get $id mode)" = standby ] && [ "$(cat "$U/status/standby-grant" 2>/dev/null)" = "$(get $id nonce)" ]; then put $id mode owner; fi
    if [ "$(get $id mode)" = owner ]; then owners=$((owners + 1)); names="$names $id"; fi
  done
  [ "$owners" -le 1 ] || echo "two owners:$names at: $CALL" >>"$F/violation"
}
# The entrypoint of the container: standby only while the marker and the status folder have one nonce.
boot() {
  local nonce
  nonce=$(head -n 1 "$C/$1/marker" 2>/dev/null)
  if [ -n "$nonce" ] && [ "$nonce" = "$(cat "$U/status/standby" 2>/dev/null)" ]; then
    put $1 mode standby; put $1 nonce "$nonce"
    if [ -e "$F/never-warm" ]; then rm -f "$C/$1/warm"; else put $1 warm "$nonce"; fi
  else
    put $1 mode owner; rm -f "$C/$1/warm"
  fi
  put $1 status running
  put $1 manual 0
  put $1 started 1
}
die() {
  if [ -f "$F/kill-$1" ] && [[ $CALL == $(cat "$F/kill-$1") ]]; then
    rm "$F/kill-$1"; echo killed >>"$F/killed"; pkill -9 -s "$(ps -o sid= $$ | tr -d ' ')"; sleep 5
  fi
}
CALL="$*"
echo "$CALL" >>"$F/log"
apps
die before
for last; do :; done
rc=0
case "$1" in
  info) echo "[name=seccomp]" ;;
  image)
    case $2 in
      inspect) image_of "$last" || rc=1 ;;
      rm) rm -f "$(tagfile "$3")" ;;
    esac ;;
  ps)
    if [[ $CALL == *service=keeper* ]]; then [ ! -d "$C/idK" ] || echo idK; exit 0; fi
    for d in "$C"/*; do [ -d "$d" ] && echo "${"$"}{d##*/} $(cat $d/name)"; done ;;
  inspect)
    fmt=$3
    if id=$(find_ct "$4"); then img=$(get $id image); else id=""; img=$(image_of "$4") || exit 1; fi
    case $fmt in
      *container-number*) get $id number ;;
      *state-schema*) cat "$F/images/$img/schema" ;;
      *run.pokebots.keeper*) cat "$F/images/$img/keeper" 2>/dev/null || echo "<no value>" ;;
      *State.Error*) cat "$C/$id/error" 2>/dev/null || true ;;
      *run.pokebots.standby*) cat "$F/images/$img/standby" 2>/dev/null || echo "<no value>" ;;
      *Labels*) cat "$F/images/$img/labels" ;;
      *State.Running*) [ "$(get $id status)" = running ] && echo true || echo false ;;
      *State.Paused*) echo false ;;
      *State.Status*) [ -n "$id" ] || exit 1; get $id status ;;
      *NetworkMode*) cat "$F/network" ;;
      *PortBindings*) cat "$F/ports" ;;
      *RestartPolicy*) get $id restart ;;
      *Mounts*println*) printf '/data\n/var/lib/openbot-update/status\n' ;;
      *Mounts*) echo "$CASE/data" ;;
      '{{.Image}}') [ -n "$id" ] || exit 1; echo "$img" ;;
      '{{.Id}}') [ -n "$id" ] || exit 1; echo "$id" ;;
    esac ;;
  compose)
    case $2 in
      config) echo openbot-vps:current ;;
      ps)
        if [ "$last" = keeper ]; then [ ! -d "$C/idK" ] || echo idK; exit 0; fi
        for d in "$C"/*; do [ -d "$d" ] && [ "${"$"}{d##*/}" != idK ] && echo "${"$"}{d##*/}"; done ;;
      create)
        mkdir "$C/idB"; put idB name openbot-openbot-2; put idB number 2; put idB image "$(cat "$(tagfile openbot-vps:current)")"
        put idB status created; put idB restart unless-stopped; put idB manual 0 ;;
      up)
        # As Compose: it finds the container by its labels, and one that it makes again gets the name of
        # its replica number.
        id=$(ls "$C" | grep -v '^idK$')
        case $id in
          '') id=idC; mkdir "$C/$id"; put $id name openbot-openbot-1; put $id number 1; put $id restart unless-stopped ;;
          *[[:space:]]*) id=$(find_ct openbot-openbot-1) ;;
        esac
        if [ "$(get $id image)" != "$(cat "$(tagfile openbot-vps:current)")" ]; then
          put $id image "$(cat "$(tagfile openbot-vps:current)")"; put $id status exited
          put $id name "openbot-openbot-$(get $id number)"; rm -f "$C/$id/marker"
        fi
        [ "$(get $id status)" = running ] || boot $id ;;
    esac ;;
  update) id=$(find_ct "$3") || exit 1; put $id restart "${"$"}{2#--restart=}" ;;
  cp) id=$(find_ct "${"$"}{3%%:*}") || exit 1; cp "$2" "$C/$id/marker" ;;
  start) id=$(find_ct "$2") || exit 1; boot $id ;;
  top)
    printf 'PID COMMAND\n10 /usr/bin/tini -s -- /opt/x/hosting/openbot-keeper\n11 /bin/bash /opt/x/hosting/openbot-keeper\n'
    [ ! -e "$F/detached" ] || echo '12 bash -c long-build' ;;
  restart) id=$(find_ct "$4") || exit 1; if [ "$id" = idK ]; then rm -f "$F/runner"; else boot $id; fi ;;
  stop)
    id=$(find_ct "$4") || exit 1
    echo "marker $([ -e "$U/status/keep-agents" ] && echo yes || echo no)" >>"$F/log"
    if [ -e "$F/unstoppable-$id" ]; then exit 1; fi
    put $id status exited; put $id manual 1 ;;
  rm) id=$(find_ct "$last") || exit 1; [ "$(get $id status)" != running ] || [ "$2" = --force ] || exit 1; rm -r "$C/$id" ;;
  rename) id=$(find_ct "$2") || exit 1; if find_ct "$3" >/dev/null; then exit 1; fi; put $id name "$3" ;;
  tag) img=$(image_of "$2") || exit 1; echo "$img" >"$(tagfile "$3")" ;;
  exec)
    id=$(find_ct "$2") || exit 1
    [ "$(get $id status)" = running ] || exit 1
    case "$CALL" in
      *pgrep*) [ -e "$F/runner" ] || rc=1 ;;
      *standby-warm) cat "$C/$id/warm" 2>/dev/null || rc=1 ;;
      *flock*) if [ -e "$F/lock-free" ]; then exit 0; else exit 75; fi ;;
      *' head '*) exit 1 ;;
      *)
        [ "$(get $id mode)" = owner ] || exit 7
        ! grep -qxF "$(get $id image)" "$F/broken" 2>/dev/null || exit 7
        printf 'restart_ready=%s\nversion=0.73.0\nserver=online\n' "$(cat "$F/ready" 2>/dev/null || echo true)"
        [ ! -e "$F/update-ready" ] || echo update_ready=true ;;
    esac ;;
esac
apps
die after
exit $rc
`;

const IMAGES: Record<string, { labels: string; schema: string; standby: string }> = {
  [OLD]: { labels: "0.73.0-custom|5dfb288b7|2026-11-26T02:29:12Z", schema: "71-1", standby: "1" },
  [NEW]: { labels: "0.73.0-custom|9c41d2e07|2026-11-26T19:04:00Z", schema: "71-1", standby: "1" },
  [NEXT]: { labels: "0.73.0-custom|3e1f0a6c2|2026-11-27T08:00:00Z", schema: "71-1", standby: "1" },
  [BAD]: { labels: "0.73.0-custom|7b2d9f4e8|2026-11-28T08:00:00Z", schema: "71-1", standby: "1" },
};

function shellAsync(command: string): Promise<{ status: number; output: string }> {
  return new Promise((done) => {
    execFile(
      "docker",
      ["exec", container, "bash", "-euo", "pipefail", "-c", command],
      { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) =>
        done({
          status: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          output: `${stdout}${stderr}`,
        }),
    );
  });
}

interface Options {
  env?: string[];
  images?: Record<string, { labels?: string; schema?: string; standby?: string; keeper?: string }>;
  files?: Record<string, string>;
}

/** One server with its own folder: the old container runs, and the new image is staged. */
async function server(name: string, options: Options = {}) {
  const folder = join(work, name);
  const inside = `/work/${name}`;
  const fake = join(folder, "fake");
  for (const path of ["fake/tags", "fake/ct/idA", "update/requests", "update/status", "update/host", "data", "backups"])
    await mkdir(join(folder, path), { recursive: true });
  for (const [id, image] of Object.entries(IMAGES)) {
    await mkdir(join(fake, "images", id), { recursive: true });
    for (const [key, value] of Object.entries({ ...image, ...options.images?.[id] }))
      await writeFile(join(fake, "images", id, key), `${value}\n`);
  }
  const files: Record<string, string> = {
    "fake/ct/idA/name": SERVING,
    "fake/ct/idA/number": "1",
    "fake/ct/idA/image": OLD,
    "fake/ct/idA/status": "running",
    "fake/ct/idA/mode": "owner",
    "fake/ct/idA/restart": "unless-stopped",
    "fake/ct/idA/manual": "0",
    "fake/ct/idA/started": "1",
    "fake/network": "openbot_default",
    "fake/ports": "0",
    "fake/tags/openbot-vps_current": OLD,
    "fake/tags/openbot-vps_staged": NEW,
    "update/host/staged-image": NEW,
    "update/host/server-state": "online",
    "update/status/staged.ready": "0.73.0 9c41d2e07 2026-11-26T19:04:00Z",
    meminfo: "MemAvailable:    8000000 kB",
    env: [
      "STANDBY=1",
      `CASE=${inside}`,
      "DOCKER=/work/docker",
      `STACK_DIR=${inside}`,
      `UPDATE_DIR=${inside}/update`,
      `BACKUP_DIR=${inside}/backups`,
      `LOCK_FILE=${inside}/lock`,
      `PRUNE_LOCK_FILE=${inside}/prune-lock`,
      `MEMINFO=${inside}/meminfo`,
      "PULL_SPACE_DIR=/work",
      "STANDBY_WARM_SECONDS=2",
      "HEALTH_TIMEOUT_SECONDS=2",
      "export CASE",
      ...(options.env ?? []),
    ].join("\n"),
    ...options.files,
  };
  for (const [path, text] of Object.entries(files)) await writeFile(join(folder, path), `${text}\n`);

  // A session of its own, so that a kill at a step takes the whole script, as systemd does.
  const script = (command: string) =>
    shellAsync(
      `OPENBOT_VPS_UPDATE_CONFIG=${inside}/env setsid --wait /opt/vps-update/openbot-vps-update ${command} </dev/null`,
    );
  const read = async (path: string) => (await shellAsync(`cat ${inside}/${path} 2>/dev/null || true`)).output.trim();
  const ask = async (request: "update-prepare" | "update-install") => {
    await writeFile(join(folder, "update/requests", request), "");
    return script("request");
  };
  return {
    folder,
    inside,
    script,
    read,
    ask,
    /** The timer tick downloaded this image. */
    stage: async (image: string) => {
      const [version, revision, created] = (IMAGES[image]?.labels ?? "").split("|");
      await shellAsync(
        `echo ${image} >${inside}/update/host/staged-image; echo ${image} >${inside}/fake/tags/openbot-vps_staged; echo ${version} ${revision} ${created} >${inside}/update/status/staged.ready`,
      );
    },
    prepare: () => ask("update-prepare"),
    install: () => ask("update-install"),
    /**
     * The host starts again. Docker starts a container with a restart policy that ran before and that a
     * person did not stop (moby: `ShouldRestart` and `HasBeenStartedBefore`).
     */
    reboot: () =>
      shellAsync(
        `. ${inside}/env; for d in $CASE/fake/ct/*; do echo exited >$d/status.new; if [ "$(cat $d/restart)" != no ] && [ "$(cat $d/manual)" = 0 ] && [ -e $d/started ]; then /work/docker start "\${d##*/}"; else mv $d/status.new $d/status; fi; rm -f $d/status.new; done`,
      ),
    /** "name image status" of each container. */
    containers: async () =>
      (
        await shellAsync(
          `for d in ${inside}/fake/ct/*; do echo "$(cat $d/name) $(cat $d/image) $(cat $d/status)"; done`,
        )
      ).output
        .trim()
        .split("\n"),
  };
}
type Server = Awaited<ReturnType<typeof server>>;

/** One server runs under the serving name, on `image`; nothing of a standby is left; never two owners. */
async function oneServer(name: string, at: Server, image: string): Promise<void> {
  const containers = await at.containers();
  const violation = await at.read("fake/violation");
  const left = (await at.read("update/status/standby")) + (await at.read("update/status/standby-grant"));
  const record = await at.read("update/host/standby");
  check(
    name,
    containers.join(";") === `${SERVING} ${image} running` && !violation && !left && !record,
    `${containers.join("; ")}${violation ? ` | ${violation}` : ""}${record ? ` | record: ${record}` : ""}`,
  );
}

const order = async (at: Server) =>
  (await at.read("fake/log"))
    .split("\n")
    .filter((line) => /^(compose (create|up)|start|stop|update|rm|rename|cp)\b/u.test(line))
    .map((line) => line.replace(/ \S+:\/tmp\/pokebots-standby$/u, "").replace(/^cp \S+/u, "cp"));

async function happyPath(): Promise<void> {
  const at = await server("happy");
  await at.prepare();
  const warm = await at.containers();
  const record = await at.read("update/host/standby");
  check(
    "the standby warms while the old server serves",
    warm.includes(`${SERVING} ${OLD} running`) &&
      warm.includes(`openbot-openbot-2 ${NEW} running`) &&
      record.startsWith("warm ") &&
      (await at.read("fake/tags/openbot-vps_current")) === OLD &&
      (await at.read("update/status/prepare")).startsWith("ready"),
    warm.join("; "),
  );
  await at.script("resume");
  check("a later run keeps a warm standby", (await at.containers()).length === 2, (await at.containers()).join("; "));
  await at.install();
  const calls = await order(at);
  const expected = [
    "compose create --no-recreate --pull never --scale openbot=2 openbot",
    "update --restart=no idB",
    "cp",
    "start idB",
    `stop --time 60 ${SERVING}`,
    "update --restart=unless-stopped idB",
    "rm idA",
    `rename idB ${SERVING}`,
  ];
  check(
    "stop, grant, then the new container takes the name",
    calls.join("|") === expected.join("|"),
    calls.join(" | "),
  );
  // The read fails here, as without `head` in an image, and the install goes on.
  const log = (await at.read("fake/log")).split("\n");
  const reads = log.flatMap((call, index) => (call.includes(" read-ahead /data/") ? [index] : []));
  check(
    "the database is read into memory one time, before the old server stops",
    reads.length === 1 && (reads[0] ?? 0) < log.indexOf(`stop --time 60 ${SERVING}`),
    `line ${reads.join(", ")} of ${log.length}`,
  );
  const line = await at.read("update/host/installs.log");
  const record2 = readRecord(line);
  check(
    "installs.log has the standby path and its phases",
    record2.result === "installed" &&
      record2.path === "standby" &&
      ["warm", "stop", "grant", "online"].every((phase) => typeof record2.phases[phase] === "number"),
    line,
  );
  await oneServer("after the standby install, one server runs on the new image", at, NEW);
}

/** After a standby install the replica number is 2, so Compose names a container that it makes again so. */
async function keepsName(): Promise<void> {
  const at = await server("name", { env: ["BACKUP_MIN_FREE_BYTES=0"] });
  await at.prepare();
  await at.install();
  // A newer build, installed without a standby: Compose makes the container again.
  const stageNext = async (image: string) => {
    await at.stage(image);
    await at.script("install");
  };
  await appendFile(join(at.folder, "env"), "STANDBY=0\n");
  await stageNext(NEXT);
  const up = (await order(at)).filter((call) => call.startsWith("compose up") || call.startsWith("rename"));
  check(
    "the next install without a standby gives the container its name back",
    up.at(-2) === "compose up -d --pull never openbot" && up.at(-1) === `rename idB ${SERVING}`,
    up.join(" | "),
  );
  await oneServer("after that install, one server runs on the newest image", at, NEXT);

  // A build that does not answer: the rollback makes the container again too.
  await writeFile(join(at.folder, "fake/broken"), `${BAD}\n`);
  await stageNext(BAD);
  await oneServer("after a rollback, one server runs under its name", at, NEXT);

  // A person runs `docker compose up -d`, and Compose makes the container again.
  await shellAsync(`echo openbot-openbot-2 >${at.inside}/fake/ct/idB/name`);
  await at.script("resume");
  await oneServer("after a manual change, the next run gives the name back", at, NEXT);

  // A container with another name that no standby install made is not ours to rename.
  const other = await server("other-name", { files: { "fake/ct/idA/name": "custom-name" } });
  await other.script("resume");
  const names = await other.containers();
  check(
    "a container with replica number 1 keeps its name",
    names[0]?.startsWith("custom-name ") === true,
    names.join(),
  );
}

/** The script is killed before or after one `docker` call. The next run repairs. */
const KILLS: Array<{ step: string; when: "before" | "after"; call: string; image: string }> = [
  { step: "after compose create", when: "after", call: "compose create*", image: OLD },
  { step: "after the standby started", when: "after", call: "start idB", image: OLD },
  { step: "while the standby warms", when: "before", call: "exec idB cat*", image: OLD },
  { step: "after the old server stopped", when: "after", call: `stop --time 60 ${SERVING}`, image: OLD },
  { step: "before the grant", when: "before", call: "update --restart=unless-stopped idB", image: OLD },
  { step: "after the grant", when: "before", call: "exec idB curl*", image: NEW },
  { step: "before the old container is removed", when: "before", call: "rm idA", image: NEW },
  { step: "before the rename", when: "before", call: "rename idB*", image: NEW },
  { step: "after the rename", when: "after", call: "rename idB*", image: NEW },
];

async function kills(reboot: boolean): Promise<void> {
  await Promise.all(
    KILLS.map(async (kill, index) => {
      const name = `kill-${reboot ? "reboot-" : ""}${index}`;
      const at = await server(name, { files: { [`fake/kill-${kill.when}`]: kill.call } });
      await at.prepare();
      if (!(await at.read("fake/killed"))) await at.install();
      const killed = Boolean(await at.read("fake/killed"));
      if (reboot) await at.reboot();
      await at.script("resume");
      if (!killed) check(`${kill.step}: the script was killed`, false, await at.read("fake/log"));
      await oneServer(`killed ${kill.step}${reboot ? ", then the host restarted" : ""}`, at, kill.image);
    }),
  );
}

/** Each of these makes no standby, and the install goes as before. */
async function noStandby(): Promise<void> {
  const cases: Array<{ name: string; reason: string; options: Options }> = [
    { name: "the switch is off", reason: "", options: { env: ["STANDBY=0"] } },
    { name: "too little memory", reason: "MiB of memory", options: { files: { meminfo: "MemAvailable: 100000 kB" } } },
    {
      name: "another database format",
      reason: "database formats",
      options: { images: { [NEW]: { schema: "72-1" } } },
    },
    {
      name: "an old running image",
      reason: "cannot wait",
      options: { images: { [OLD]: { standby: "<no value>" } } },
    },
    { name: "a published port", reason: "publishes a port", options: { files: { "fake/ports": "1" } } },
    { name: "the host network", reason: "network mode host", options: { files: { "fake/network": "host" } } },
    {
      name: "no lock in the old server",
      reason: "does not hold the lock",
      options: { files: { "fake/lock-free": "" } },
    },
  ];
  await Promise.all(
    cases.map(async (one, index) => {
      const at = await server(`no-${index}`, {
        ...one.options,
        env: [...(one.options.env ?? []), "BACKUP_MIN_FREE_BYTES=0"],
        files: { "data/.keep": "", ...one.options.files },
      });
      // Another database format makes a copy, so it needs a database and `rsync`, which this image
      // does not have: the stand-in copies the last two paths.
      await writeFile(
        join(at.folder, "rsync"),
        ["#!/bin/bash", 'cp -a "$' + '{@: -2:1}." "$' + '{@: -1}"', ""].join("\n"),
        { mode: 0o755 },
      );
      await appendFile(join(at.folder, "env"), `export PATH=${at.inside}:$PATH\n`);
      await mkdir(join(at.folder, "data/.config/OpenBot"), { recursive: true });
      await writeFile(join(at.folder, "data/.config/OpenBot/openbot.db"), "database\n");
      const prepared = await at.prepare();
      await at.install();
      const calls = await order(at);
      const line = await at.read("update/host/installs.log");
      check(
        `${one.name}: no standby, the install goes as before`,
        !calls.some((call) => call.startsWith("compose create")) &&
          calls.includes("compose up -d --pull never openbot") &&
          line.includes('"result":"installed"') &&
          !line.includes('"path"') &&
          prepared.output.includes(one.reason),
        one.reason ? (prepared.output.match(/No standby[^\n]*/u)?.[0] ?? prepared.output) : calls.join(" | "),
      );
      await oneServer(`${one.name}: one server on the new image`, at, NEW);
    }),
  );
}

async function neverWarm(): Promise<void> {
  const at = await server("never-warm", { files: { "fake/never-warm": "" } });
  await at.prepare();
  const containers = await at.containers();
  check(
    "a standby that never gets warm is removed while the old server serves",
    containers.join(";") === `${SERVING} ${OLD} running` &&
      (await at.read("update/status/prepare")).startsWith("ready"),
    containers.join("; "),
  );
  await at.install();
  await oneServer("then the install goes as before", at, NEW);
}

async function failsAfterGrant(): Promise<void> {
  const at = await server("broken", { files: { "fake/broken": NEW } });
  await at.prepare();
  await at.install();
  const calls = await order(at);
  const removed = calls.indexOf("rm --force idB");
  const line = await at.read("update/host/installs.log");
  check(
    "a standby that fails after the grant is removed before the old server starts",
    removed > 0 &&
      calls.indexOf("compose up -d --pull never openbot") > removed &&
      line.includes('"result":"rolled-back"') &&
      (await at.read("update/host/failed-image")) === NEW,
    calls.join(" | "),
  );
  await oneServer("then the old server runs again", at, OLD);
}

async function standbyDoesNotStop(): Promise<void> {
  const at = await server("unstoppable", { files: { "fake/broken": NEW, "fake/unstoppable-idB": "" } });
  await at.prepare();
  const result = await at.install();
  await at.script("resume");
  const containers = await at.containers();
  check(
    "a standby that does not stop keeps the old server stopped",
    containers.includes(`${SERVING} ${OLD} exited`) &&
      !(await at.read("fake/violation")) &&
      result.output.includes("CRITICAL: the standby idB did not stop"),
    containers.join("; "),
  );
  await rm(join(at.folder, "fake/unstoppable-idB"));
  await at.script("resume");
  await oneServer("when it can stop, the old server comes back", at, OLD);
}

async function leftStandby(): Promise<void> {
  const at = await server("left");
  await at.prepare();
  await shellAsync(`touch -d '1 hour ago' ${at.inside}/update/host/standby`);
  await at.script("resume");
  await oneServer("a standby that nobody installs is removed", at, OLD);
}

async function shellInstall(): Promise<void> {
  const at = await server("shell");
  await at.script("install");
  const line = await at.read("update/host/installs.log");
  check(
    "a shell install warms first",
    line.includes('"path":"standby"') && line.includes('"result":"installed"'),
    line,
  );
  await oneServer("after the shell install, one server runs", at, NEW);

  // The server gets busy while the standby warms: the standby goes, and the old server serves on.
  const busy = await server("shell-busy", { files: { "fake/kill-before": "never" } });
  await writeFile(join(busy.folder, "fake/ready"), "false\n");
  await busy.script("install");
  await oneServer("a deferred shell install leaves no standby", busy, OLD);
}

const KEEPER_IMAGES = Object.fromEntries([OLD, NEW, BAD].map((id) => [id, { keeper: "1" }]));

/** A server with a keeper. With `runner`, agents work in the keeper. */
async function keeperServer(name: string, runner: boolean, options: Options = {}) {
  const files: Record<string, string> = {
    "fake/ct/idK/name": "openbot-keeper-1",
    "fake/ct/idK/image": OLD,
    "fake/ct/idK/status": "running",
    "fake/tags/openbot-vps_keeper": OLD,
    "fake/network": "container:idK",
    ...(runner ? { "fake/runner": "" } : {}),
    ...options.files,
  };
  for (const path of ["fake/ct/idK", "data/.config/OpenBot"]) await mkdir(join(work, name, path), { recursive: true });
  const at = await server(name, {
    ...options,
    env: ["KEEPER=1", ...(options.env ?? [])],
    images: { ...KEEPER_IMAGES, ...options.images },
    files,
  });
  const markers = async () =>
    (await at.read("fake/log")).split("\n").flatMap((line) => (line.startsWith("marker ") ? [line.slice(7)] : []));
  const keeperImage = () => at.read("fake/tags/openbot-vps_keeper");
  const installed = async () => {
    const line = await at.read("update/host/installs.log");
    return line ? readRecord(line).result : "none";
  };
  return { ...at, markers, keeperImage, installed };
}

async function keeperInstall(): Promise<void> {
  const busy = await keeperServer("keeper-busy", true, {
    files: { "fake/ready": "false", "fake/update-ready": "" },
  });
  const shell = await busy.script("install");
  const state = [
    shell.status,
    await busy.installed(),
    (await busy.markers()).join(),
    await busy.keeperImage(),
    await busy.read("update/status/keep-agents"),
  ];
  check(
    "with a keeper, kept turns do not stop an install, the app gets the marker and the keeper stays",
    state.join("|") === `0|installed|yes|${OLD}|` && !(await busy.read("fake/log")).includes("compose create"),
    state.join("|"),
  );
  const detached = await keeperServer("keeper-detached", false, { files: { "fake/detached": "" } });
  await detached.script("install");
  check(
    "with no runner but a detached command in it, the keeper stays",
    (await detached.installed()) === "installed" && (await detached.keeperImage()) === OLD,
    await detached.keeperImage(),
  );
  const idle = await keeperServer("keeper-idle", false);
  await idle.script("install");
  check(
    "with no runner in it, the keeper moves to the new image",
    (await idle.installed()) === "installed" && (await idle.keeperImage()) === NEW,
    await idle.keeperImage(),
  );
}

async function keeperRollback(): Promise<void> {
  for (const [name, schema, restarts] of [
    ["keeper-back", "71-1", false],
    ["keeper-back-copy", "72-1", true],
  ] as const) {
    const at = await keeperServer(name, false, {
      images: { [NEW]: { keeper: "1", schema } },
      files: { "fake/broken": NEW, "data/.config/OpenBot/openbot.db": "data" },
      env: ['rsync() { shift $(($# - 2)); cp -a "$1/." "$2"; }', "export -f rsync"],
    });
    await at.script("install");
    const log = await at.read("fake/log");
    const state = [await at.installed(), await at.keeperImage(), (await at.markers()).join()];
    check(
      `a rollback ${restarts ? "that restores the copy restarts the keeper first" : "gives the app the marker again"}`,
      state.join("|") === `rolled-back|${OLD}|yes,yes` && log.includes("restart --time 30 idK") === restarts,
      state.join("|"),
    );
  }
}

async function keeperStart(): Promise<void> {
  const failed = await keeperServer("keeper-failed-start", false, {
    files: { "fake/ct/idA/status": "exited", "fake/ct/idA/error": "cannot join network namespace" },
  });
  await failed.script("resume");
  const stopped = await keeperServer("keeper-stopped", false, { files: { "fake/ct/idA/status": "exited" } });
  await stopped.script("resume");
  const state = [await failed.read("fake/ct/idA/status"), await stopped.read("fake/ct/idA/status")];
  check(
    "the timer starts an app that failed to start, and not one that a person stopped",
    state.join() === "running,exited",
    state.join(),
  );
}

/** `setup` with a keeper. systemd and the mounts are stand-ins; the rest is the real script. */
async function keeperSetup(): Promise<void> {
  for (const [name, label] of [
    ["keeper-setup", "1"],
    ["keeper-setup-old-image", ""],
  ] as const) {
    const at = await keeperServer(name, false, {
      images: { [OLD]: label ? { keeper: label } : {} },
      files: { "compose.yaml": "services: {}" },
      env: [
        `UNIT_DIRECTORY=/work/${name}/units`,
        `systemctl() { echo "systemctl $*" >>/work/${name}/fake/log; }`,
        "mountpoint() { :; }",
        "rsync() { :; }",
        "export -f systemctl mountpoint rsync",
      ],
    });
    // No keeper yet: setup makes its tag.
    await rm(join(at.folder, "fake/tags/openbot-vps_keeper"), { force: true });
    await mkdir(join(at.folder, "units"), { recursive: true });
    const result = await at.script("setup");
    const env = await at.read(".env");
    const timer = (await at.read("fake/log")).includes("systemctl enable --now openbot-vps-update-keeper.timer");
    const state = [result.status === 0, env.includes(":compose.keeper.yaml"), await at.keeperImage(), timer];
    check(
      label ? "setup with KEEPER=1 adds the keeper" : "setup refuses a keeper for an image with none",
      state.join() === (label ? `true,true,${OLD},true` : "false,false,,false"),
      `${state.join()}${result.status === 0 ? "" : ` ${result.output.trim().split("\n").at(-1)}`}`,
    );
  }
}

await rm(reportRoot, { force: true, recursive: true });
await mkdir(work, { recursive: true });
await writeFile(join(work, "docker"), FAKE_DOCKER);
await chmod(join(work, "docker"), 0o755);
const started = spawnSync(
  "docker",
  [
    ...["run", "--detach", "--name", container, "--network", "none", "--user", "0:0", "--entrypoint", "sleep"],
    ...["--volume", `${work}:/work`, "--volume", `${join(root, "docker/vps-update")}:/opt/vps-update:ro`],
    ...["ubuntu:24.04", "infinity"],
  ],
  { encoding: "utf8" },
);
if (started.status !== 0) throw new Error(started.stderr);
try {
  await Promise.all([
    happyPath(),
    keepsName(),
    kills(false),
    kills(true),
    noStandby(),
    neverWarm(),
    failsAfterGrant(),
    standbyDoesNotStop(),
    leftStandby(),
    shellInstall(),
    keeperInstall(),
    keeperRollback(),
    keeperStart(),
    keeperSetup(),
  ]);
} finally {
  // The script wrote as root with umask 077.
  await shellAsync("chmod -R a+rwX /work");
  spawnSync("docker", ["rm", "--force", container]);
}

await writeFile(join(reportRoot, "report.json"), `${JSON.stringify(results, null, 2)}\n`);
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${results.length - failed.length}/${results.length} passed\n`);
if (failed.length > 0) process.exit(1);
