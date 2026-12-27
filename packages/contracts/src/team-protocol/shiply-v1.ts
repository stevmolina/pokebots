// Optional shiply-v1 wire contract: the Shiply devices of one member (https://devices.mcpbox.dev).
//
// What it grants: each member links their own Shiply account to the server, and then lists, books,
// watches, controls and stops their own devices from the clients of the server. The host holds the
// Shiply tokens and calls Shiply. No route returns a token, and no route reads the link of another
// member: the host takes the member from the Team session, never from the body. Only the owner of
// the host can offer the devices of the host computer (`hostOffer`).
//
// All routes are POST with a JSON body. A route fails with `{ error, code? }` and status 400 or more.
// A change to a session, a device or the link sends the event `shiply-changed` (no data) to the
// connections of that member that have this capability. Read the lists again when it arrives.
//
// A client that shows a live device:
// - `frame` polls the newest picture. Send the last `etag`; `unchanged: true` means keep the picture.
// - `control` with `take`, then `beat` each 4 seconds, `input`, then `resume`. Control ends
//   12 seconds after the last `beat`. `holder` is one random UUID for each view.
// - `replay` reads the video in chunks. Start at offset 0 and add the bytes of each chunk until `done`.
//
// Paid devices: `start` answers `approval_required` with a `request`. A person calls `approve` with
// its `requestId` and the `maxCents` that they saw. The host approves at Shiply and starts the
// device. The approval token stays in the host. No agent tool can approve.

import { type DynamicRecord, isDynamicRecord, isString } from "../runtime-values";
import { type AdminDecoder, adminRoute, type OptionalRouteCodec } from "./admin-wire";

export const SHIPLY_CAPABILITY = "shiply-v1";

export const SHIPLY_ROUTES = {
  status: "/v1/shiply/status",
  linkStart: "/v1/shiply/link/start",
  linkCancel: "/v1/shiply/link/cancel",
  unlink: "/v1/shiply/unlink",
  setHostOffer: "/v1/shiply/host-offer",
  devices: "/v1/shiply/devices",
  route: "/v1/shiply/route",
  start: "/v1/shiply/start",
  approve: "/v1/shiply/approve",
  request: "/v1/shiply/request",
  sessions: "/v1/shiply/sessions",
  session: "/v1/shiply/session",
  frame: "/v1/shiply/frame",
  control: "/v1/shiply/control",
  stop: "/v1/shiply/stop",
  replay: "/v1/shiply/replay",
} as const;

export const SHIPLY_MAX_DEVICES = 200;
export const SHIPLY_MAX_SESSIONS = 100;
export const SHIPLY_MAX_GOAL = 512;
export const SHIPLY_MAX_TEXT_INPUT = 2_000;
/** The base64 text of one frame. A JSON frame of the tunnel is at most 2 MiB. */
export const SHIPLY_MAX_FRAME_BASE64 = 1_500_000;
/** The raw bytes of one replay chunk. */
export const SHIPLY_REPLAY_CHUNK_BYTES = 768 * 1024;
export const SHIPLY_MAX_REPLAY_BYTES = 128 * 1024 * 1024;

export type ShiplyChangedEvent = { type: "shiply-changed" };

/** The Shiply event in `value`, or null for any other event. */
export function shiplyEvent(value: unknown): ShiplyChangedEvent | null {
  if (!isDynamicRecord(value) || value.type !== "shiply-changed") return null;
  return { type: "shiply-changed" };
}

export const SHIPLY_LINK_STATES = ["unlinked", "linking", "linked", "reconnect", "offline"] as const;
export type ShiplyLinkState = (typeof SHIPLY_LINK_STATES)[number];

/**
 * The link of the member who asks. `reconnect`: Shiply refused the link; the person links again.
 * `offline`: Shiply cannot be reached; the link stays. Show `reason` as it is.
 */
