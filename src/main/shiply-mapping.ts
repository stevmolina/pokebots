// Reads the answers of Shiply into the `shiply-v1` types. It clips long text, keeps only the fields
// that it names, and turns the devices of this computer into `local:` devices.

import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  decodeShiplyConnection,
  decodeShiplyDevice,
  decodeShiplyIncludedUsage,
  decodeShiplyPolicy,
  decodeShiplyRoute,
  decodeShiplySession,
  SHIPLY_AVAILABILITY,
  SHIPLY_MAX_DEVICES,
  type ShiplyConnection,
  type ShiplyDevice,
  type ShiplyOffer,
  type ShiplyPolicy,
  type ShiplyRoute,
  type ShiplySession,
  type ShiplyWhere,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { redactSecrets } from "@pokebots/logging";
import { shiplyFailure } from "./shiply-api";

export type ShiplyRecord = DynamicRecord;

export function badAnswer() {
  return shiplyFailure("BAD_ANSWER", sourceText("error.shiply.badAnswer"), 200);
}

export function record(value: unknown): ShiplyRecord {
  if (isDynamicRecord(value)) return value;
  throw badAnswer();
}

export function list(value: unknown): ShiplyRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

/** Text of Shiply for a person or an agent: clipped, with no secret in it. */
export function words(value: unknown, maximum = 500): string {
  return typeof value === "string" ? redactSecrets(value).slice(0, maximum) : "";
}

const optionalWords = (value: unknown, maximum = 500) => (typeof value === "string" ? words(value, maximum) : null);
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

function decoded<T>(decode: (value: unknown) => T, value: unknown): T {
  try {
    return decode(value);
  } catch {
    throw badAnswer();
  }
}

/** The id of a device of this computer at Shiply: `host:<hostId>:<udid>`. */
export function hostDeviceId(hostId: string, deviceId: string): string {
  return `host:${hostId}:${deviceId}`;
}

/** The `shiply-v1` id and place of a device that Shiply names. */
function placed(hostId: string, shiplyId: string, where: unknown): { id: string; where: ShiplyWhere } {
  const own = `host:${hostId}:`;
  if (shiplyId.startsWith(own)) return { id: `local:${shiplyId.slice(own.length)}`, where: "local" };
  return { id: shiplyId, where: where === "linux" || where === "host" ? where : "cloud" };
}

function computerName(value: unknown): string | null {
  if (isDynamicRecord(value)) return optionalWords(value.name, 200);
  if (typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value)) return null;
  return optionalWords(value, 200);
}

function shiplyDevice(hostId: string, value: unknown): ShiplyDevice {
  const raw = record(value);
  const shiplyId = words(raw.id, 200);
  const place = placed(hostId, shiplyId, raw.where);
  return decoded(decodeShiplyDevice, {
    ...place,
    shiplyId,
    name: words(raw.name, 200),
    computer: place.where === "host" ? computerName(raw.host) : null,
    os: words(raw.os, 64),
    kind: words(raw.kind, 64),
    model: optionalWords(raw.model, 100),
    browser: optionalWords(raw.browser, 64),
    provider: optionalWords(raw.provider, 64),
    availability: SHIPLY_AVAILABILITY.find((state) => state === raw.availability) ?? "offline",
    note: optionalWords(raw.note),
    free: raw.free === true,
    estimatedCents: number(raw.estimatedCents),
    maxCents: number(raw.maxCents),
    capabilities: (Array.isArray(raw.capabilities) ? raw.capabilities : []).slice(0, 32).map((item) => words(item, 32)),
  });
}

export function shiplyIncludedUsage(value: unknown) {
  return value == null ? {} : { usage: decoded(decodeShiplyIncludedUsage, value) };
}

export function shiplyDevices(hostId: string, value: unknown): ShiplyDevice[] {
  return list(value)
    .slice(0, SHIPLY_MAX_DEVICES)
    .map((item) => shiplyDevice(hostId, item));
}

