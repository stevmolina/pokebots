// The Device pane: the live screen of a device that a server runs, such as a booted iOS simulator.
// The renderer asks main for a server's devices and for a view of one. Main serves this computer's
// devices itself and a joined server's through `device-view-v1`.
import type { DeviceSummary, DeviceViewConfig, DeviceViewInput } from "./team-protocol/device-view-v1";

export type { DeviceSummary, DeviceViewConfig, DeviceViewInput };

export interface DeviceListResult {
  /** False when the server cannot show devices, such as a computer with no simulator and no Limrun sign-in. */
  available: boolean;
  devices: DeviceSummary[];
}

export interface DeviceViewStartInput {
  deviceId: string;
}

/**
 * What main sends the window that started a view. A frame is one JPEG; draw it at its own pixels.
 * `stopped` ends the view.
 */
export type DeviceViewEvent =
  | { type: "frame"; deviceId: string; image: Uint8Array }
  | ({ type: "config"; deviceId: string } & DeviceViewConfig)
  | { type: "stopped"; deviceId: string; reason: string };
