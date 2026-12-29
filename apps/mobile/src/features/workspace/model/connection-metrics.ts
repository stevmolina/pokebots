import {
  MOBILE_CONNECTION_METRICS_LIMIT,
  type MobileConnectionReport,
  type MobileConnectionSample,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import type {
  MobileConnectionReportV2,
  MobileConnectionSampleV2,
  MobileConnectionStageMs,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v2";
import { sourceText } from "@pokebots/i18n/source";
import type { ConnectionLogRecord, ConnectionStage } from "@pokebots/team-client/connection-log";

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

const REPORT_STAGES = ["account", "signal", "ice", "auth", "reads"] as const;

export interface ConnectionReportFacts {
  stagesMs?: Partial<Record<ConnectionStage, number>>;
  peer?: string;
  freshRetry?: boolean;
  rescued?: boolean;
}

function reportStages(
  stages: Partial<Record<ConnectionStage, number>> | undefined,
): MobileConnectionStageMs | undefined {
  if (!stages) return undefined;
  const out: MobileConnectionStageMs = {};
  for (const stage of REPORT_STAGES) {
    const ms = stages[stage];
    if (ms !== undefined) out[stage] = ms;
  }
  return Object.keys(out).length ? out : undefined;
}

function v1Sample(sample: MobileConnectionSampleV2): MobileConnectionSample {
  return {
    result: sample.result,
    stage: sample.stage,
    reason: sample.reason,
    foregroundReturn: sample.foregroundReturn,
    durationMs: sample.durationMs,
    attempt: sample.attempt,
    cached: sample.cached,
    blocked: sample.blocked,
    endedAtMs: sample.endedAtMs,
  };
}

/** One in-memory buffer per mounted owner membership. Never retry a possibly accepted batch. */
export function connectionMetrics(device: MobileConnectionReport["device"]) {
  let samples: MobileConnectionSampleV2[] = [];
  let sending = false;
  return {
    record(
      record: ConnectionLogRecord,
      stage: MobileConnectionSample["stage"],
      reason: Reason,
      foregroundReturn: boolean,
      facts?: ConnectionReportFacts,
    ) {
      const stagesMs = reportStages(facts?.stagesMs);
      const peer = typeof facts?.peer === "string" && /^[a-f0-9]{8}$/.test(facts.peer) ? facts.peer : undefined;
      const freshRetry = facts?.freshRetry === true;
      const endedAtMs = Date.parse(record.at);
      samples.push({
        result: record.result,
        stage,
        reason,
        foregroundReturn,
        durationMs: Math.max(0, Math.min(3_600_000, Math.round(record.durationMs))),
        attempt: record.attempt,
        cached: record.cached,
        blocked: record.blocked,
        endedAtMs: Number.isFinite(endedAtMs) && endedAtMs >= 0 ? endedAtMs : 0,
        ...(stagesMs ? { stagesMs } : {}),
        ...(peer ? { peer } : {}),
        ...(freshRetry ? { freshRetry: true, rescued: facts?.rescued === true } : {}),
      });
      if (samples.length > MOBILE_CONNECTION_METRICS_LIMIT) samples.shift();
    },
    async flush(
      send: (report: MobileConnectionReport | MobileConnectionReportV2) => Promise<void>,
      version: "v1" | "v2" = "v1",
    ) {
      if (sending || !samples.length) return;
      const batch = samples;
      samples = [];
      sending = true;
      try {
        const projected = version === "v1" ? batch.map(v1Sample) : batch;
        await send({ device, samples: projected });
      } catch {
        // Diagnostics must never fail a connection or start another recovery.
      } finally {
        sending = false;
      }
    },
  };
}
