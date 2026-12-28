import {
  MOBILE_CONNECTION_METRICS_LIMIT,
  type MobileConnectionReport,
  type MobileConnectionSample,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { ConnectionLogRecord } from "@pokebots/team-client/connection-log";

type Reason = MobileConnectionSample["reason"];

/** Map known errors before recovery wraps them. Never copy an error or a reference to a report. */
export function connectionFailureReason(error: unknown): Reason {
  if (!(error instanceof Error)) return "failed";
  if ("reference" in error && error.reference === "network/moved") return "network_change";
  switch (error.message) {
    case sourceText("error.remote.hostBusy"):
      return "host_busy";
    case sourceText("error.remote.hostOffline"):
    case sourceText("error.remote.desktopOffline"):
      return "host_offline";
    case sourceText("error.remote.signalClosed"):
    case sourceText("error.remote.signalOffline"):
      return "signal_closed";
    case sourceText("error.remote.iceDisconnected"):
    case sourceText("error.remote.iceFailed"):
      return "ice_failed";
    case sourceText("error.remote.desktopRequestTimeout"):
    case sourceText("error.remote.directoryTimeout"):
      return "request_timeout";
    default:
      return "failed";
  }
}

/** One in-memory buffer per mounted owner membership. Never retry a possibly accepted batch. */
export function connectionMetrics(device: MobileConnectionReport["device"]) {
  let samples: MobileConnectionSample[] = [];
  let sending = false;
  return {
    record(
      record: ConnectionLogRecord,
      stage: MobileConnectionSample["stage"],
      reason: Reason,
      foregroundReturn: boolean,
    ) {
      samples.push({
        result: record.result,
        stage,
        reason,
        foregroundReturn,
        durationMs: Math.max(0, record.durationMs),
        attempt: record.attempt,
        cached: record.cached,
        blocked: record.blocked,
        endedAtMs: Date.parse(record.at),
      });
      if (samples.length > MOBILE_CONNECTION_METRICS_LIMIT) samples.shift();
    },
    async flush(send: (report: MobileConnectionReport) => Promise<void>) {
      if (sending || !samples.length) return;
      const batch = samples;
      samples = [];
      sending = true;
      try {
        await send({ device, samples: batch });
      } catch {
        // Diagnostics must never fail a connection or start another recovery.
      } finally {
        sending = false;
      }
    },
  };
}
