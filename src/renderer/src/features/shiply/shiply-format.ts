import type {
  ShiplyAvailability,
  ShiplyInputAction,
  ShiplySession,
  ShiplyWhere,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import type { AppTextKey } from "@pokebots/i18n";

/** `m:ss`, or `h:mm:ss` from one hour. */
export function elapsedLabel(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export const WHERE_KEY = {
  local: "shiply.where.thisComputer",
  host: "shiply.where.computer",
  linux: "shiply.where.linux",
  cloud: "shiply.where.cloud",
} as const satisfies Record<ShiplyWhere, AppTextKey>;

export const AVAILABILITY_KEY = {
  available: "shiply.availability.available",
  busy: "shiply.availability.busy",
  offline: "shiply.availability.offline",
  off: "shiply.availability.off",
  disconnected: "shiply.availability.disconnected",
} as const satisfies Record<ShiplyAvailability, AppTextKey>;

/** A session that still has a live screen or will have one. */
export function sessionRuns(session: ShiplySession): boolean {
  return session.state === "starting" || session.state === "ready" || session.state === "stopping";
}

/** How an ended session ended. `failed` sessions show their reason as well. */
export function endedKey(session: ShiplySession): AppTextKey {
  if (session.state === "failed" || session.endReason === "failed") return "shiply.ended.failed";
  if (session.endReason === "idle") return "shiply.ended.idle";
  if (session.endReason === "expired") return "shiply.ended.expired";
  if (session.endReason === "cancelled") return "shiply.ended.stopped";
  return "shiply.ended.finished";
}

export interface Point {
  x: number;
  y: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The point of a pointer as fractions of the screen. The picture is fitted inside `box` and keeps
 * its aspect, so bars can show at its sides. A point on a bar is outside: null, or the nearest edge
 * with `clamp`.
 */
export function screenPoint(
  client: { clientX: number; clientY: number },
  box: Box,
  natural: { width: number; height: number },
  clamp = false,
): Point | null {
  if (box.width <= 0 || box.height <= 0 || natural.width <= 0 || natural.height <= 0) return null;
  const scale = Math.min(box.width / natural.width, box.height / natural.height);
  const width = natural.width * scale;
  const height = natural.height * scale;
  const x = (client.clientX - box.left - (box.width - width) / 2) / width;
  const y = (client.clientY - box.top - (box.height - height) / 2) / height;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

/** A press that moved less than this, in fractions of the screen, is a tap. */
const TAP_DISTANCE = 0.015;

export function pointerAction(from: Point, to: Point, milliseconds: number): ShiplyInputAction {
  if (Math.hypot(to.x - from.x, to.y - from.y) < TAP_DISTANCE) return { type: "tap", x: from.x, y: from.y };
  return {
    type: "drag",
    x: from.x,
    y: from.y,
    endX: to.x,
    endY: to.y,
    duration: Math.min(2_000, Math.max(50, Math.round(milliseconds))),
  };
}

export function wheelAction(deltaX: number, deltaY: number, at: Point): ShiplyInputAction | null {
  const vertical = Math.abs(deltaY) >= Math.abs(deltaX);
  const delta = vertical ? deltaY : deltaX;
  const amount = Math.min(5_000, Math.round(Math.abs(delta)));
  if (amount < 1) return null;
  const direction = vertical ? (delta > 0 ? "down" : "up") : delta > 0 ? "right" : "left";
  return { type: "scroll", direction, amount, x: at.x, y: at.y };
}

const KEY_NAMES: Record<string, string> = {
  Enter: "enter",
  Backspace: "backspace",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/** Tab and Escape stay with the app, so the keyboard can leave the screen. */
export function keyAction(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): ShiplyInputAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const named = KEY_NAMES[event.key];
  if (named) return { type: "press-key", key: named };
  return event.key.length === 1 ? { type: "type", text: event.key } : null;
}

export function base64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