export type ShiplyStatus = {
  state: ShiplyLinkState;
  /** This host can request included devices with the member’s Pokebots account. */
  included?: boolean;
  email: string | null;
  name: string | null;
  /** `linking` only: the person compares this code on the Shiply page. */
  userCode: string | null;
  /** `linking` only: the Shiply page to open. */
  verificationUrl: string | null;
  /** `linking` only: when the code ends, in milliseconds since 1970. */
  expiresAt: number | null;
  reason: string | null;
  /**
   * "Offer this computer's devices". Null for a person who is not the owner of the host.
   * `supported`: the host can show simulators. `connected`: Shiply accepted the last poll.
   */
  hostOffer: { supported: boolean; enabled: boolean; connected: boolean } | null;
};

export const SHIPLY_AVAILABILITY = ["available", "busy", "offline", "off", "disconnected"] as const;
export type ShiplyAvailability = (typeof SHIPLY_AVAILABILITY)[number];

/**
 * Where a device runs. `local`: the host computer itself (its Device pane). `host`: another linked
 * computer, named in `computer`. `linux`: the Shiply Linux runner. `cloud`: a provider.
 * A client shows "This computer" for `local` only when the server is its own computer.
 */
export const SHIPLY_WHERE = ["local", "host", "linux", "cloud"] as const;
export type ShiplyWhere = (typeof SHIPLY_WHERE)[number];

export type ShiplyDevice = {
  /** `local:<udid>` for a device of the host computer, else the Shiply id. Send it as `device`. */
  id: string;
  /** The id at Shiply. Null: the device is only in the Device pane of the host and cannot be booked. */
  shiplyId: string | null;
  name: string;
  where: ShiplyWhere;
  computer: string | null;
  os: string;
  kind: string;
  model: string | null;
  browser: string | null;
  provider: string | null;
  availability: ShiplyAvailability;
  note: string | null;
  free: boolean;
  estimatedCents: number;
  maxCents: number;
  capabilities: string[];
};

export const SHIPLY_CONNECTION_STATES = ["connected", "missing", "expired", "off", "unreachable"] as const;

export type ShiplyConnection = {
  provider: string;
  name: string;
  state: (typeof SHIPLY_CONNECTION_STATES)[number];
  message: string | null;
  url: string | null;
};

/** The spending limits. They are set in Shiply Studio only. */
export type ShiplyPolicy = {
  stopped: boolean;
  paid: boolean;
  dailyLimitCents: number;
  monthlyLimitCents: number;
  spentTodayCents: number;
  spentMonthCents: number;
};

export type ShiplyIncludedUsage = {
  remainingCents: number;
  remainingStarts: number;
  resetAt: number;
  dailyResetAt: number;
  maxMinutes: number;
};

/** A member without either personal or included access gets only the host computer’s devices. */
export type ShiplyDeviceList = {
  devices: ShiplyDevice[];
  connections: ShiplyConnection[];
  policy: ShiplyPolicy | null;
  usage?: ShiplyIncludedUsage;
  includedIssue?: string;
};

export const SHIPLY_PLATFORMS = ["web", "ios", "ipados", "watchos", "android", "macos", "linux"] as const;
export type ShiplyPlatform = (typeof SHIPLY_PLATFORMS)[number];

export type ShiplyRouteInput = {
  goal: string;
  platform?: ShiplyPlatform;
  device?: string;
  /** 1 to 120. */
  minutes?: number;
};

export type ShiplyApproval = { estimatedCents: number; maxCents: number; provider: string; minutes: number };

export type ShiplyOffer = { device: ShiplyDevice; quoteId: string | null };

/** The preview of the Auto choice. It books nothing. */
export type ShiplyRoute = {
  needs: { platforms: string[]; native: boolean; why: string };
  stages: { platform: string; native: boolean; why: string }[];
  choice: ShiplyOffer | null;
  alternatives: ShiplyOffer[];
  reason: string;
  approval: ShiplyApproval | null;
};

export type ShiplyStartInput = ShiplyRouteInput & {
  /** The same key never books twice. Make one for each press of Start. */
  key: string;
  /** The chat that asked. */
  threadId?: string;
};

export type ShiplySessionDevice = {
  id: string;
  name: string;
  where: ShiplyWhere;
  computer: string | null;
  os: string;
  kind: string;
  model: string | null;
  browser: string | null;
};

