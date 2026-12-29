// The standby of a server update with the real app: real Docker, real Compose and the real
// `docker/vps-update/openbot-vps-update` against a throwaway Compose project. It takes a few minutes,
// so CI does not run it.
//
// It uses a local server image (STANDBY_E2E_IMAGE, default openbot-vps:current) with this checkout
// mounted read-only over it: `out/` in its app.asar and the entrypoint scripts. Every container,
// volume and image tag that it makes has the prefix `pb-standby-test`, and it removes them.
//
// It checks that:
// - a standby opens and writes no file under /data before the grant (strace of each process), and
//   after the grant it holds the owner lock and an unlocked keyring;
// - a second server on the same volume does not start;
// - after a standby install, `docker compose up -d` and `docker restart` keep the same container;
// and it measures the seconds from stop to answering, without and with a standby, 5 times each.
//
//   bun run build && bun scripts/standby-app-e2e.ts
//
// It needs Docker with Compose and `strace` on this computer. The report is
// `.openbot-build/standby-app-e2e/report.json`.

import { spawnSync } from "node:child_process";
import { chmod, cp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPackageWithOptions, extractAll } from "@electron/asar";
import { Schema } from "effect";

const root = resolve(import.meta.dirname, "..");
const reportRoot = join(root, ".openbot-build", "standby-app-e2e");
const work = join(reportRoot, "work");
const update = join(work, "update");
const image = process.env.STANDBY_E2E_IMAGE ?? "openbot-vps:current";
const PREFIX = "pb-standby-test";
const PROJECT = `${PREFIX}-app`;
const SERVING = `${PROJECT}-openbot-1`;
const VOLUME = `${PREFIX}-app-data`;
const ROUNDS = 5;
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

/** The fields of an installs.log line that this check reads. */
const InstallRecord = Schema.Struct({
  result: Schema.String,
  path: Schema.optionalKey(Schema.String),
  downtimeSeconds: Schema.Number,
  phases: Schema.Record(Schema.String, Schema.Number),
});
type InstallRecord = typeof InstallRecord.Type;
const readRecord = Schema.decodeUnknownSync(Schema.fromJsonString(InstallRecord));

function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "pass" : "FAIL"} ${name}: ${detail}\n`);
}

function run(command: string, args: string[], env?: Record<string, string>) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status ?? -1, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function docker(...args: string[]): string {
  const result = run("docker", args);
  if (result.status !== 0) throw new Error(`docker ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

const status = (name: string) =>
  run("docker", [
    "exec",
    name,
    "curl",
    "-fsS",
    "--max-time",
    "5",
    "--unix-socket",
    "/run/openbot/control.sock",
    "http://localhost/v1/status",
  ]).stdout;

async function waitFor(what: string, test: () => boolean, limitMs = 90_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await delay(200);
  }
}

/** The app.asar of the image with `out/` of this checkout. */
async function packApp(): Promise<string> {
  const source = join(work, "app");
  docker("create", "--name", `${PREFIX}-copy`, image);
  try {
    docker("cp", `${PREFIX}-copy:/opt/OpenBot/app/resources/app.asar`, join(work, "image.asar"));
    docker("cp", `${PREFIX}-copy:/opt/OpenBot/app/resources/app.asar.unpacked`, join(work, "image.asar.unpacked"));
  } finally {
    docker("rm", `${PREFIX}-copy`);
  }
  extractAll(join(work, "image.asar"), source);
  await rm(join(source, "out"), { recursive: true, force: true });
  await cp(join(root, "out"), join(source, "out"), { recursive: true });
  const packed = join(work, "app.asar");
  // The native files stay outside, where the `app.asar.unpacked` of the image has them.
  await createPackageWithOptions(source, packed, { unpack: "{**/*.node,**/*.so,**/*.so.*}" });
  await rm(source, { recursive: true, force: true });
  for (const name of ["image.asar", "image.asar.unpacked", "app.asar.unpacked"])
    await rm(join(work, name), { recursive: true, force: true });
  return packed;
}

/** Two builds of one image: only the labels differ, so no layer is added. */
function labelImages(): void {
  for (const [tag, revision] of [
    ["old", "0000001"],
    ["new", "0000002"],
  ]) {
    docker("create", "--name", `${PREFIX}-label`, image);
    docker(
      "commit",
      "--change",
      `LABEL run.pokebots.standby=1 org.opencontainers.image.revision=${revision}`,
      `${PREFIX}-label`,
      `${PREFIX}:${tag}`,
    );
    docker("rm", `${PREFIX}-label`);
  }
  docker("tag", `${PREFIX}:old`, `${PREFIX}:current`);
}

