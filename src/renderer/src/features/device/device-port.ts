import {
  type DeviceListResult,
  type DeviceViewEvent,
  type DeviceViewInput,
  LOCAL_SERVER_ID,
} from "@pokebots/contracts/ipc";
import { createSignal } from "solid-js";

/**
 * What the Device pane reaches: the devices of a server and one live view at a time. The desktop
 * sends these through preload; the web client sends them on its connection to the host.
 */
export interface DeviceCalls {
  list(serverId: string): Promise<DeviceListResult>;
  startView(serverId: string, deviceId: string): Promise<void>;
  stopView(): Promise<void>;
  sendInput(input: DeviceViewInput): Promise<void>;
  /** Returns the unsubscribe. */
  onViewEvent(listener: (event: DeviceViewEvent) => void): () => void;
}

/** Read on each call: tests and stories replace `window.openbot` per case. */
export function desktopDeviceCalls(): DeviceCalls {
  return {
    list: (serverId) => window.openbot.device.list(serverId),
    startView: (serverId, deviceId) => window.openbot.device.startView({ deviceId }, serverId),
    stopView: () => window.openbot.device.stopView(),
    sendInput: (input) => window.openbot.device.sendInput(input),
    onViewEvent: (listener) => window.openbot.device.onViewEvent(listener),
  };
}

const [localDevices, setLocalDevices] = createSignal(false);
let localDevicesAsked = false;

/**
 * Whether this computer can show devices. Main knows (a simulator, or a Limrun sign-in), so the
 * first read asks it once; the pane stays hidden until the answer comes.
 */
export function localDevicesAvailable(): boolean {
  if (!localDevicesAsked) {
    localDevicesAsked = true;
    void desktopDeviceCalls()
      .list(LOCAL_SERVER_ID)
      .then(
        (result) => setLocalDevices(result.available),
        () => undefined,
      );
  }
  return localDevices();
}
