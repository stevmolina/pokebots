// Optional mobile-connection-metrics-v2. An owner's phone reports the same attempt facts as v1,
// plus stage durations and a short connection hash. v1 stays frozen. No free text or raw ids.
import { isString } from "../runtime-values";
import { type AdminDecoder, adminRoute, boolean, count, empty, fields, list, oneOf } from "./admin-wire";
import type { MobileConnectionReport, MobileConnectionSample } from "./mobile-connection-metrics-v1";

export const MOBILE_CONNECTION_METRICS_V2_CAPABILITY = "mobile-connection-metrics-v2";
export const MOBILE_CONNECTION_METRICS_V2_ROUTES = {
  report: "/v1/mobile-connection-metrics/v2",
} as const;
export const MOBILE_CONNECTION_METRICS_V2_LIMIT = 16;

const devices = ["ipad", "iphone", "android", "other"] as const;
const results = ["online", "failed", "interrupted"] as const;
const stages = ["preferences", "connection", "compatibility", "agents", "reads"] as const;
const reasons = [
  "ready",
  "foreground_timeout",
  "resume_reset",
  "background",
  "transport_lost",
  "host_offline",
  "host_busy",
  "network_change",
  "signal_closed",
  "ice_failed",
  "request_timeout",
  "session_revoked",
  "failed",
] as const;

/** One hour. A longer stage is not a duration this report accepts. */
const STAGE_MS_LIMIT = 3_600_000;

const stageCount: AdminDecoder = (value) => {
  const decoded = count(value);
  if (typeof decoded !== "number" || decoded > STAGE_MS_LIMIT) throw new Error("Invalid admin count.");
  return decoded;
};

/** Eight lowercase hex characters, or the field stays absent. A raw connection id does not fit. */
const peerHash: AdminDecoder = (value) => {
  if (!isString(value) || !/^[a-f0-9]{8}$/.test(value)) throw new Error("Invalid admin value.");
  return value;
};

const stageMs = fields(
  {},
  { account: stageCount, signal: stageCount, ice: stageCount, auth: stageCount, reads: stageCount },
);

export type MobileConnectionStageMs = {
  account?: number;
  signal?: number;
  ice?: number;
  auth?: number;
  reads?: number;
};

export type MobileConnectionSampleV2 = MobileConnectionSample & {
  stagesMs?: MobileConnectionStageMs;
  /** Eight hex characters from SHA-256 of the Signal connection id. Absent when the attempt had none. */
  peer?: string;
  freshRetry?: boolean;
  rescued?: boolean;
};

export type MobileConnectionReportV2 = {
  device: MobileConnectionReport["device"];
  samples: MobileConnectionSampleV2[];
};

const sample = fields(
  {
    result: oneOf(...results),
    stage: oneOf(...stages),
    reason: oneOf(...reasons),
    foregroundReturn: boolean,
    durationMs: count,
    attempt: count,
    cached: boolean,
    blocked: boolean,
    endedAtMs: count,
  },
  {
    stagesMs: stageMs,
    peer: peerHash,
    freshRetry: boolean,
    rescued: boolean,
  },
);

export const MOBILE_CONNECTION_METRICS_V2_CODECS = new Map([
  [
    MOBILE_CONNECTION_METRICS_V2_ROUTES.report,
    adminRoute(
      fields({ device: oneOf(...devices), samples: list(sample, MOBILE_CONNECTION_METRICS_V2_LIMIT) }, {}),
      empty,
    ),
  ],
]);
