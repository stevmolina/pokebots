// End-to-end check of `openbot-instance backup`, `verify`, `restore` and `backups`
// (docs/docker.md#backups). It runs the real script as root in a privileged Docker-in-Docker
// container, with a loop-mounted ext4 data disk, as on a host of `docker/instances`. The instance is
// a small stand-in container with the release label of a Pokebots image, not the Pokebots image: the
// check is of the script, its archive and its failure paths. The data has an `openbot.db` of the
// latest schema and a shared tables database, which the verification opens with sqlite3.
// At the end, `auto-update` installs a newer stand-in from a registry in that container, and then one
// that does not come back online, which must give back the old image and data. The same is checked for an
// update that the user asks for in the app, with builds that differ only in their commit.
//
//   bun scripts/instance-backup-e2e.ts
//
// It needs Docker and network access for the images and the Alpine packages. The report is
// `.openbot-build/instance-backup-e2e/report.json`.

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migratePokebotsDatabase } from "../src/backend/pokebots-database-schema";

const reportRoot = resolve(".openbot-build/instance-backup-e2e");
const dind = `openbot-backup-e2e-${randomBytes(4).toString("hex")}`;
const script = "/opt/openbot-docker/instances/openbot-instance";
const data = "/srv/openbot/main/data";
const agentId = "agent-e2e-1";
/** A provider CLI that Pokebots downloaded: no backup has it, and a restore keeps the one of the instance. */
const providerCli = ".config/OpenBot/provider-runtimes/claude/bin/claude";
/** Caches: no backup has them. */
const caches = [
  ".cache/uv/archive",
  ".npm/_cacache/index",
  ".config/OpenBot/Code Cache/js/index",
  ".config/OpenBot/Partitions/main/Cache/data_0",
];
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

function run(command: string, args: string[], input?: string): Run {
  const result = spawnSync(command, args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

/** A shell command as root in the Docker-in-Docker container. */
function shell(command: string): Run {
  return run("docker", ["exec", "--interactive", dind, "bash", "-euo", "pipefail", "-c", command]);
}

function must(command: string): string {
  const result = shell(command);
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${result.stderr}${result.stdout}`);
  return result.stdout.trim();
}

function instance(...args: string[]): Run {
  return shell([script, ...args].map((arg) => `'${arg}'`).join(" "));
}

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "pass" : "FAIL"} ${name}: ${detail}\n`);
}

function running(): boolean {
  return shell("docker inspect --format '{{.State.Running}}' openbot-main").stdout.trim() === "true";
}

function completeBackups(): string[] {
  const out = shell('for f in /backups/main/*Z; do [ -f "$f/manifest.json" ] && basename "$f"; done; true').stdout;
  return out.split("\n").filter(Boolean);
}

/** The copies of the app state that `backup --state` or an update made. */
function stateCopies(): string[] {
  const out = shell('for f in /backups/main/*Z; do [ -f "$f/state.json" ] && basename "$f"; done; true').stdout;
  return out.split("\n").filter(Boolean);
}

function summary(result: Run): string {
  return `exit ${result.status}: ${(result.stderr || result.stdout).trim().split("\n").slice(-4).join(" | ")}`;
}

/** The data of one instance: the database, shared tables, keyring, a workspace and an attachment. */
async function writeFixture(root: string): Promise<void> {
  const config = join(root, ".config/OpenBot");
  const shared = join(root, "OpenBot/Shared/Data");
  await mkdir(config, { recursive: true });
  await mkdir(shared, { recursive: true });
  await mkdir(join(root, ".local/share/keyrings"), { recursive: true });
  await mkdir(join(root, ".config/openbot-container"), { recursive: true });
  await mkdir(join(root, "OpenBot/Agents/E2E"), { recursive: true });

  const now = new Date().toISOString();
  const db = new DatabaseSync(join(config, "openbot.db"));
  try {
    migratePokebotsDatabase(db);
    db.prepare(
      "INSERT INTO projection_agents (agent_id, thread_id, model, updated_at, sort_order, agent_json, last_event_sequence) VALUES (?, ?, 'test', ?, 0, ?, 1)",
    ).run(agentId, "thread-e2e-1", now, JSON.stringify({ id: agentId, name: "E2E" }));
    db.prepare(
      "INSERT INTO projection_threads (thread_id, agent_id, title, created_at, updated_at, last_event_sequence) VALUES ('thread-e2e-1', ?, 'E2E', ?, ?, 1)",
    ).run(agentId, now, now);
    db.prepare(
      "INSERT INTO projection_thread_messages (thread_id, message_id, author, status, created_at, ordinal, message_json, last_event_sequence) VALUES ('thread-e2e-1', 'message-1', 'user', 'complete', ?, 0, '{}', 1)",
    ).run(now);
    db.prepare(
      "INSERT INTO projection_agent_memories (memory_id, agent_id, text, normalized_text, origin, created_at, updated_at, last_event_sequence) VALUES ('memory-1', ?, 'The user likes tea.', 'the user likes tea.', 'manual', ?, ?, 1)",
    ).run(agentId, now, now);
  } finally {
    db.close();
  }

  const tables = new DatabaseSync(join(shared, "agent-data.db"));
  try {
    tables.exec(
      "CREATE TABLE openbot_metadata (table_name TEXT PRIMARY KEY, owner_agent_id TEXT NOT NULL, created_at TEXT NOT NULL)",
    );
    tables.exec("CREATE TABLE contacts (name TEXT, email TEXT)");
    tables.exec("INSERT INTO contacts VALUES ('Ada', 'ada@example.com')");
    tables.exec("CREATE TABLE tasks (title TEXT)");
    tables.prepare("INSERT INTO openbot_metadata VALUES ('contacts', ?, ?)").run(agentId, now);
    // An owner that is not an agent: verification reports it as a warning.
    tables.prepare("INSERT INTO openbot_metadata VALUES ('tasks', 'agent-removed', ?)").run(now);
  } finally {
    tables.close();
  }

  await writeFile(join(root, ".local/share/keyrings/login.keyring"), randomBytes(512));
  await writeFile(join(root, ".config/openbot-container/keyring-password"), randomBytes(32).toString("hex"), {
    mode: 0o600,
  });
  await writeFile(join(root, "OpenBot/Agents/E2E/notes.md"), "Saved before the backup.\n");
  await writeFile(join(root, "OpenBot/Agents/E2E/attachment.bin"), randomBytes(256 * 1024));
  for (const path of [providerCli, ...caches]) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), "downloaded\n");
  }
}

