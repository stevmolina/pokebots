import type { ConnectionLogRecord } from "@pokebots/team-client/connection-log";
import { appPort } from "../../app-port";

/** Send one safe record to main, which appends it to `logs/remote/connections.ndjson`. Never throws. */
export function recordDesktopConnection(record: ConnectionLogRecord): void {
  try {
    void appPort()
      .recordConnectionLog(record)
      .catch(() => undefined);
  } catch {
    // Diagnostics never break a connection.
  }
}