export const SHIPLY_SESSION_STATES = ["starting", "ready", "stopping", "ended", "failed"] as const;
export type ShiplySessionState = (typeof SHIPLY_SESSION_STATES)[number];
export const SHIPLY_CONTROL_HOLDERS = ["agent", "you", "person"] as const;
export type ShiplyControlHolder = (typeof SHIPLY_CONTROL_HOLDERS)[number];
export const SHIPLY_REPLAY_STATES = ["recording", "saving", "ready", "none"] as const;

export type ShiplySession = {
  task: string;
  lease: string;
  goal: string;
  device: ShiplySessionDevice;
  state: ShiplySessionState;
  reason: string;
  startedAt: number;
  until: number;
  endedAt: number | null;
  free: boolean;
  estimatedCents: number;
  maxCents: number;
  actualCents: number;
  capabilities: string[];
  control: ShiplyControlHolder;
  replay: { state: (typeof SHIPLY_REPLAY_STATES)[number]; id: string | null; mime: string | null };
  /** `released`, `idle`, `expired`, `failed`, `cancelled`, or null. */
  endReason: string | null;
  viewerUrl: string | null;
};

export const SHIPLY_REQUEST_STATES = ["pending", "starting", "started", "expired", "failed"] as const;

/** A paid device that waits for a person. The host keeps it for 30 minutes and forgets it at restart. */
export type ShiplyRequest = {
  requestId: string;
  goal: string;
  reason: string;
  device: ShiplySessionDevice;
  approval: ShiplyApproval;
  state: (typeof SHIPLY_REQUEST_STATES)[number];
  /** Set when `state` is `started`. */
  session: ShiplySessionRef | null;
  createdAt: number;
};

export type ShiplyStartResult = (
  | { state: "ready"; session: ShiplySession; reason: string }
  | { state: "approval_required"; request: ShiplyRequest }
  | { state: "unavailable"; reason: string; action: string | null; code?: string }
) & { usage?: ShiplyIncludedUsage };

export type ShiplyApproveInput = { requestId: string; maxCents: number };
export type ShiplyRequestInput = { requestId: string };
export type ShiplySessionRef = { task: string; lease: string };
export type ShiplySessionsInput = { limit?: number };
/** `requests` holds the requests that wait for a person. */
export type ShiplySessionList = { sessions: ShiplySession[]; requests: ShiplyRequest[] };
export type ShiplyFrameInput = ShiplySessionRef & { etag?: string };
export type ShiplyFrame = { mime: "image/jpeg" | "image/png"; data: string; etag: string };
/** `frame` null and `unchanged` false: there is no picture yet. */
export type ShiplyFrameResult = { frame: ShiplyFrame | null; unchanged: boolean };

/** Coordinates are fractions of the screen, 0,0 at the top left. */
export type ShiplyInputAction =
  | { type: "tap"; x: number; y: number }
  | { type: "drag"; x: number; y: number; endX: number; endY: number; duration: number }
  | { type: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number; x: number; y: number }
  | { type: "type"; text: string }
  /** `key` is a lower-case name such as `enter`, `backspace`, `tab`, `escape`, `left`, or one letter. */
  | { type: "press-key"; key: string; modifier?: "command" | "shift" };

export type ShiplyControlInput = ShiplySessionRef & { holder: string } & (
    | { op: "take" | "beat" | "resume" }
    | { op: "input"; action: ShiplyInputAction }
  );
export type ShiplyControlResult = { control: ShiplyControlHolder };
export type ShiplyStopResult = { session: ShiplySession };
export type ShiplyReplayInput = ShiplySessionRef & { offset: number };
export type ShiplyReplayChunk = { mime: string; size: number; offset: number; data: string; done: boolean };
export type ShiplyHostOfferInput = { enabled: boolean };

// ---- decoders ------------------------------------------------------------------------------------
// Each decoder builds a new value from the fields that it names, so an unknown field, such as a
// token, does not pass.

type Raw = DynamicRecord;

