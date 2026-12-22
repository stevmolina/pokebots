import type { ConversationMessage } from "./ipc-conversation-messages";

export const DEVICE_SESSION_ITEM_TYPE_PREFIX = "device-session:";
const REQUEST_MARK = "request.";

/**
 * The inline card of a Shiply device. `session` is a booked device; `request` is a paid device that
 * a person must approve first. The item type holds ids only. The card reads the data with the
 * `shiply-v1` routes, which answer only the member who owns it: another member gets "not found".
 */
export type DeviceSessionEvent =
  | { kind: "session"; task: string; lease: string }
  | { kind: "request"; requestId: string };

/** A task, lease or request id. It has no dot, and both ids of a session fit the 128 characters. */
function isDeviceSessionId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,48}$/u.test(value);
}

export function deviceSessionItemType(event: DeviceSessionEvent): string {
  const ids = event.kind === "session" ? [event.task, event.lease] : [event.requestId];
  if (!ids.every(isDeviceSessionId)) throw new Error("A valid device session id is required.");
  return `${DEVICE_SESSION_ITEM_TYPE_PREFIX}${event.kind === "session" ? "" : REQUEST_MARK}${ids.join(".")}`;
}

export function parseDeviceSessionItemType(itemType: string | undefined): DeviceSessionEvent | null {
  if (!itemType?.startsWith(DEVICE_SESSION_ITEM_TYPE_PREFIX)) return null;
  const rest = itemType.slice(DEVICE_SESSION_ITEM_TYPE_PREFIX.length);
  if (rest.startsWith(REQUEST_MARK)) {
    const requestId = rest.slice(REQUEST_MARK.length);
    return isDeviceSessionId(requestId) ? { kind: "request", requestId } : null;
  }
  const [task = "", lease = "", extra] = rest.split(".");
  return extra === undefined && isDeviceSessionId(task) && isDeviceSessionId(lease)
    ? { kind: "session", task, lease }
    : null;
}

export function deviceSessionEvent(message: ConversationMessage): DeviceSessionEvent | null {
  if (message.author !== "system" || message.source !== "system" || message.status !== "completed") return null;
  return parseDeviceSessionItemType(message.itemType);
}
