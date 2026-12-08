// The Device pane's endpoints. This computer serves its own devices; a joined server serves its own
// through `device-view-v1`, and a server without it answers that it cannot show devices.

import type { DeviceListResult } from "@pokebots/contracts/ipc";
import {
  DEVICE_VIEW_CAPABILITY,
  DEVICE_VIEW_ROUTES,
  decodeDeviceViewInputValue,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import { Effect } from "effect";
import type { WebContents } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { DeviceSource } from "../device-service";
import type { DeviceViewClient } from "../device-view-client";
import { decodeDeviceListFromHost } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { agentRequest } from "./agent-inputs";
import { eventHandler, eventPayloadHandler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { routeToServer } from "./route-to-server";
import { scopedQueryHandler } from "./scoped-handler";
import { isObject, requireString } from "./validation";

export interface DeviceIpcDependencies {
  devices: DeviceSource | null;
  remoteServers: Pick<RemoteServerManager, "supportsCapability" | "request">;
  deviceView: Pick<DeviceViewClient, "startLocal" | "startRemote" | "stop" | "sendInput">;
}

const UNAVAILABLE: DeviceListResult = { available: false, devices: [] };

export function deviceIpcHandlers({
  devices,
  remoteServers,
  deviceView,
}: DeviceIpcDependencies): Pick<IpcGroupHandlers, "device"> {
  // A window that closes cannot stop its view any more, so the view stops when the window goes.
  const owners = new WeakSet<WebContents>();
  const watchOwner = (owner: WebContents) => {
    if (owners.has(owner)) return;
    owners.add(owner);
    owner.once("destroyed", () => void runCauseEffect(deviceView.stop(owner.id)).catch(() => undefined));
  };
  const decodeStart = (value: unknown) => {
    if (!isObject(value)) throw new Error("The device view request is invalid.");
    return { deviceId: requireString(value.deviceId, "deviceId") };
  };
  return {
    device: {
      list: scopedQueryHandler({
        local: async () => {
          if (!devices?.available) return UNAVAILABLE;
          const list = devices.list().pipe(Effect.mapError((error) => ({ cause: new Error(error.message) })));
          return { available: true, devices: await runCauseEffect(list) };
        },
        remote: async (serverId) => {
          if (!remoteServers.supportsCapability(serverId, DEVICE_VIEW_CAPABILITY)) return UNAVAILABLE;
          return runCauseEffect(
            remoteServers.request(serverId, DEVICE_VIEW_ROUTES.list, decodeDeviceListFromHost, {
              method: "POST",
              body: {},
            }),
          );
        },
      }),
      startView: eventPayloadHandler(agentRequest(decodeStart), (event, { serverId, payload }) => {
        watchOwner(event.sender);
        return routeToServer(serverId, {
          local: () => runCauseEffect(deviceView.startLocal(payload.deviceId, event.sender.id)),
          remote: (target) => runCauseEffect(deviceView.startRemote(target, payload.deviceId, event.sender.id)),
        });
      }),
      stopView: eventHandler((event) => runCauseEffect(deviceView.stop(event.sender.id))),
      // The protocol's own decoder is the boundary check, the same one a host applies to a member's input.
      sendInput: payloadHandler(decodeDeviceViewInputValue, async (input) => deviceView.sendInput(input)),
    },
  };
}