function invalid(): never {
  throw new Error("Invalid Shiply data.");
}
function object(value: unknown): Raw {
  return isDynamicRecord(value) ? value : invalid();
}
function text(value: unknown, maximum: number): string {
  return isString(value) && value.length <= maximum ? value : invalid();
}
function id(value: unknown, maximum = 200): string {
  const result = text(value, maximum);
  return result.length > 0 ? result : invalid();
}
function maybeText(value: unknown, maximum: number): string | null {
  return value === null || value === undefined ? null : text(value, maximum);
}
function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid();
}
function amount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : invalid();
}
function integer(value: unknown, minimum: number, maximum: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : invalid();
}
function fraction(value: unknown): number {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : invalid();
}
function choice<const T extends string>(value: unknown, choices: readonly T[]): T {
  return choices.find((candidate) => candidate === value) ?? invalid();
}
function array<T>(value: unknown, maximum: number, decode: (item: unknown) => T): T[] {
  return Array.isArray(value) && value.length <= maximum ? value.map(decode) : invalid();
}
function maybe<T>(value: unknown, decode: (item: unknown) => T): T | null {
  return value === null || value === undefined ? null : decode(value);
}
/** An https link. A loopback http link is for development with a local Shiply. */
function link(value: unknown): string | null {
  const url = maybeText(value, 2_048);
  return url === null || /^https:\/\//u.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)[:/]/u.test(url)
    ? url
    : invalid();
}
const capabilityList = (value: unknown): string[] => array(value, 32, (item) => text(item, 32));

export function decodeShiplyStatus(value: unknown): ShiplyStatus {
  const raw = object(value);
  return {
    state: choice(raw.state, SHIPLY_LINK_STATES),
    ...(raw.included === undefined ? {} : { included: flag(raw.included) }),
    email: maybeText(raw.email, 320),
    name: maybeText(raw.name, 200),
    userCode: maybeText(raw.userCode, 32),
    verificationUrl: link(raw.verificationUrl),
    expiresAt: maybe(raw.expiresAt, amount),
    reason: maybeText(raw.reason, 500),
    hostOffer: maybe(raw.hostOffer, (item) => {
      const offer = object(item);
      return { supported: flag(offer.supported), enabled: flag(offer.enabled), connected: flag(offer.connected) };
    }),
  };
}

export function decodeShiplyDevice(value: unknown): ShiplyDevice {
  const raw = object(value);
  return {
    id: id(raw.id),
    shiplyId: maybeText(raw.shiplyId, 200),
    name: text(raw.name, 200),
    where: choice(raw.where, SHIPLY_WHERE),
    computer: maybeText(raw.computer, 200),
    os: text(raw.os, 64),
    kind: text(raw.kind, 64),
    model: maybeText(raw.model, 100),
    browser: maybeText(raw.browser, 64),
    provider: maybeText(raw.provider, 64),
    availability: choice(raw.availability, SHIPLY_AVAILABILITY),
    note: maybeText(raw.note, 500),
    free: flag(raw.free),
    estimatedCents: amount(raw.estimatedCents),
    maxCents: amount(raw.maxCents),
    capabilities: capabilityList(raw.capabilities),
  };
}

export function decodeShiplyConnection(value: unknown): ShiplyConnection {
  const raw = object(value);
  return {
    provider: id(raw.provider, 64),
    name: text(raw.name, 100),
    state: choice(raw.state, SHIPLY_CONNECTION_STATES),
    message: maybeText(raw.message, 500),
    url: link(raw.url),
  };
}

export function decodeShiplyPolicy(value: unknown): ShiplyPolicy {
  const raw = object(value);
  return {
    stopped: flag(raw.stopped),
    paid: flag(raw.paid),
    dailyLimitCents: amount(raw.dailyLimitCents),
    monthlyLimitCents: amount(raw.monthlyLimitCents),
    spentTodayCents: amount(raw.spentTodayCents),
    spentMonthCents: amount(raw.spentMonthCents),
  };
}

export function decodeShiplyIncludedUsage(value: unknown): ShiplyIncludedUsage {
  const raw = object(value);
  return {
    remainingCents: amount(raw.remainingCents),
    remainingStarts: amount(raw.remainingStarts),
    resetAt: amount(raw.resetAt),
    dailyResetAt: amount(raw.dailyResetAt),
    maxMinutes: integer(raw.maxMinutes, 1, 120),
  };
}

