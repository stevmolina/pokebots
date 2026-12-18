import type { ServerResponse } from "node:http";
import {
  formatHandlerMsHeader,
  formatServerTimingHeader,
  HANDLER_MS_HEADER,
  SERVER_TIMING_HEADER,
} from "@pokebots/team-client/slow-call-timing";

interface ResponseTimingEntry {
  startedAt: number;
  resBytes: number | null;
}

const responseTimings = new WeakMap<ServerResponse, ResponseTimingEntry>();

/** Starts tracking execution duration for a Team API HTTP response. */
export function startHttpResponseTiming(response: ServerResponse, startedAt = performance.now()): void {
  responseTimings.set(response, { startedAt, resBytes: null });
}

/** Records response byte count and writes `Server-Timing` headers before `writeHead`. */
export function stampHttpResponseTiming(response: ServerResponse, resBytes?: number | null): void {
  const entry = responseTimings.get(response);
  if (!entry) return;
  if (typeof resBytes === "number" && Number.isFinite(resBytes) && resBytes >= 0) {
    entry.resBytes = Math.round(resBytes);
  }
  if (response.headersSent) return;
  const handlerMs = Math.max(0, performance.now() - entry.startedAt);
  response.setHeader(SERVER_TIMING_HEADER, formatServerTimingHeader(handlerMs));
  response.setHeader(HANDLER_MS_HEADER, formatHandlerMsHeader(handlerMs));
}

/** Reads the tracked start timestamp and recorded response byte size for a response. */
export function readHttpResponseTiming(response: ServerResponse): ResponseTimingEntry | undefined {
  return responseTimings.get(response);
}
