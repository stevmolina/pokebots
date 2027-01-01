// Lists the events on Steven's Contabo VPS that make a client lose its connection, so a drop in a
// client connection log can be lined up against the server by time.
//
// The script is read-only. It reads three sources on the server:
//   - /var/lib/openbot-vps-update/host/installs.log: one NDJSON line per host install, with the
//     downtime and the seconds of each phase (stop, copy, start, online).
//   - the `pokebots-uptime-alert` journal: one line per minute with the probe of each service.
//   - the docker journal and the current container: when the host container was created or started.
// It never restarts a container, never writes on the server, and never prints a token.
//
// Run: bun scripts/server-connection-events.ts [--host=contabo] [--days=14] [--local] [--json]
//   --host=<ssh name>  the ssh host to read (default `contabo`).
//   --days=<n>         how far back to read the journal (default 14).
//   --local            read the files on this machine instead of over ssh (run it on the server).
//   --json             print the report as JSON instead of the table.
// Writes .openbot-build/server-connection-events/report.json.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger } from "@pokebots/logging";

const NAME = "server-connection-events";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const INSTALLS_LOG = "/var/lib/openbot-vps-update/host/installs.log";
const HOST_CONTAINER = "openbot-openbot-1";
const UPTIME_UNIT = "pokebots-uptime-alert";

const argument = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(`--${name}=`.length);

const host = argument("host") ?? "contabo";
const days = Number(argument("days") ?? "14");
const local = process.argv.includes("--local");
const asJson = process.argv.includes("--json");
assert.match(host, /^[\w.-]+$/, "--host takes an ssh host name, not a command.");
assert.ok(Number.isInteger(days) && days >= 1, "--days takes a whole number of days, 1 or more.");

const logger = createPokebotsLogger(NAME);

/** One read-only command on the server. `sudo -n` reads the files that only root can open. */
function read(command: string): string {
  try {
    if (local) return execFileSync("sh", ["-c", command], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, command], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    // A source that cannot be read is reported as empty; the others still answer.
    return "";
  }
}

interface Install {
  at: string;
  from: string;
  to: string;
  result: string;
  downtimeSeconds: number;
  phases: Record<string, number>;
}

/** Records before 2026-12-22 call the copy `finalSync`. */
const PHASES = ["stop", "copy", "start", "online"] as const;

const isRecord = isDynamicRecord;

function readInstalls(): Install[] {
  const text = read(`sudo -n cat ${INSTALLS_LOG} 2>/dev/null`);
  const installs: Install[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(value) || typeof value.at !== "string" || typeof value.downtimeSeconds !== "number") continue;
    const phases: Record<string, number> = {};
    if (isRecord(value.phases))
      for (const phase of PHASES) {
        const seconds = value.phases[phase] ?? (phase === "copy" ? value.phases.finalSync : undefined);
        if (typeof seconds === "number") phases[phase] = seconds;
      }
    installs.push({
      at: value.at,
      from: typeof value.from === "string" ? value.from : "",
      to: typeof value.to === "string" ? value.to : "",
      result: typeof value.result === "string" ? value.result : "unknown",
      downtimeSeconds: value.downtimeSeconds,
      phases,
    });
  }
  return installs;
}

interface ProbeFailure {
  at: string;
  services: string[];
}

/** The probe lines that name a service other than `ok`, with the time of the line. */
function readProbeFailures(): ProbeFailure[] {
  const text = read(`sudo -n journalctl -u ${UPTIME_UNIT} --since "${days} days ago" --no-pager 2>/dev/null`);
  const failures: ProbeFailure[] = [];
  for (const line of text.split("\n")) {
    if (!line.includes("uptime-alert:") || !line.includes("=")) continue;
    // `Dec 06 02:04:27 contabo-vps pokebots-uptime-alert[28038]: uptime-alert: account-service=ok ...`
    const marker = line.indexOf("uptime-alert:");
    const services = line
      .slice(marker + "uptime-alert:".length)
      .trim()
      .split(/\s+/)
      .filter((pair) => pair.includes("=") && !pair.endsWith("=ok"));
    if (services.length === 0) continue;
    // The journal's own time has no year and no zone; the leading 15 characters are `MMM DD HH:MM:SS`.
    failures.push({ at: line.slice(0, 15), services: services.map((pair) => pair.split("=")[0] ?? "") });
  }
  return failures;
}

interface ContainerEvent {
  at: string;
  event: string;
}