export function decodeShiplyDeviceList(value: unknown): ShiplyDeviceList {
  const raw = object(value);
  return {
    devices: array(raw.devices, SHIPLY_MAX_DEVICES, decodeShiplyDevice),
    connections: array(raw.connections, 32, decodeShiplyConnection),
    policy: maybe(raw.policy, decodeShiplyPolicy),
    ...(raw.usage === undefined ? {} : { usage: decodeShiplyIncludedUsage(raw.usage) }),
    ...(raw.includedIssue === undefined ? {} : { includedIssue: text(raw.includedIssue, 500) }),
  };
}

export function decodeShiplyRouteInput(value: unknown): ShiplyRouteInput {
  const raw = object(value);
  return {
    goal: id(raw.goal, SHIPLY_MAX_GOAL),
    ...(raw.platform === undefined ? {} : { platform: choice(raw.platform, SHIPLY_PLATFORMS) }),
    ...(raw.device === undefined ? {} : { device: id(raw.device) }),
    ...(raw.minutes === undefined ? {} : { minutes: integer(raw.minutes, 1, 15) }),
  };
}

export function decodeShiplyStartInput(value: unknown): ShiplyStartInput {
  const raw = object(value);
  return {
    ...decodeShiplyRouteInput(raw),
    key: id(raw.key, 80),
    ...(raw.threadId === undefined ? {} : { threadId: id(raw.threadId, 128) }),
  };
}

export function decodeShiplyApproval(value: unknown): ShiplyApproval {
  const raw = object(value);
  return {
    estimatedCents: amount(raw.estimatedCents),
    maxCents: amount(raw.maxCents),
    provider: text(raw.provider, 64),
    minutes: amount(raw.minutes),
  };
}

function decodeOffer(value: unknown): ShiplyOffer {
  const raw = object(value);
  return { device: decodeShiplyDevice(raw.device), quoteId: maybeText(raw.quoteId, 200) };
}

export function decodeShiplyRoute(value: unknown): ShiplyRoute {
  const raw = object(value);
  const needs = object(raw.needs);
  return {
    needs: {
      platforms: array(needs.platforms, 16, (item) => text(item, 32)),
      native: flag(needs.native),
      why: text(needs.why, 500),
    },
    stages: array(raw.stages, 16, (item) => {
      const stage = object(item);
      return { platform: text(stage.platform, 32), native: flag(stage.native), why: text(stage.why, 500) };
    }),
    choice: maybe(raw.choice, decodeOffer),
    alternatives: array(raw.alternatives, SHIPLY_MAX_DEVICES, decodeOffer),
    reason: text(raw.reason, 500),
    approval: maybe(raw.approval, decodeShiplyApproval),
  };
}

export function decodeShiplySessionDevice(value: unknown): ShiplySessionDevice {
  const raw = object(value);
  return {
    id: id(raw.id),
    name: text(raw.name, 200),
    where: choice(raw.where, SHIPLY_WHERE),
    computer: maybeText(raw.computer, 200),
    os: text(raw.os, 64),
    kind: text(raw.kind, 64),
    model: maybeText(raw.model, 100),
    browser: maybeText(raw.browser, 64),
  };
}

export function decodeShiplySession(value: unknown): ShiplySession {
  const raw = object(value);
  const replay = object(raw.replay);
  return {
    task: id(raw.task, 64),
    lease: id(raw.lease, 64),
    goal: text(raw.goal, SHIPLY_MAX_GOAL),
    device: decodeShiplySessionDevice(raw.device),
    state: choice(raw.state, SHIPLY_SESSION_STATES),
    reason: text(raw.reason, 500),
    startedAt: amount(raw.startedAt),
    until: amount(raw.until),
    endedAt: maybe(raw.endedAt, amount),
    free: flag(raw.free),
    estimatedCents: amount(raw.estimatedCents),
    maxCents: amount(raw.maxCents),
    actualCents: amount(raw.actualCents),
    capabilities: capabilityList(raw.capabilities),
    control: choice(raw.control, SHIPLY_CONTROL_HOLDERS),
    replay: {
      state: choice(replay.state, SHIPLY_REPLAY_STATES),
      id: maybeText(replay.id, 200),
      mime: maybeText(replay.mime, 100),
    },
    endReason: maybeText(raw.endReason, 32),
    viewerUrl: link(raw.viewerUrl),
  };
}

