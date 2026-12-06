import {
  CONNECTION_LOG_LIMIT,
  type ConnectionLogRecord,
  createConnectionLogBuffer,
} from "@pokebots/team-client/connection-log";

const KEY = "pokebots.connectionLog.v1";
const buffer = createConnectionLogBuffer(CONNECTION_LOG_LIMIT);
let restored = false;

function restore(): void {
  if (restored) return;
  restored = true;
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) buffer.restore(parsed);
  } catch {
    // A bad saved value costs only old records.
  }
}

/** Keep one record in the localStorage ring buffer. Never throws. */
export function recordWebConnection(record: ConnectionLogRecord): void {
  try {
    restore();
    buffer.push(record);
    localStorage.setItem(KEY, JSON.stringify(buffer.list()));
  } catch {
    // Diagnostics never break a connection.
  }
}
