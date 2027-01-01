// Prints a summary of a connection log: drops by trigger, p50/p90 per stage,
// time to usable, and relay share.
//
// Run: bun scripts/connection-report.ts [--file=<path>] [--json]
//   --file=<path>  NDJSON (desktop) or JSON array (web/mobile export). Default:
//                  ~/Library/Application Support/Pokebots/logs/remote/connections.ndjson
// Writes .openbot-build/connection-report/report.json.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import {
  type ConnectionLogRecord,
  sanitizeConnectionRecord,
  summarizeConnectionRecords,
} from "@pokebots/team-client/connection-log";

const NAME = "connection-report";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const logger = createPokebotsLogger(NAME);

const argument = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
const file =
  argument("file") ??
  resolve(homedir(), "Library", "Application Support", "Pokebots", "logs", "remote", "connections.ndjson");
const asJson = process.argv.includes("--json");
assert.ok(file.length > 0, "--file takes a path.");

function readRecords(path: string): ConnectionLogRecord[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8").trim();
  if (!text) return [];
  const parsed = text.startsWith("[") ? JSON.parse(text) : null;
  const values: unknown[] = Array.isArray(parsed)
    ? parsed
    : text.split("\n").flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  return values.flatMap((value) => {
    const clean = sanitizeConnectionRecord(value);
    return clean ? [clean] : [];
  });
}

const records = readRecords(file);
const summary = summarizeConnectionRecords(records);
const report = { file, readAt: new Date().toISOString(), ...summary };

mkdirSync(OUT, { recursive: true });
const outPath = resolve(OUT, "report.json");
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

if (asJson) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else if (records.length === 0) {
  logger.info(`No connection records in ${file}. Open the app, let it connect, then run this again.`);
  logger.info(`Wrote ${outPath}.`);
} else {
  logger.info(`Records: ${summary.total} from ${file}`);
  logger.info(
    `Results: online ${summary.byResult.online ?? 0}, failed ${summary.byResult.failed ?? 0}, interrupted ${summary.byResult.interrupted ?? 0}`,
  );
  logger.info("By trigger:");
  for (const [trigger, count] of Object.entries(summary.byTrigger).sort((a, b) => b[1] - a[1]))
    logger.info(`  ${trigger.padEnd(18)} ${count}`);
  logger.info(
    `Time to usable: p50 ${summary.timeToUsableMs.p50} ms, p90 ${summary.timeToUsableMs.p90} ms (n=${summary.timeToUsableMs.count})`,
  );
  for (const [stage, stats] of Object.entries(summary.stages)) {
    if (stats.count === 0) continue;
    logger.info(`  ${stage.padEnd(14)} n=${stats.count} p50 ${stats.p50} ms p90 ${stats.p90} ms`);
  }
  const relayShare = summary.relayShare === null ? "-" : `${Math.round(summary.relayShare * 100)}% of known ICE paths`;
  logger.info(`Relay share: ${relayShare}`);
  logger.info(`Fresh retry in ${summary.freshRetryCount} records; rescued ${summary.rescuedCount}.`);
  logger.info(`Workspace blocked in ${summary.blockedCount} records; cached content shown in ${summary.cachedCount}.`);
  logger.info(`Wrote ${outPath}.`);
}