function mounts(asar: string): string[] {
  const resources = "/opt/OpenBot/app/resources";
  return [
    `${asar}:${resources}/app.asar:ro`,
    ...["openbot-container", "openbot-unlock-keyring", "openbot-read-ahead"].map(
      (name) => `${join(root, "scripts/hosting", name)}:${resources}/hosting/${name}:ro`,
    ),
    `${update}/requests:/var/lib/openbot-update/requests`,
    `${update}/status:/var/lib/openbot-update/status:ro`,
  ];
}

const runOptions = (asar: string) => [
  ...["--network", "none", "--shm-size", "1g"],
  ...["--security-opt", `seccomp=${join(root, "docker/seccomp.json")}`, "--security-opt", "no-new-privileges"],
  ...["--volume", `${VOLUME}:/data`],
  ...mounts(asar).flatMap((mount) => ["--volume", mount]),
];

/** The standby of one volume, under strace, as the script makes it. */
async function strictStandby(asar: string): Promise<void> {
  const name = `${PREFIX}-strace`;
  const trace = run("which", ["strace"]).stdout;
  const libraries = run("ldd", [trace])
    .stdout.split("\n")
    .flatMap((line) => (/(libunwind|liblzma)/u.test(line) ? [line.split("=> ")[1]?.split(" ")[0] ?? ""] : []));
  const tracer = [
    "--cap-add",
    "SYS_PTRACE",
    ...(await Promise.all([trace, ...libraries].map(async (path) => [await realpath(path), path]))).flatMap(
      ([from, to]) => ["--volume", `${from}:${to === trace ? "/usr/local/bin/strace" : to}:ro`],
    ),
  ];
  // A normal start first, so the volume has a profile and a keyring, as a server that updates does.
  docker("run", "--detach", "--name", `${PREFIX}-first`, ...runOptions(asar), image);
  await waitFor("the first server", () => status(`${PREFIX}-first`).includes("version="));
  const second = run("docker", [
    "run",
    "--rm",
    "--name",
    `${PREFIX}-second`,
    "--env",
    "POKEBOTS_OWNER_LOCK_SECONDS=3",
    ...runOptions(asar),
    image,
  ]);
  check(
    "a second server on the same volume does not start",
    second.status !== 0 && second.stderr.includes("Another Pokebots server uses this data folder"),
    second.stderr.split("\n").at(-1) ?? "",
  );
  docker("rm", "--force", `${PREFIX}-first`);

  await writeFile(join(update, "status/standby"), "strace\n");
  await writeFile(join(work, "marker"), "strace\n600\n", { mode: 0o644 });
  docker(
    "create",
    "--name",
    name,
    ...tracer,
    ...runOptions(asar),
    "--entrypoint",
    "/usr/bin/tini",
    image,
    "--",
    ...["/usr/local/bin/strace", "-f", "-qq", "-e", "trace=%file", "-o", "/tmp/trace"],
    "/opt/OpenBot/app/resources/hosting/openbot-container",
  );
  docker("cp", join(work, "marker"), `${name}:/tmp/pokebots-standby`);
  docker("start", name);
  await waitFor("a warm standby", () => run("docker", ["exec", name, "cat", "/run/openbot/standby-warm"]).status === 0);
  // Work that the app started before the gate would show up now.
  await delay(3_000);
  const inside = (command: string) => docker("exec", name, "bash", "-c", command);
  // Each open, and each call that changes a file, of a path under /data or of a relative path.
  const touched = inside(
    `grep -E '(open|openat|openat2|creat|mkdir|mkdirat|unlink|unlinkat|rename|renameat2?|symlink|symlinkat|link|linkat|truncate|chmod|fchmodat|utimensat)\\([^"]*"(/data|\\.config|\\.local|\\.cache)' /tmp/trace | grep -v ENOENT || true`,
  );
  const openFiles = inside(
    `for p in /proc/[0-9]*; do ls -l $p/fd 2>/dev/null | grep -- '-> /data' || true; done; true`,
  );
  const traced = Number(inside("grep -c . /tmp/trace"));
  check(
    "a standby opens and writes no file under /data before the grant",
    traced > 1_000 && !touched && !openFiles,
    `${traced} file calls traced; ${touched || openFiles || "none under /data"}`,
  );

  await writeFile(join(update, "status/standby-grant"), "strace\n");
  await waitFor("the granted server", () => status(name).includes("version="));
  const holder = inside(
    "for p in /proc/[0-9]*; do ls -l $p/fd 2>/dev/null | grep -q owner.lock && cat $p/comm; done; true",
  );
  const locked = inside(
    `export "$(cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | grep -m1 ^DBUS_SESSION_BUS_ADDRESS=)"; dbus-send --session --print-reply --dest=org.freedesktop.secrets /org/freedesktop/secrets/collection/login org.freedesktop.DBus.Properties.Get string:org.freedesktop.Secret.Collection string:Locked | tail -n 1`,
  );
  check(
    "after the grant the app holds the lock and the keyring is unlocked",
    holder === "openbot" && locked.includes("false"),
    `lock: ${holder}; keyring locked: ${locked.trim()}`,
  );
  docker("rm", "--force", name);
  await rm(join(update, "status/standby"), { force: true });
  await rm(join(update, "status/standby-grant"), { force: true });
}

