import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { ShiplyDevice, ShiplySession } from "@pokebots/contracts/team-protocol/shiply-v1";
import type { AppFormat, MobileTextKey, MobileTranslate } from "@pokebots/i18n/mobile";

/** True when the host answers that the thing does not exist for this member. */
export function isShiplyNotFound(error: unknown): boolean {
  if (!isDynamicRecord(error) || !isString(error.reference)) return false;
  return error.reference === "http/404" || error.reference === "http/403";
}

export function shiplyMoney(cents: number, t: MobileTranslate, format: AppFormat): string {
  return cents === 0 ? t("mobile.shiply.zeroCost") : format.currencyUsd(cents / 100);
}

/** "Free", or what the session costs so far against the most it can cost. */
export function shiplySessionCost(session: ShiplySession, t: MobileTranslate, format: AppFormat): string {
  if (session.free) return t("mobile.shiply.free");
  return t("mobile.shiply.cost", {
    cost: format.currencyUsd(session.actualCents / 100),
    max: format.currencyUsd(session.maxCents / 100),
  });
}

const KINDS: Record<string, MobileTextKey> = {
  browser: "mobile.shiply.kind.browser",
  container: "mobile.shiply.kind.browser",
  phone: "mobile.shiply.kind.phone",
  iphone: "mobile.shiply.kind.phone",
  tablet: "mobile.shiply.kind.tablet",
  ipad: "mobile.shiply.kind.tablet",
  watch: "mobile.shiply.kind.watch",
  computer: "mobile.shiply.kind.computer",
  mac: "mobile.shiply.kind.computer",
  desktop: "mobile.shiply.kind.computer",
};

/** The kind of a device in words, with its model, browser or computer when the host names one. */
export function shiplyDeviceDetail(
  device: Pick<ShiplyDevice, "kind" | "model" | "browser" | "computer">,
  t: MobileTranslate,
): string {
  const key = KINDS[device.kind.toLowerCase()];
  const parts = [key ? t(key) : device.kind, device.model ?? device.browser, device.computer];
  return parts.filter((part, index) => part && parts.indexOf(part) === index).join(" · ");
}

export const SHIPLY_AVAILABILITY_TEXT: Record<ShiplyDevice["availability"], MobileTextKey> = {
  available: "mobile.shiply.availability.available",
  busy: "mobile.shiply.availability.busy",
  offline: "mobile.shiply.availability.offline",
  off: "mobile.shiply.availability.off",
  disconnected: "mobile.shiply.availability.disconnected",
};

export function isShiplySessionOver(session: ShiplySession | undefined): boolean {
  return session?.state === "ended" || session?.state === "failed";
}

const SESSION_STATE_TEXT: Record<ShiplySession["state"], MobileTextKey> = {
  starting: "mobile.shiply.state.starting",
  ready: "mobile.shiply.state.ready",
  stopping: "mobile.shiply.state.stopping",
  ended: "mobile.shiply.state.ended",
  failed: "mobile.shiply.state.failed",
};

export const SHIPLY_CONTROL_TEXT: Record<ShiplySession["control"], MobileTextKey> = {
  agent: "mobile.shiply.control.agent",
  you: "mobile.shiply.control.you",
  person: "mobile.shiply.control.person",
};

/** How a session is now, or how it ended. */
export function shiplySessionState(session: ShiplySession): MobileTextKey {
  if (session.state === "ended") {
    switch (session.endReason) {
      case "released":
        return "mobile.shiply.end.released";
      case "idle":
        return "mobile.shiply.end.idle";
      case "expired":
        return "mobile.shiply.end.expired";
      case "cancelled":
        return "mobile.shiply.end.cancelled";
      case "failed":
        return "mobile.shiply.state.failed";
      default:
        return "mobile.shiply.state.ended";
    }
  }
  return SESSION_STATE_TEXT[session.state];
}
