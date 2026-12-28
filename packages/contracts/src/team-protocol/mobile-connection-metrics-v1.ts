// Frozen optional mobile-connection-metrics-v1. An owner's device reports only its own
// attempts to this host, after the workspace becomes usable. No free text or identifiers.
import { adminRoute, boolean, count, empty, fields, list, oneOf } from "./admin-wire";

export const MOBILE_CONNECTION_METRICS_CAPABILITY = "mobile-connection-metrics-v1";
export const MOBILE_CONNECTION_METRICS_ROUTES = { report: "/v1/mobile-connection-metrics" } as const;
export const MOBILE_CONNECTION_METRICS_LIMIT = 16;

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

export type MobileConnectionSample = {
  result: (typeof results)[number];
  stage: (typeof stages)[number];
  reason: (typeof reasons)[number];
  foregroundReturn: boolean;
  durationMs: number;
  attempt: number;
  cached: boolean;
  blocked: boolean;
  endedAtMs: number;
};

export type MobileConnectionReport = {
  device: (typeof devices)[number];
  samples: MobileConnectionSample[];
};

const sample = fields({
  result: oneOf(...results),
  stage: oneOf(...stages),
  reason: oneOf(...reasons),
  foregroundReturn: boolean,
  durationMs: count,
  attempt: count,
  cached: boolean,
  blocked: boolean,
  endedAtMs: count,
});

export const MOBILE_CONNECTION_METRICS_CODECS = new Map([
  [
    MOBILE_CONNECTION_METRICS_ROUTES.report,
    adminRoute(fields({ device: oneOf(...devices), samples: list(sample, MOBILE_CONNECTION_METRICS_LIMIT) }), empty),
  ],
]);