const compose = (...args: string[]) => {
  const result = run("docker", ["compose", "--project-directory", work, "--file", join(work, "compose.yaml"), ...args]);
  if (result.status !== 0) throw new Error(`compose ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
};

/** One install as the app asks for it: a prepare while the server serves, then the install. */
async function install(standby: boolean): Promise<InstallRecord> {
  const running = docker("inspect", "--format", "{{.Image}}", SERVING);
  const next = docker("image", "inspect", "--format", "{{.Id}}", `${PREFIX}:old`);
  const staged = running === next ? docker("image", "inspect", "--format", "{{.Id}}", `${PREFIX}:new`) : next;
  await writeFile(join(update, "host/staged-image"), `${staged}\n`);
  await writeFile(join(update, "status/staged.ready"), "0.73.0 0000002\n");
  await rm(join(update, "host/failed-image"), { force: true });
  for (const request of ["update-prepare", "update-install"]) {
    await writeFile(join(update, "requests", request), "");
    const result = run("bash", [join(root, "docker/vps-update/openbot-vps-update"), "request"], {
      OPENBOT_VPS_UPDATE_CONFIG: join(work, standby ? "standby.env" : "today.env"),
    });
    if (result.status !== 0) throw new Error(`${request} failed: ${result.stderr}`);
  }
  const line = (await readFile(join(update, "host/installs.log"), "utf8")).trim().split("\n").at(-1) ?? "{}";
  return readRecord(line);
}

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function measure(asar: string): Promise<void> {
  await writeFile(
    join(work, "compose.yaml"),
    JSON.stringify({
      name: PROJECT,
      services: {
        openbot: {
          image: `${PREFIX}:current`,
          pull_policy: "never",
          restart: "unless-stopped",
          network_mode: "none",
          shm_size: "1g",
          stop_grace_period: "60s",
          security_opt: [`seccomp=${join(root, "docker/seccomp.json")}`, "no-new-privileges:true"],
          volumes: ["data:/data", ...mounts(asar)],
        },
      },
      volumes: { data: { name: VOLUME } },
    }),
  );
  // No download and no prune: this run must not change the images of this computer.
  await writeFile(
    join(work, "docker"),
    `#!/bin/bash\ncase "$1 $2" in "pull "* | "image prune") exit 0 ;; esac\nexec docker "$@"\n`,
    { mode: 0o755 },
  );
  for (const [file, standby] of [
    ["today.env", 0],
    ["standby.env", 1],
  ] as const) {
    await writeFile(
      join(work, file),
      [
        `STANDBY=${standby}`,
        `DOCKER=${join(work, "docker")}`,
        `STACK_DIR=${work}`,
        `CONTAINER_NAME=${SERVING}`,
        `IMAGE_REF=${PREFIX}:new`,
        `CURRENT_TAG=${PREFIX}:current`,
        `PREVIOUS_TAG=${PREFIX}:previous`,
        `STAGED_TAG=${PREFIX}:staged`,
        `UPDATE_DIR=${update}`,
        `BACKUP_DIR=${work}/backups`,
        `LOCK_FILE=${work}/lock`,
        `PRUNE_LOCK_FILE=${work}/prune-lock`,
        `PULL_SPACE_DIR=${work}`,
      ].join("\n"),
    );
  }
  compose("up", "--detach");
  await waitFor("the Compose server", () => status(SERVING).includes("version="));

  const times: Record<"today" | "standby", number[]> = { today: [], standby: [] };
  const records: InstallRecord[] = [];
  // All of today's path first: after a standby install, Compose names a container that it makes again
  // after its number, so today's path no longer finds it by CONTAINER_NAME (see the last check).
  for (const path of ["today", "standby"] as const) {
    for (let round = 0; round < ROUNDS; round++) {
      // A stop during the start waits for the start, which would hide the difference.
      await waitFor("an idle server", () => status(SERVING).includes("restart_ready=true"), 180_000);
      const record = await install(path === "standby");
      records.push(record);
      const ran = record.path === "standby" ? "standby" : "today";
      if (record.result !== "installed" || ran !== path) throw new Error(`Wrong path: ${JSON.stringify(record)}`);
      times[path].push(record.downtimeSeconds);
      process.stdout.write(`${path} ${record.downtimeSeconds} s ${JSON.stringify(record.phases)}\n`);
    }
  }
  check(
    "seconds from stop to answering, median of 5",
    median(times.standby) < median(times.today),
    `today ${median(times.today)} s (${times.today.join(", ")}); standby ${median(times.standby)} s (${times.standby.join(", ")})`,
  );

  const id = () => docker("inspect", "--format", "{{.Id}}", SERVING);
  const installed = id();
  const only = () => docker("ps", "--all", "--quiet", "--filter", `label=com.docker.compose.project=${PROJECT}`);
  compose("up", "--detach");
  const afterUp = id();
  docker("restart", SERVING);
  await waitFor("the restarted server", () => status(SERVING).includes("version="));
  compose("up", "--detach");
  const policy = docker("inspect", "--format", "{{.HostConfig.RestartPolicy.Name}}", SERVING);
  check(
    "after a standby install, compose up -d and docker restart keep the one container",
    afterUp === installed &&
      id() === installed &&
      only().split("\n").length === 1 &&
      policy === "unless-stopped" &&
      compose("ps", "--quiet") === installed,
    `${SERVING} ${installed.slice(0, 12)}, restart policy ${policy}`,
  );
  await writeFile(join(reportRoot, "installs.json"), `${JSON.stringify(records, null, 2)}\n`);

  // A known limit, recorded and not asserted: the container keeps the number of the second replica.
  compose("up", "--detach", "--force-recreate");
  const recreated = docker(
    "ps",
    "--all",
    "--format",
    "{{.Names}}",
    "--filter",
    `label=com.docker.compose.project=${PROJECT}`,
  );
  process.stdout.write(`note: after a later recreate, the container is ${recreated} (CONTAINER_NAME is ${SERVING})\n`);
  results.push({ name: "name after a later recreate (note)", ok: true, detail: recreated });
}

