// What main answers for the Device pane: a server's devices and the events of a device view.

import type { DeviceListResult, DeviceViewEvent } from "@pokebots/contracts/ipc";
import { decodeRecord, requiredBoolean, requiredNumber, requiredString } from "@pokebots/contracts/ipc-decoding";
import { decodeDeviceList } from "@pokebots/contracts/team-protocol/device-view-v1";

export function decodeDeviceListFromMain(value: unknown): DeviceListResult {
  const record = decodeRecord(value, "device list");
  return { available: requiredBoolean(record, "available"), devices: decodeDeviceList(record).devices };
}

export function decodeDeviceViewEvent(value: unknown): DeviceViewEvent {
  const event = decodeRecord(value, "device view event");
  const deviceId = requiredString(event, "deviceId");
  switch (event.type) {
    case "frame":
      if (!(event.image instanceof Uint8Array)) throw new Error("Invalid image.");
      return { type: "frame", deviceId, image: event.image };
    case "config":
      return {
        type: "config",
        deviceId,
        width: requiredNumber(event, "width"),
        height: requiredNumber(event, "height"),
        orientation: requiredString(event, "orientation"),
      };
    case "stopped":
      return { type: "stopped", deviceId, reason: requiredString(event, "reason") };
    default:
      throw new Error("Invalid device view event type.");
  }
}