// The stand-in for the Pokebots image: it has the release label, runs as UID 1000, and writes a file
// when it gets the stop signal, as Pokebots closes its database.
const standIn = `FROM alpine:3.22
ARG VERSION=0.40.0
ARG SERVER=online
ARG REVISION=
ARG CREATED=
ARG STATE_SCHEMA=
LABEL org.opencontainers.image.version=$VERSION org.opencontainers.image.title=OpenBot org.opencontainers.image.revision=$REVISION org.opencontainers.image.created=$CREATED run.pokebots.state-schema=$STATE_SCHEMA
ENV OPENBOT_IMAGE_REVISION=$REVISION
RUN printf "#!/bin/sh\\necho version=$VERSION; echo server=$SERVER; if [ -e /tmp/busy ]; then echo restart_ready=false; echo restart_blockers=agent-turn; else echo restart_ready=true; fi\\n" >/usr/bin/curl && chmod 0755 /usr/bin/curl
RUN if [ "$STATE_SCHEMA" = 2-1 ]; then echo 'echo migrated > /data/.config/OpenBot/openbot.db; echo new > /data/.config/OpenBot/made-by-new-version' >/migrate; else echo true >/migrate; fi
RUN printf '#!/bin/sh\\ntrap "date > /data/.e2e-clean-stop; exit 0" TERM\\ndate >> /data/.e2e-starts\\n. /migrate\\nwhile true; do sleep 1 & wait $!; done\\n' >/app && chmod 0755 /app
USER 1000:1000
ENTRYPOINT ["/app"]
`;

/**
 * Two database formats of the stand-in images. They are not the version of the real schema: when both
 * had that number, a schema change made them equal, and the cases with a copy tested nothing.
 */
const OLD_FORMAT = "1-1";
const NEW_FORMAT = "2-1";