function cleanUp(): void {
  const containers = run("docker", ["ps", "--all", "--format", "{{.Names}}"]).stdout.split("\n");
  const filtered = run("docker", [
    "ps",
    "--all",
    "--quiet",
    "--filter",
    `label=com.docker.compose.project=${PROJECT}`,
  ]).stdout.split("\n");
  for (const name of [...containers.filter((name) => name.startsWith(PREFIX)), ...filtered])
    if (name) run("docker", ["rm", "--force", name]);
  run("docker", ["volume", "rm", VOLUME]);
  for (const tag of ["old", "new", "current", "previous", "staged"]) run("docker", ["image", "rm", `${PREFIX}:${tag}`]);
}

await rm(reportRoot, { recursive: true, force: true });
for (const path of ["update/requests", "update/status", "update/host", "backups"])
  await mkdir(join(work, path), { recursive: true });
// The image user reads the status folder and writes requests.
await chmod(work, 0o755);
cleanUp();
try {
  const asar = await packApp();
  await chmod(asar, 0o644);
  docker("volume", "create", VOLUME);
  labelImages();
  await strictStandby(asar);
  await measure(asar);
} finally {
  cleanUp();
  await rm(join(work, "app.asar"), { force: true });
}

await writeFile(join(reportRoot, "report.json"), `${JSON.stringify(results, null, 2)}\n`);
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${results.length - failed.length}/${results.length} passed\n`);
if (failed.length > 0) process.exit(1);