export function decodeShiplySessionRef(value: unknown): ShiplySessionRef {
  const raw = object(value);
  return { task: id(raw.task, 64), lease: id(raw.lease, 64) };
}

export function decodeShiplyRequest(value: unknown): ShiplyRequest {
  const raw = object(value);
  return {
    requestId: id(raw.requestId, 64),
    goal: text(raw.goal, SHIPLY_MAX_GOAL),
    reason: text(raw.reason, 500),
    device: decodeShiplySessionDevice(raw.device),
    approval: decodeShiplyApproval(raw.approval),
    state: choice(raw.state, SHIPLY_REQUEST_STATES),
    session: maybe(raw.session, decodeShiplySessionRef),
    createdAt: amount(raw.createdAt),
  };
}

export function decodeShiplyStartResult(value: unknown): ShiplyStartResult {
  const raw = object(value);
  const usage = raw.usage === undefined ? {} : { usage: decodeShiplyIncludedUsage(raw.usage) };
  switch (raw.state) {
    case "ready":
      return { state: "ready", session: decodeShiplySession(raw.session), reason: text(raw.reason, 500), ...usage };
    case "approval_required":
      return { state: "approval_required", request: decodeShiplyRequest(raw.request) };
    case "unavailable":
      return {
        state: "unavailable",
        reason: text(raw.reason, 500),
        action: maybeText(raw.action, 500),
        ...(raw.code === undefined ? {} : { code: id(raw.code, 64) }),
        ...usage,
      };
    default:
      return invalid();
  }
}

export function decodeShiplyApproveInput(value: unknown): ShiplyApproveInput {
  const raw = object(value);
  return { requestId: id(raw.requestId, 64), maxCents: amount(raw.maxCents) };
}

export function decodeShiplyRequestInput(value: unknown): ShiplyRequestInput {
  return { requestId: id(object(value).requestId, 64) };
}

export function decodeShiplySessionsInput(value: unknown): ShiplySessionsInput {
  const raw = object(value);
  return raw.limit === undefined ? {} : { limit: integer(raw.limit, 1, 50) };
}

export function decodeShiplySessionList(value: unknown): ShiplySessionList {
  const raw = object(value);
  return {
    sessions: array(raw.sessions, SHIPLY_MAX_SESSIONS, decodeShiplySession),
    requests: array(raw.requests, SHIPLY_MAX_SESSIONS, decodeShiplyRequest),
  };
}

export function decodeShiplyFrameInput(value: unknown): ShiplyFrameInput {
  const raw = object(value);
  return { ...decodeShiplySessionRef(raw), ...(raw.etag === undefined ? {} : { etag: text(raw.etag, 200) }) };
}

export function decodeShiplyFrameResult(value: unknown): ShiplyFrameResult {
  const raw = object(value);
  return {
    frame: maybe(raw.frame, (item) => {
      const frame = object(item);
      return {
        mime: choice(frame.mime, ["image/jpeg", "image/png"]),
        data: text(frame.data, SHIPLY_MAX_FRAME_BASE64),
        etag: text(frame.etag, 200),
      };
    }),
    unchanged: flag(raw.unchanged),
  };
}

export function decodeShiplyInputAction(value: unknown): ShiplyInputAction {
  const raw = object(value);
  switch (raw.type) {
    case "tap":
      return { type: "tap", x: fraction(raw.x), y: fraction(raw.y) };
    case "drag":
      return {
        type: "drag",
        x: fraction(raw.x),
        y: fraction(raw.y),
        endX: fraction(raw.endX),
        endY: fraction(raw.endY),
        duration: integer(raw.duration, 50, 2_000),
      };
    case "scroll":
      return {
        type: "scroll",
        direction: choice(raw.direction, ["up", "down", "left", "right"]),
        amount: integer(raw.amount, 1, 5_000),
        x: fraction(raw.x),
        y: fraction(raw.y),
      };
    case "type":
      return { type: "type", text: id(raw.text, SHIPLY_MAX_TEXT_INPUT) };
    case "press-key": {
      const key = text(raw.key, 12);
      if (!/^[a-z0-9]{1,12}$/u.test(key)) invalid();
      return {
        type: "press-key",
        key,
        ...(raw.modifier === undefined ? {} : { modifier: choice(raw.modifier, ["command", "shift"]) }),
      };
    }
    default:
      return invalid();
  }
}