/** An update of the timer: one that works, then one that does not come back online. */
async function autoUpdate(): Promise<void> {
  const image = "localhost:5000/pokebots";
  const publish = (version: string, server: string, schema = "") =>
    must(
      `docker build --quiet --build-arg STATE_SCHEMA=${schema} --build-arg VERSION=${version} --build-arg SERVER=${server} --tag ${image}:latest /stand-in >/dev/null && docker push --quiet ${image}:latest >/dev/null`,
    );
  // What `setup` makes on a host: the units, the network and the log socket. systemd is a stand-in,
  // without LXCFS.
  must(`apk add --quiet socat
    printf '#!/bin/sh\\ncase "$*" in *lxcfs*) exit 1 ;; esac\\n' >/usr/local/bin/systemctl && chmod 0755 /usr/local/bin/systemctl
    mkdir -p /etc/systemd/system /var/lib/openbot-docker/dev && touch "/etc/systemd/system/openbot-instance-update@.service"
    (socat -u UNIX-RECV:/var/lib/openbot-docker/dev/log /dev/null >/dev/null 2>&1 &)
    docker network create openbot >/dev/null
    docker run --detach --name registry --publish 5000:5000 registry:2 >/dev/null
    printf "OPENBOT_IMAGE=${image}\\nOPENBOT_AUTO_UPDATE_HOURS=0\\n" >>/opt/openbot-docker/instances/main.env
    docker rm --force openbot-main >/dev/null
    until docker run --rm --network host alpine:3.22 wget -qO- http://localhost:5000/v2/ >/dev/null 2>&1; do sleep 0.5; done`);
  publish("0.40.0", "online");
  must(`docker pull --quiet ${image}:latest >/dev/null; ${script} up main`);
  const state = () =>
    must(
      `docker inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}} {{.State.Running}}' openbot-main; wc -l <${data}/.e2e-starts`,
    ).split("\n");
  await waitForStart();
  const [, startsBefore] = state();

  publish("0.41.0", "online", OLD_FORMAT);
  const fullBackups = completeBackups().join();
  let result = instance("auto-update", "main");
  await waitForStart();
  const [updated, startsAfter] = state();
  check(
    "an update from an image without a database format makes a small copy and stops the server once",
    result.status === 0 &&
      stateCopies().length === 1 &&
      completeBackups().join() === fullBackups &&
      updated === "0.41.0 true" &&
      Number(startsAfter) === Number(startsBefore) + 1 &&
      /updated to 0\.41\.0/u.test(result.stdout),
    `${updated}, ${Number(startsAfter) - Number(startsBefore)} start, ${summary(result)}`,
  );

  const hash = () => must(`sha256sum ${data}/.config/OpenBot/openbot.db | cut -d ' ' -f 1`);
  const before = hash();
  must(`echo kept >${data}/OpenBot/Agents/E2E/kept.md && chown 1000:1000 ${data}/OpenBot/Agents/E2E/kept.md`);
  publish("0.42.0", "offline", NEW_FORMAT);
  result = shell(`OPENBOT_UPDATE_HEALTH_TIMEOUT=5 ${script} auto-update main`);
  await waitForStart();
  check(
    "a failed update that changed the database gives back the old version and data, and leaves the agent files",
    result.status !== 0 &&
      stateCopies().length === 2 &&
      must(`cat ${data}/OpenBot/Agents/E2E/kept.md`) === "kept" &&
      state()[0] === "0.41.0 true" &&
      hash() === before &&
      shell(`test -e ${data}/.config/OpenBot/made-by-new-version`).status !== 0 &&
      must(`cat ${data}/${providerCli}`) === "newer",
    `${state()[0]}, database ${hash() === before ? "same" : "changed"}, ${summary(result)}`,
  );
  result = instance("auto-update", "main");
  check(
    "the failed version is not installed again",
    result.status === 0 && state()[0] === "0.41.0 true",
    `${state()[0]}, exit ${result.status}`,
  );

  // A copy that fails before the update: the server that it stopped runs again.
  must("rm /srv/openbot/main/auto-update-failed");
  must(`mv ${data}/.config/openbot-container/keyring-password /root/keyring-password`);
  const startsBeforeCheck = state()[1];
  result = instance("auto-update", "main");
  must(`mv /root/keyring-password ${data}/.config/openbot-container/keyring-password`);
  check(
    "a copy that cannot work does not stop the server",
    result.status !== 0 && state()[1] === startsBeforeCheck && state()[0] === "0.41.0 true",
    `${state().join(", ")} starts, ${summary(result)}`,
  );
  must("printf '#!/bin/sh\\nexit 2\\n' >/usr/local/bin/rsync && chmod 0755 /usr/local/bin/rsync");
  result = instance("auto-update", "main");
  check(
    "a failed copy cancels the update and starts the server again",
    result.status !== 0 &&
      /the copy failed, so nothing changed/u.test(result.stdout) &&
      state()[0] === "0.41.0 true" &&
      hash() === before &&
      stateCopies().length === 2,
    `${state()[0]}, ${summary(result)}`,
  );

  // The same database format: no copy, also when the new version fails. rsync is still broken here.
  must(`echo later >>${data}/.config/OpenBot/openbot.db`);
  const latest = hash();
  publish("0.43.0", "offline", OLD_FORMAT);
  result = shell(`OPENBOT_UPDATE_HEALTH_TIMEOUT=5 ${script} auto-update main`);
  await waitForStart();
  check(
    "a failed update with the same database format starts the old version on the same data, without a copy",
    result.status !== 0 &&
      /back on 0\.41\.0/u.test(result.stdout) &&
      state()[0] === "0.41.0 true" &&
      hash() === latest &&
      stateCopies().length === 2,
    `${state()[0]}, database ${hash() === latest ? "same" : "changed"}, ${summary(result)}`,
  );
  publish("0.44.0", "online", OLD_FORMAT);
  result = instance("auto-update", "main");
  await waitForStart();
  must("rm /usr/local/bin/rsync");
  check(
    "an update with the same database format is only a restart",
    result.status === 0 && state()[0] === "0.44.0 true" && hash() === latest && stateCopies().length === 2,
    `${state()[0]}, ${summary(result)}`,
  );
}

/**
 * An update that the user asks for in the app. All Pokebots images of one release have the same version, so
 * the host must tell the builds apart by their commit. The registry gets each new build, and the host keeps the
 * image that it pulled last.
 */
async function updateFromApp(): Promise<void> {
  const image = "localhost:5000/pokebots";
  const publish = (revision: string, created: string, server = "online", schema = OLD_FORMAT) =>
    must(
      `before=$(docker image inspect --format '{{.Id}}' ${image}:latest)
       docker build --quiet --build-arg STATE_SCHEMA=${schema} --build-arg VERSION=0.73.0 --build-arg SERVER=${server} --build-arg REVISION=${revision} --build-arg CREATED=${created} --tag ${image}:latest /stand-in >/dev/null
       docker push --quiet ${image}:latest >/dev/null
       docker tag "$before" ${image}:latest`,
    );
  const folder = "/srv/openbot/main";
  must(`mkdir -p ${folder}/update-requests ${folder}/update-status`);
  const request = (kind: "stage" | "install") =>
    shell(
      `touch ${folder}/update-requests/update-${kind}; OPENBOT_UPDATE_HEALTH_TIMEOUT=5 ${script} update-request main`,
    );
  const staged = () => shell(`cat ${folder}/update-status/staged.ready`).stdout.trim();
  const revision = () =>
    must(
      `docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.State.Running}}' openbot-main`,
    );

  publish("aaaaaaaaa", "2026-12-22T10:00:00Z");
  must(`docker pull --quiet ${image}:latest >/dev/null; ${script} up main`);
  await waitForStart();
  let result = request("stage");
  check(
    "the build that runs is not offered",
    result.status === 0 && staged() === "",
    `"${staged()}", ${summary(result)}`,
  );

  publish("bbbbbbbbb", "2026-12-22T11:00:00Z");
  result = request("stage");
  check(
    "a newer commit of the same version is offered",
    result.status === 0 && staged() === "0.73.0 bbbbbbbbb 2026-12-22T11:00:00Z" && revision() === "aaaaaaaaa true",
    `"${staged()}", runs ${revision()}, ${summary(result)}`,
  );

  publish("ccccccccc", "2026-12-22T12:00:00Z");
  const copiesBefore = stateCopies().join();
  result = request("install");
  await waitForStart();
  check(
    "an install takes the build that the app showed, without a copy",
    result.status === 0 && revision() === "bbbbbbbbb true" && staged() === "" && stateCopies().join() === copiesBefore,
    `runs ${revision()}, ${summary(result)}`,
  );

  publish("ddddddddd", "2026-12-22T09:00:00Z");
  result = request("stage");
  check("an older commit is not offered", result.status === 0 && staged() === "", `"${staged()}", ${summary(result)}`);

  const hash = () => must(`sha256sum ${data}/.config/OpenBot/openbot.db | cut -d ' ' -f 1`);
  const before = hash();
  publish("eeeeeeeee", "2026-12-22T13:00:00Z", "offline", NEW_FORMAT);
  request("stage");
  const offered = staged();
  result = request("install");
  await waitForStart();
  request("stage");
  check(
    "an install that does not come back gives back the old build and data, and is not offered again",
    offered.includes("eeeeeeeee") &&
      result.status !== 0 &&
      revision() === "bbbbbbbbb true" &&
      hash() === before &&
      staged() === "",
    `runs ${revision()}, database ${hash() === before ? "same" : "changed"}, staged "${staged()}", ${summary(result)}`,
  );
}

