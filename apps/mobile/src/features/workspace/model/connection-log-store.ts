import {
  CONNECTION_LOG_LIMIT,
  type ConnectionLogRecord,
  createConnectionLogBuffer,
  summarizeConnectionRecords,
} from "@pokebots/team-client/connection-log";
import { Directory, File, Paths } from "expo-file-system";

const buffer = createConnectionLogBuffer(CONNECTION_LOG_LIMIT);
let restored = false;
let writeQueued: Promise<void> = Promise.resolve();

function logFile(): File {
  const folder = new Directory(Paths.document, "connection-log");
  if (!folder.exists) folder.create({ intermediates: true });
  return new File(folder, "connections.json");
}

function restore(): void {
  if (restored) return;
  restored = true;
  try {
    const file = logFile();
    if (file.exists) {
      const parsed = JSON.parse(file.textSync());
      if (Array.isArray(parsed)) buffer.restore(parsed);
    }
  } catch {
    // A damaged file costs only old records.
  }
}

/** Keep one record in the on-device ring buffer and persist it. Never throws. */
export function recordMobileConnection(record: ConnectionLogRecord): void {
  try {
    restore();
    buffer.push(record);
    const snapshot = JSON.stringify(buffer.list());
    writeQueued = writeQueued
      .then(async () => {
        await logFile().write(snapshot);
      })
      .catch(() => undefined);
  } catch {
    // Diagnostics never break a connection.
  }
}

/** The saved records and their summary, for the support log screen and for export. */
export function mobileConnectionLog(): { records: ConnectionLogRecord[]; summaryText: string } {
  restore();
  const records = buffer.list();
  const summary = summarizeConnectionRecords(records);
  const relayShare = summary.relayShare === null ? "-" : `${Math.round(summary.relayShare * 100)}%`;
  const summaryText = [
    `connections: ${summary.total} (online ${summary.byResult.online ?? 0}, failed ${summary.byResult.failed ?? 0}, interrupted ${summary.byResult.interrupted ?? 0})`,
    `time to usable: p50 ${summary.timeToUsableMs.p50} ms, p90 ${summary.timeToUsableMs.p90} ms`,
    `relay share: ${relayShare}, blocked ${summary.blockedCount}, cached ${summary.cachedCount}, fresh ${summary.freshRetryCount}, rescued ${summary.rescuedCount}`,
    ...records.slice(-20).map((record) => {
      const stages = (["account", "signal", "ice", "auth", "reads"] as const).flatMap((stage) => {
        const ms = record.stagesMs[stage];
        return ms === undefined ? [] : [`${stage} ${ms}`];
      });
      const fresh = record.freshRetry ? (record.rescued ? " fresh rescued" : " fresh") : "";
      return `${record.at} ${record.trigger} ${record.result} ${record.durationMs}ms attempt ${record.attempt} peer ${record.peer ?? "time"}${stages.length ? ` stages ${stages.join(" ")}` : ""}${fresh}${record.errorCode ? ` [${record.errorCode}]` : ""}`;
    }),
  ].join("\n");
  return { records, summaryText };
}