export function decodeShiplyControlInput(value: unknown): ShiplyControlInput {
  const raw = object(value);
  const base = { ...decodeShiplySessionRef(raw), holder: id(raw.holder, 64) };
  if (raw.op === "input") return { ...base, op: "input", action: decodeShiplyInputAction(raw.action) };
  return { ...base, op: choice(raw.op, ["take", "beat", "resume"]) };
}

export function decodeShiplyControlResult(value: unknown): ShiplyControlResult {
  return { control: choice(object(value).control, SHIPLY_CONTROL_HOLDERS) };
}

export function decodeShiplyStopResult(value: unknown): ShiplyStopResult {
  return { session: decodeShiplySession(object(value).session) };
}

export function decodeShiplyReplayInput(value: unknown): ShiplyReplayInput {
  const raw = object(value);
  return { ...decodeShiplySessionRef(raw), offset: integer(raw.offset, 0, SHIPLY_MAX_REPLAY_BYTES) };
}

export function decodeShiplyReplayChunk(value: unknown): ShiplyReplayChunk {
  const raw = object(value);
  return {
    mime: text(raw.mime, 100),
    size: integer(raw.size, 0, SHIPLY_MAX_REPLAY_BYTES),
    offset: integer(raw.offset, 0, SHIPLY_MAX_REPLAY_BYTES),
    data: text(raw.data, Math.ceil(SHIPLY_REPLAY_CHUNK_BYTES / 3) * 4),
    done: flag(raw.done),
  };
}

export function decodeShiplyHostOfferInput(value: unknown): ShiplyHostOfferInput {
  return { enabled: flag(object(value).enabled) };
}

const empty: AdminDecoder = (value) => {
  object(value);
  return {};
};

export const SHIPLY_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [SHIPLY_ROUTES.status, adminRoute(empty, decodeShiplyStatus)],
  [SHIPLY_ROUTES.linkStart, adminRoute(empty, decodeShiplyStatus)],
  [SHIPLY_ROUTES.linkCancel, adminRoute(empty, decodeShiplyStatus)],
  [SHIPLY_ROUTES.unlink, adminRoute(empty, decodeShiplyStatus)],
  [SHIPLY_ROUTES.setHostOffer, adminRoute(decodeShiplyHostOfferInput, decodeShiplyStatus)],
  [SHIPLY_ROUTES.devices, adminRoute(empty, decodeShiplyDeviceList)],
  [SHIPLY_ROUTES.route, adminRoute(decodeShiplyRouteInput, decodeShiplyRoute)],
  [SHIPLY_ROUTES.start, adminRoute(decodeShiplyStartInput, decodeShiplyStartResult)],
  [SHIPLY_ROUTES.approve, adminRoute(decodeShiplyApproveInput, decodeShiplyStartResult)],
  [SHIPLY_ROUTES.request, adminRoute(decodeShiplyRequestInput, decodeShiplyRequest)],
  [SHIPLY_ROUTES.sessions, adminRoute(decodeShiplySessionsInput, decodeShiplySessionList)],
  [SHIPLY_ROUTES.session, adminRoute(decodeShiplySessionRef, decodeShiplySession)],
  [SHIPLY_ROUTES.frame, adminRoute(decodeShiplyFrameInput, decodeShiplyFrameResult)],
  [SHIPLY_ROUTES.control, adminRoute(decodeShiplyControlInput, decodeShiplyControlResult)],
  [SHIPLY_ROUTES.stop, adminRoute(decodeShiplySessionRef, decodeShiplyStopResult)],
  [SHIPLY_ROUTES.replay, adminRoute(decodeShiplyReplayInput, decodeShiplyReplayChunk)],
]);