/** The daily copy: small, without a stop, also while an agent works. */
async function dailyCopy(): Promise<void> {
  const list = (path: string) => /# What a copy has[\s\S]*?\n\)\n/u.exec(readFileSync(resolve(path), "utf8"))?.[0];
  check(
    "both host scripts copy the same app state",
    list("docker/instances/openbot-instance") !== undefined &&
      list("docker/instances/openbot-instance") === list("docker/vps-update/openbot-vps-update"),
    "STATE_FILTER",
  );
  const starts = () => must(`wc -l < ${data}/.e2e-starts`);
  const startsBefore = starts();
  const paused = () => must("docker inspect --format '{{.State.Paused}}' openbot-main") === "true";
  must(`docker exec openbot-main touch /tmp/busy
    mkdir -p /secret && echo root >/secret/file && ln -sfn /secret ${data}/OpenBot/Shared/Data/link`);
  let result = instance("backup", "main", "--state", "--if-due");
  const first = stateCopies()[0] ?? "";
  const files = must(`cd /backups/main/${first} && find . -type f | sort`).split("\n");
  check(
    "the daily copy has the databases and keys only, and stops no agent",
    result.status === 0 &&
      first !== "" &&
      starts() === startsBefore &&
      running() &&
      !paused() &&
      [".config/OpenBot/openbot.db", ".local/share/keyrings/login.keyring", "OpenBot/Shared/Data/agent-data.db"].every(
        (path) => files.includes(`./data/${path}`),
      ) &&
      !files.some((path) => /Agents|provider-runtimes|link/u.test(path)) &&
      must(`readlink /backups/main/${first}/data/OpenBot/Shared/Data/link; stat --format=%a /backups/main/${first}`) ===
        "/secret\n700",
    `${files.length} files, ${summary(result)}`,
  );
  result = instance("backup", "main", "--state", "--if-due");
  check("a young copy is enough", result.status === 0 && stateCopies().length === 1, summary(result));

  must("docker pause openbot-main >/dev/null && touch /srv/openbot/main/backup-status/paused");
  result = instance("resume", "main");
  check("resume unpauses the instance of a killed copy", result.status === 0 && !paused(), `paused=${paused()}`);
  must("printf '#!/bin/sh\\nsleep 20\\n' >/usr/local/bin/rsync && chmod 0755 /usr/local/bin/rsync");
  result = shell(`PAUSE_LIMIT_SECONDS=1 ${script} backup main --state`);
  must("rm /usr/local/bin/rsync");
  check(
    "a pause that takes too long ends without a copy",
    result.status !== 0 &&
      !paused() &&
      running() &&
      stateCopies().length === 1 &&
      must("find /backups -name '*.partial' | wc -l") === "0",
    summary(result),
  );

  const saved = must(`sha256sum ${data}/.config/OpenBot/openbot.db | cut -d ' ' -f 1`);
  must(`echo damaged >${data}/.config/OpenBot/openbot.db && echo new >${data}/OpenBot/Agents/E2E/new.md`);
  // The timer looks each hour, and must not pause the instance again right after a failed copy.
  must(`touch -d '21 hours ago' /backups/main/${first}/state.json`);
  result = instance("backup", "main", "--state", "--if-due");
  check(
    "a failed copy is not tried again within 5 hours",
    result.status === 0 && stateCopies().length === 1 && result.stdout === "",
    summary(result),
  );
  must(`truncate -s 500M ${data}/.config/OpenBot/huge-and-empty && touch ${data}/.config/OpenBot/openbot.db
    touch -d '6 hours ago' /srv/openbot/main/backup-status/backup-attempt.json`);
  result = instance("backup", "main", "--state", "--if-due");
  const second = stateCopies()[1] ?? "none";
  const link = (copy: string, path: string) => must(`stat --format=%i /backups/main/${copy}/data/${path}`);
  check(
    "the next daily copy writes only what changed, and an empty huge file stays small",
    result.status === 0 &&
      link(first, ".local/share/keyrings/login.keyring") === link(second, ".local/share/keyrings/login.keyring") &&
      link(first, ".config/OpenBot/openbot.db") !== link(second, ".config/OpenBot/openbot.db") &&
      Number(must(`du -sm /backups/main/${second} | cut -f 1`)) < 20,
    summary(result),
  );
  must(`rm -rf ${data}/.config/OpenBot/huge-and-empty /backups/main/${second}`);
  result = instance("restore", "main", first, "--replace");
  check(
    "a restore of the daily copy gives back the databases and leaves the agent files",
    result.status === 0 &&
      !running() &&
      must(`sha256sum ${data}/.config/OpenBot/openbot.db | cut -d ' ' -f 1`) === saved &&
      must(`cat ${data}/OpenBot/Agents/E2E/new.md`) === "new" &&
      must(`cat ${data}/${providerCli}`) === "newer",
    summary(result),
  );
  must(`rm -rf /backups/main/${first} ${data}/OpenBot/Shared/Data/link && docker start openbot-main >/dev/null`);
}