export function shiplyConnections(value: unknown): ShiplyConnection[] {
  return list(value)
    .slice(0, 32)
    .map((raw) =>
      decoded(decodeShiplyConnection, {
        provider: words(raw.provider, 64),
        name: words(raw.name, 100),
        state: raw.state,
        message: optionalWords(raw.message),
        url: typeof raw.url === "string" && raw.url.startsWith("https://") ? raw.url.slice(0, 2_048) : null,
      }),
    );
}

export function shiplyPolicy(value: unknown): ShiplyPolicy | null {
  if (!isDynamicRecord(value)) return null;
  return decoded(decodeShiplyPolicy, {
    stopped: value.stopped === true,
    paid: value.paid === true,
    dailyLimitCents: number(value.dailyLimitCents),
    monthlyLimitCents: number(value.monthlyLimitCents),
    spentTodayCents: number(value.spentTodayCents),
    spentMonthCents: number(value.spentMonthCents),
  });
}

function offer(hostId: string, value: unknown): ShiplyOffer {
  const raw = record(value);
  return { device: shiplyDevice(hostId, raw), quoteId: optionalWords(raw.quoteId, 200) };
}

export function shiplyApproval(value: unknown) {
  if (!isDynamicRecord(value)) return null;
  return {
    estimatedCents: number(value.estimatedCents),
    maxCents: number(value.maxCents),
    provider: words(value.provider, 64),
    minutes: number(value.minutes),
  };
}

export function shiplyRoute(hostId: string, value: ShiplyRecord): ShiplyRoute {
  const needs = record(value.needs);
  return decoded(decodeShiplyRoute, {
    needs: {
      platforms: (Array.isArray(needs.platforms) ? needs.platforms : []).slice(0, 16).map((item) => words(item, 32)),
      native: needs.native === true,
      why: words(needs.why),
    },
    stages: list(value.stages)
      .slice(0, 16)
      .map((stage) => ({ platform: words(stage.platform, 32), native: stage.native === true, why: words(stage.why) })),
    choice: isDynamicRecord(value.choice) ? offer(hostId, value.choice) : null,
    alternatives: list(value.alternatives)
      .slice(0, SHIPLY_MAX_DEVICES)
      .map((item) => offer(hostId, item)),
    reason: words(value.reason),
    approval: shiplyApproval(value.approval),
  });
}

export function sessionDevice(hostId: string, value: unknown) {
  const raw = record(value);
  const place = placed(hostId, words(raw.id, 200), raw.where);
  return {
    ...place,
    name: words(raw.name, 200),
    computer: place.where === "host" ? computerName(raw.host) : null,
    os: words(raw.os, 64),
    kind: words(raw.kind, 64),
    model: optionalWords(raw.model, 100),
    browser: optionalWords(raw.browser, 64),
  };
}

export function shiplySession(hostId: string, value: unknown): ShiplySession {
  const raw = record(value);
  const replay = isDynamicRecord(raw.replay) ? raw.replay : {};
  return decoded(decodeShiplySession, {
    task: raw.task,
    lease: raw.lease,
    goal: words(raw.goal, 2_000),
    device: sessionDevice(hostId, raw.device),
    state: raw.state,
    reason: words(raw.reason),
    startedAt: number(raw.startedAt),
    until: number(raw.until),
    endedAt: typeof raw.endedAt === "number" ? raw.endedAt : null,
    free: raw.free === true,
    estimatedCents: number(raw.estimatedCents),
    maxCents: number(raw.maxCents),
    actualCents: number(raw.actualCents),
    capabilities: (Array.isArray(raw.capabilities) ? raw.capabilities : []).slice(0, 32).map((item) => words(item, 32)),
    control: raw.control ?? "agent",
    replay: { state: replay.state ?? "none", id: replay.id ?? null, mime: replay.mime ?? null },
    endReason: optionalWords(raw.endReason, 32),
    viewerUrl:
      typeof raw.viewerUrl === "string" && raw.viewerUrl.startsWith("https://") ? raw.viewerUrl.slice(0, 2_048) : null,
  });
}