/** When the host container was created and started, from the current container and the docker journal. */
function readContainerEvents(): ContainerEvent[] {
  const events: ContainerEvent[] = [];
  const inspected = read(
    `sudo -n docker inspect ${HOST_CONTAINER} --format '{{.Created}} {{.State.StartedAt}} {{.RestartCount}}' 2>/dev/null`,
  ).trim();
  const [created, started, restarts] = inspected.split(/\s+/);
  if (created && /^\d{4}-\d{2}-\d{2}T/.test(created)) events.push({ at: created, event: "container created" });
  if (started && /^\d{4}-\d{2}-\d{2}T/.test(started))
    events.push({ at: started, event: `container started (restarts ${restarts ?? "?"})` });
  // The docker journal names a container that a caller could not reach: the host was down at that moment.
  const journal = read(
    `sudo -n journalctl -u docker --since "${days} days ago" --no-pager 2>/dev/null | grep -F '${HOST_CONTAINER}'`,
  );
  for (const line of journal.split("\n")) {
    if (!line.includes("is not running")) continue;
    events.push({ at: line.slice(0, 15), event: "host container not running" });
  }
  return events;
}

/** The times the server itself booted, which drop every connection at once. */
function readBoots(): string[] {
  const text = read(`sudo -n journalctl --list-boots --no-pager 2>/dev/null`);
  return text
    .split("\n")
    .map((line) => line.trim().split(/\s{2,}/)[3] ?? "")
    .filter((value) => /^\d{4}-\d{2}-\d{2}/.test(value) || /^\w{3} \d{2}/.test(value));
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

const installs = readInstalls();
const probeFailures = readProbeFailures();
const containerEvents = readContainerEvents();
const boots = readBoots();

const phaseStats = Object.fromEntries(
  PHASES.map((phase) => {
    const values = installs.map((install) => install.phases[phase]).filter((value) => value !== undefined);
    return [
      phase,
      {
        count: values.length,
        p50Seconds: percentile(values, 0.5),
        p90Seconds: percentile(values, 0.9),
        maxSeconds: values.length ? Math.max(...values) : 0,
      },
    ];
  }),
);
const downtimes = installs.map((install) => install.downtimeSeconds);
const report = {
  host,
  days,
  readAt: new Date().toISOString(),
  installs: {
    count: installs.length,
    installed: installs.filter((install) => install.result === "installed").length,
    rolledBack: installs.filter((install) => install.result === "rolled-back").length,
    downtimeSeconds: {
      p50: percentile(downtimes, 0.5),
      p90: percentile(downtimes, 0.9),
      max: downtimes.length ? Math.max(...downtimes) : 0,
      total: downtimes.reduce((total, value) => total + value, 0),
    },
    phases: phaseStats,
    // The install whose stopped copy took the longest.
    slowestCopy: [...installs].sort((left, right) => (right.phases.copy ?? 0) - (left.phases.copy ?? 0))[0] ?? null,
    all: installs,
  },
  probeFailures,
  containerEvents,
  boots,
};

mkdirSync(OUT, { recursive: true });
const path = resolve(OUT, "report.json");
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);

if (asJson) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  logger.info(`Host installs: ${report.installs.count} (${report.installs.rolledBack} rolled back)`);
  logger.info(
    `Downtime: p50 ${report.installs.downtimeSeconds.p50} s, p90 ${report.installs.downtimeSeconds.p90} s, max ${report.installs.downtimeSeconds.max} s, total ${report.installs.downtimeSeconds.total} s`,
  );
  for (const phase of PHASES) {
    const stats = phaseStats[phase];
    if (!stats) continue;
    logger.info(
      `  ${phase.padEnd(10)} n=${String(stats.count).padStart(3)}  p50 ${String(stats.p50Seconds).padStart(6)} s  p90 ${String(stats.p90Seconds).padStart(6)} s  max ${String(stats.maxSeconds).padStart(6)} s`,
    );
  }
  logger.info(`Probe failures: ${probeFailures.length}`);
  for (const failure of probeFailures.slice(-10)) logger.info(`  ${failure.at}  ${failure.services.join(", ")}`);
  logger.info(`Container events: ${containerEvents.length}`);
  for (const event of containerEvents.slice(-10)) logger.info(`  ${event.at}  ${event.event}`);
  logger.info(`Server boots: ${boots.length}`);
  logger.info(`Wrote ${path}.`);
}