/** Waits until the stand-in wrote its start, so that the number of starts is final. */
async function waitForStart(): Promise<void> {
  must(
    `for i in $(seq 50); do [ "$(docker exec openbot-main cat /proc/1/comm)" = app ] && break; sleep 0.2; done; sleep 1`,
  );
}

async function main(): Promise<void> {
  await mkdir(reportRoot, { recursive: true });
  const fixture = await mkdtemp(join(reportRoot, "fixture-"));
  try {
    await writeFixture(fixture);
    const started = run("docker", ["run", "--detach", "--privileged", "--name", dind, "docker:28-dind"]);
    if (started.status !== 0) throw new Error(`Docker-in-Docker did not start: ${started.stderr}`);
    // The daemon in the container is ready when `docker info` answers.
    // Alpine has no bash before the packages are installed.
    const ready = run("docker", [
      "exec",
      dind,
      "sh",
      "-c",
      "for i in $(seq 120); do docker info >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1",
    ]);
    if (ready.status !== 0) throw new Error("The Docker daemon in the container did not start.");
    const packages = run("docker", [
      "exec",
      dind,
      "apk",
      "add",
      "--quiet",
      "bash",
      "coreutils",
      "util-linux",
      "findutils",
      "sqlite",
      "zstd",
      "rsync",
      "tar",
      "e2fsprogs",
      "gzip",
    ]);
    if (packages.status !== 0) throw new Error(`The packages did not install: ${packages.stderr}`);
    const scriptsCopied = run("docker", ["cp", resolve("docker"), `${dind}:/opt/openbot-docker`]);
    if (scriptsCopied.status !== 0) throw new Error(`The instance scripts did not copy: ${scriptsCopied.stderr}`);
    const fixtureCopied = run("docker", ["cp", `${fixture}/.`, `${dind}:/fixture`]);
    if (fixtureCopied.status !== 0) throw new Error(`The instance fixture did not copy: ${fixtureCopied.stderr}`);
    must(`mkdir -p /stand-in && cat >/stand-in/Dockerfile <<'EOF'\n${standIn}EOF`);
    must("docker build --quiet --tag ghcr.io/stevmolina/pokebots:latest /stand-in >/dev/null");

    // The layout of `openbot-instance create`, without systemd: an ext4 image mounted as /data.
    must(`mkdir -p /srv/openbot/main/data /backups
      fallocate --length 256M /srv/openbot/main/data.img
      mkfs.ext4 -q -m 0 /srv/openbot/main/data.img
      mount -o loop /srv/openbot/main/data.img ${data}
      cp -a /fixture/. ${data}/ && chown -R 1000:1000 ${data} && chmod 0700 ${data}
      printf 'OPENBOT_NAME=main\\nOPENBOT_CPUS=1\\nOPENBOT_MEM=1g\\nOPENBOT_DISK=256M\\nOPENBOT_BACKUP_DIR=/backups\\nOPENBOT_BACKUP_KEEP=2\\nOPENBOT_BACKUP_MAX_AGE=24\\n' >/opt/openbot-docker/instances/main.env
      docker run --detach --name openbot-main --stop-timeout 20 -v ${data}:/data ghcr.io/stevmolina/pokebots:latest >/dev/null`);
    const dataHash = must(`sha256sum ${data}/.config/OpenBot/openbot.db | cut -d ' ' -f 1`);

    let result = instance("backups", "main");
    check(
      "status before the first backup is overdue",
      result.status === 1 && /older than 24 hours/.test(result.stdout),
      summary(result),
    );

    result = instance("backup", "main", "--verify");
    const first = completeBackups()[0] ?? "";
    check("backup and verify", result.status === 0 && first !== "", summary(result));
    check("instance runs again after the backup", running(), `running=${running()}`);
    check("clean stop before the copy", shell(`test -f ${data}/.e2e-clean-stop`).status === 0, "stop file written");
    const manifest = JSON.parse(must(`cat /backups/main/${first}/manifest.json`));
    check(
      "manifest has the version, checksum and downtime",
      manifest.openbotVersion === "0.40.0" &&
        /^[0-9a-f]{64}$/.test(manifest.archiveSha256) &&
        manifest.wasRunning === true,
      JSON.stringify({
        version: manifest.openbotVersion,
        archive: manifest.archive,
        downtime: manifest.downtimeSeconds,
      }),
    );
    const listed = must(
      `cd /backups/main/${first} && zstd --decompress --stdout ${manifest.archive} | tar --list`,
    ).split("\n");
    check(
      "the backup leaves out downloads and caches, and has the agent files",
      [providerCli, ...caches].every((path) => !listed.includes(`./${path}`)) &&
        listed.includes("./OpenBot/Agents/E2E/notes.md") &&
        manifest.excluded.includes(".config/OpenBot/provider-runtimes"),
      `${listed.length} entries, excluded ${manifest.excluded.length} patterns`,
    );
    // The hourly timer: a young backup, then an old one while an agent works, then an old one when idle.
    const startsBeforeDue = must(`wc -l < ${data}/.e2e-starts`);
    const youngBackup = instance("backup", "main", "--if-due");
    must(`touch -d '21 hours ago' /backups/main/${first}/manifest.json`);
    must("docker exec openbot-main touch /tmp/busy");
    const busyBackup = instance("backup", "main", "--if-due");
    check(
      "--if-due does not stop an instance with a young backup or a working agent",
      youngBackup.status === 0 &&
        busyBackup.status === 0 &&
        /busy \(agent-turn\)/u.test(busyBackup.stdout) &&
        completeBackups().length === 1 &&
        must(`wc -l < ${data}/.e2e-starts`) === startsBeforeDue,
      summary(busyBackup),
    );
    must("docker exec openbot-main rm /tmp/busy");
    const dueBackup = instance("backup", "main", "--if-due");
    const dueName = completeBackups().find((name) => name !== first) ?? "";
    check(
      "--if-due backs up an idle instance with an old backup",
      dueBackup.status === 0 && dueName !== "",
      summary(dueBackup),
    );
    must(`rm -rf /backups/main/${dueName} && touch /backups/main/${first}/manifest.json`);
    const verified = JSON.parse(must(`cat /backups/main/${first}/verified.json`));
    check(
      "verification counts the saved data",
      verified.agents === 1 &&
        verified.threads === 1 &&
        verified.messages === 1 &&
        verified.memories === 1 &&
        verified.sharedTables === 2,
      JSON.stringify(verified),
    );
    check(
      "verification reports a shared table owner that is not an agent",
      verified.warnings.some((warning: string) => warning.includes("1 shared table owners")),
      JSON.stringify(verified.warnings),
    );
    check(
      "the backup folder is private",
      must(`stat --format=%a /backups/main /backups/main/${first}`) === "700\n700",
      must("stat --format=%a /backups/main"),
    );

    result = instance("backups", "main", "--json");
    const status = JSON.parse(result.stdout);
    check(
      "status after a backup",
      result.status === 0 &&
        status.overdue === false &&
        status["backup-success"]?.result === "ok" &&
        status["verify-success"]?.result === "ok",
      summary(result),
    );

    // A real backup without --verify can have consistent checksums and invalid SQLite bytes.
    // Keep both database paths covered by the existing verifier. Reference warnings stay warnings.
    const invalidSources = [
      {
        name: "main database",
        path: ".config/OpenBot/openbot.db",
        error: /OpenBot cannot open openbot\.db|openbot\.db is damaged/,
      },
      {
        name: "shared database",
        path: "OpenBot/Shared/Data/agent-data.db",
        error: /shared tables cannot open|shared tables are damaged/,
      },
    ];
    for (const source of invalidSources) {
      const beforeInvalid = completeBackups();
      const successHash = must("sha256sum /srv/openbot/main/backup-status/verify-success.json | cut -d ' ' -f 1");
      must(
        `cp -a ${data}/${source.path} /root/e2e-healthy-database && printf 'not a SQLite database\n' > ${data}/${source.path}`,
      );
      const invalidResult = instance("backup", "main");
      must(`mv /root/e2e-healthy-database ${data}/${source.path}`);
      const invalidBackup = completeBackups().find((name) => !beforeInvalid.includes(name)) ?? "";
      if (!invalidBackup) throw new Error(`The invalid ${source.name} backup was not created.`);
      check(
        `an unverified backup saves invalid ${source.name} bytes with valid checksums`,
        invalidResult.status === 0 &&
          completeBackups().length === beforeInvalid.length + 1 &&
          shell(
            `cd /backups/main/${invalidBackup} && sha256sum --check --quiet --strict SHA256SUMS && test ! -e verified.json`,
          ).status === 0,
        summary(invalidResult),
      );
      const targetHashes = must(
        `cd ${data} && sha256sum .config/OpenBot/openbot.db OpenBot/Shared/Data/agent-data.db OpenBot/Agents/E2E/notes.md OpenBot/Agents/E2E/attachment.bin .local/share/keyrings/login.keyring .config/openbot-container/keyring-password .e2e-starts .e2e-clean-stop`,
      );
      const targetRunningBefore = running();
      const refused = instance("restore", "main", invalidBackup, "--replace");
      check(
        `restore refuses an invalid ${source.name} before it stops the target`,
        refused.status > 0 && source.error.test(refused.stderr) && !/Stopping openbot-main/.test(refused.stdout),
        summary(refused),
      );
      const targetRunningAfter = running();
      const afterHashes = must(
        `cd ${data} && sha256sum .config/OpenBot/openbot.db OpenBot/Shared/Data/agent-data.db OpenBot/Agents/E2E/notes.md OpenBot/Agents/E2E/attachment.bin .local/share/keyrings/login.keyring .config/openbot-container/keyring-password .e2e-starts .e2e-clean-stop`,
      );
      check(
        `a refused ${source.name} restore keeps target bytes and running state`,
        targetRunningBefore && targetRunningAfter && targetHashes === afterHashes,
        JSON.stringify({
          before: createHash("sha256").update(targetHashes).digest("hex"),
          after: createHash("sha256").update(afterHashes).digest("hex"),
          targetRunningBefore,
          targetRunningAfter,
        }),
      );
      check(
        `a refused ${source.name} restore removes verification work without staging or replacement`,
        must(`find ${data} -maxdepth 1 \\( -name '.openbot-restore*' -o -name '.openbot-replaced*' \\) | wc -l`) ===
          "0" &&
          must("find /var/tmp -maxdepth 1 -name 'openbot-verify.*' | wc -l") === "0" &&
          completeBackups().length === beforeInvalid.length + 1,
        "no restore, replacement or verification folder stays; the source backup stays",
      );
      const failedStatus = instance("backups", "main", "--json");
      const failedVerify = JSON.parse(failedStatus.stdout);
      check(
        `a refused ${source.name} restore records failure and keeps the last verification success`,
        failedStatus.status === 1 &&
          failedVerify.lastVerify === "failed" &&
          failedVerify["verify-attempt"]?.result === "failed" &&
          source.error.test(failedVerify["verify-attempt"]?.error ?? "") &&
          failedVerify["verify-success"]?.result === "ok" &&
          successHash === must("sha256sum /srv/openbot/main/backup-status/verify-success.json | cut -d ' ' -f 1"),
        `lastVerify=${failedVerify.lastVerify}; prior success hash matches`,
      );
      must(`rm -rf /backups/main/${invalidBackup}`);
    }

    // Missing key material: the backup fails, the instance runs again, the earlier backup stays.
    must(`mv ${data}/.config/openbot-container/keyring-password /root/keyring-password`);
    result = instance("backup", "main");
    must(`mv /root/keyring-password ${data}/.config/openbot-container/keyring-password`);
    check(
      "a backup without the keyring password fails",
      result.status !== 0 && /keyring-password is missing/.test(result.stderr) && completeBackups().length === 1,
      summary(result),
    );
    check("instance runs after a failed backup", running(), `running=${running()}`);
    result = instance("backups", "main");
    check(
      "status shows the failed backup",
      result.status === 1 && /Last backup: failed/.test(result.stdout),
      result.stdout.trim(),
    );

    // A full destination: the backup fails before it stops the instance.
    must("mkdir -p /small && mount -t tmpfs -o size=64k tmpfs /small");
    must("sed -i 's#^OPENBOT_BACKUP_DIR=.*#OPENBOT_BACKUP_DIR=/small#' /opt/openbot-docker/instances/main.env");
    const startsBefore = must(`wc -l < ${data}/.e2e-starts`);
    result = instance("backup", "main");
    must("sed -i 's#^OPENBOT_BACKUP_DIR=.*#OPENBOT_BACKUP_DIR=/backups#' /opt/openbot-docker/instances/main.env");
    check(
      "a backup to a full disk fails without a stop",
      result.status !== 0 &&
        /free/.test(result.stderr) &&
        must(`wc -l < ${data}/.e2e-starts`) === startsBefore &&
        running(),
      summary(result),
    );
    check(
      "no partial backup stays",
      must("find /small /backups -name '*.partial' | wc -l") === "0",
      "no .partial folder",
    );

    // A damaged archive: verification fails.
    must(
      `cp -a /backups/main/${first} /backups/main/damaged && printf 'x' | dd of=/backups/main/damaged/${manifest.archive} bs=1 seek=100 conv=notrunc 2>/dev/null`,
    );
    result = instance("verify", "main", "damaged");
    must("rm -rf /backups/main/damaged");
    check(
      "a damaged archive fails verification",
      result.status !== 0 && /checksums/.test(result.stderr),
      summary(result),
    );
    check(
      "verification removes its temporary folder",
      must("find /var/tmp -maxdepth 1 -name 'openbot-verify.*' | wc -l") === "0",
      "no openbot-verify folder in /var/tmp",
    );

    // A verification that fails keeps the older backups, also with OPENBOT_BACKUP_KEEP=1.
    const beforeFailedVerify = completeBackups();
    must(
      "sed -i 's/^OPENBOT_BACKUP_KEEP=.*/OPENBOT_BACKUP_KEEP=1/' /opt/openbot-docker/instances/main.env && mv /usr/bin/sqlite3 /usr/bin/sqlite3.off",
    );
    result = instance("backup", "main", "--verify");
    must(
      "mv /usr/bin/sqlite3.off /usr/bin/sqlite3 && sed -i 's/^OPENBOT_BACKUP_KEEP=.*/OPENBOT_BACKUP_KEEP=2/' /opt/openbot-docker/instances/main.env",
    );
    const afterFailedVerify = completeBackups();
    check(
      "a failed verification keeps the older backups",
      result.status !== 0 &&
        /sqlite3/.test(result.stderr) &&
        beforeFailedVerify.every((name) => afterFailedVerify.includes(name)) &&
        afterFailedVerify.length === beforeFailedVerify.length + 1,
      afterFailedVerify.join(", "),
    );
    must(`rm -rf /backups/main/${afterFailedVerify.find((name) => !beforeFailedVerify.includes(name))}`);

    // Retention: with OPENBOT_BACKUP_KEEP=2, the third backup removes the first.
    instance("backup", "main");
    result = instance("backup", "main");
    const kept = completeBackups();
    check(
      "retention keeps 2 backups",
      result.status === 0 && kept.length === 2 && !kept.includes(first),
      kept.join(", "),
    );

    // A backup that a kill stopped has no result. The status shows it as a failure.
    must(
      `printf '{\\n  "step": "backup",\\n  "result": "running",\\n  "startedAt": "2026-01-01T00:00:00Z"\\n}\\n' >/srv/openbot/main/backup-status/backup-attempt.json`,
    );
    result = instance("backups", "main");
    check(
      "status shows a backup that stopped without a result",
      result.status === 1 && /Last backup: stopped without a result/.test(result.stdout),
      summary(result),
    );

    // The clock went back: the new backup sorts before an existing one. Retention keeps the new one,
    // and --verify checks the new one.
    must(`cp -a /backups/main/${kept[1]} /backups/main/29991231T000000Z`);
    result = instance("backup", "main", "--verify");
    const made = /^Backup \/backups\/main\/(\S+):/m.exec(result.stdout)?.[1] ?? "";
    const afterClock = completeBackups();
    must("rm -rf /backups/main/29991231T000000Z");
    check(
      "retention keeps a new backup that sorts first",
      result.status === 0 && made !== "" && afterClock.includes(made) && afterClock.length === 2,
      afterClock.join(", "),
    );
    check(
      "--verify checks the new backup",
      result.stdout.includes(`Verifying /backups/main/${made}.`),
      `verified ${made}`,
    );

    // `down` removes the container. The backup takes the version from the image of the instance.
    must("docker rm --force openbot-main >/dev/null");
    result = instance("backup", "main");
    const removedBackup = completeBackups().at(-1) ?? "";
    const removedVersion = must(
      `sed -n 's/^  "openbotVersion": "\\(.*\\)",$/\\1/p' /backups/main/${removedBackup}/manifest.json`,
    );
    must(
      `docker run --detach --name openbot-main --stop-timeout 20 -v ${data}:/data ghcr.io/stevmolina/pokebots:latest >/dev/null`,
    );
    check(
      "a backup without a container has the version of the image",
      result.status === 0 && removedVersion === "0.40.0",
      `openbotVersion ${removedVersion}`,
    );
    const latest = completeBackups().at(-1) ?? "";

    // While a backup holds the lock of the instance, `down` waits and does not stop the container.
    const lock = "/run/openbot-instance-update-main.lock";
    const waited = must(
      `flock ${lock} sleep 30 & holder=$!; until ! flock --nonblock ${lock} true; do sleep 0.1; done; set +e; timeout 3 ${script} down main >/dev/null 2>&1; code=$?; set -e; kill $holder; wait $holder 2>/dev/null || true; echo $code`,
    );
    check("down waits for the lock of the instance", waited === "124" && running(), `timeout exit ${waited}`);

    // Restore: the data changes after the backup, and the restore gives back the backup.
    must(
      `echo newer > ${data}/${providerCli} && echo changed > ${data}/OpenBot/Agents/E2E/after-backup.md && rm ${data}/OpenBot/Agents/E2E/notes.md`,
    );
    // An agent can leave links with the names of the restore folders. Root must not follow them.
    must(
      `mkdir -p /trap && ln -s /trap ${data}/.openbot-replaced && ln -s /trap ${data}/.openbot-restore && ln -s /trap ${data}/.openbot-replaced.x && chown -h 1000:1000 ${data}/.openbot-*`,
    );
    result = instance("restore", "main", latest);
    check(
      "restore without --replace refuses data",
      result.status !== 0 && /--replace/.test(result.stderr) && running(),
      summary(result),
    );

    must(
      `cp -a /backups/main/${latest} /backups/main/newer && sed -i 's/"openbotVersion": "0.40.0"/"openbotVersion": "99.0.0"/' /backups/main/newer/manifest.json`,
    );
    result = instance("restore", "main", "newer", "--replace");
    must("rm -rf /backups/main/newer");
    check(
      "restore refuses a backup from a newer OpenBot",
      result.status !== 0 && /99\.0\.0/.test(result.stderr) && running(),
      summary(result),
    );

    result = instance("restore", "main", latest, "--replace");
    check(
      "restore refuses a folder from a restore that did not end",
      result.status !== 0 && /did not end/.test(result.stderr) && running(),
      summary(result),
    );
    must(`rm ${data}/.openbot-replaced.x`);
    result = instance("restore", "main", latest, "--replace");
    check("restore with --replace", result.status === 0, summary(result));
    check("instance stays stopped after a restore", !running(), `running=${running()}`);
    const restored = must(
      `cd ${data} && test -f OpenBot/Agents/E2E/notes.md && test ! -e OpenBot/Agents/E2E/after-backup.md && test -z "$(find . -maxdepth 1 -name '.openbot-*')" && sha256sum .config/OpenBot/openbot.db | cut -d ' ' -f 1`,
    );
    check("restored data is the backup", restored === dataHash, `openbot.db ${restored.slice(0, 12)}`);
    check(
      "a restore keeps the provider CLIs of the instance",
      must(`cat ${data}/${providerCli}`) === "newer",
      must(`stat --format='%U %n' ${data}/${providerCli}`),
    );
    check(
      "restore does not follow links that an agent made",
      must("ls -A /trap | wc -l") === "0",
      "the link target stays empty",
    );
    check(
      "restored files belong to the user of the data",
      must(`find ${data} -mindepth 1 ! -user 1000 ! -path '${data}/lost+found*' | wc -l`) === "0",
      "owner 1000",
    );
    must("docker start openbot-main >/dev/null");
    check("instance starts on the restored data", running(), `running=${running()}`);
    await dailyCopy();
    await autoUpdate();
    await updateFromApp();
  } finally {
    run("docker", ["rm", "--force", "--volumes", dind]);
    await rm(fixture, { recursive: true, force: true });
    const failed = results.filter((result) => !result.ok);
    await writeFile(
      join(reportRoot, "report.json"),
      `${JSON.stringify({ finishedAt: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results }, null, 2)}\n`,
    );
    process.stdout.write(
      `${results.length - failed.length}/${results.length} passed. Report: ${join(reportRoot, "report.json")}\n`,
    );
    if (failed.length > 0 || results.length === 0) process.exitCode = 1;
  }
}

await main();
