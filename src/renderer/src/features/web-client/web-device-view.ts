// The web client's Device pane: one device view on the opened host, over the host stream of the
// connection (remote-stream-v1), as the live browser view uses it. The host advertises
// `device-view-v1`; without it the runtime has no device calls and the pane is hidden.

import type { DeviceListResult, DeviceViewEvent, DeviceViewInput } from "@pokebots/contracts/ipc";
import {
  DEVICE_VIEW_ACK_QUERY,
  DEVICE_VIEW_FPS_QUERY,
  DEVICE_VIEW_MAX_FRAME_BYTES,
  DEVICE_VIEW_MAX_WIDTH_QUERY,
  DEVICE_VIEW_ROUTES,
  decodeDeviceList,
  decodeDeviceViewHostMessage,
  decodeDeviceViewInputValue,
  decodeDeviceViewSession,
  encodeDeviceViewInput,
} from "@pokebots/contracts/team-protocol/device-view-v1";
import {
  decodeRemoteDesktopSignalBinary,
  decodeRemoteDesktopSignalControl,
  encodeRemoteDesktopSignalControl,
} from "@pokebots/contracts/team-protocol/remote-stream-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createTeamRequestId } from "@pokebots/team-client/request-id";
import type { DeviceCalls } from "../device/device-port";

/** A phone or a browser window shows the screen small: a narrower frame costs less of the connection. */
const WEB_MAX_WIDTH = 540;
const WEB_FPS = 15;

interface View {
  streamId: string;
  sessionId: string;
  deviceId: string;
  ready: boolean;
}

export interface WebDeviceView extends DeviceCalls {
  /** Every host stream message of the connection. A message of another stream is left alone. */
  receive(data: string | ArrayBuffer): void;
  /** The connection ended or changed host: the view ends with no message to the host. */
  disconnect(reason?: string): void;
}

export function createWebDeviceView(
  send: (data: string) => Promise<void>,
  request: (method: string, path: string, body: Record<string, string>) => Promise<unknown>,
): WebDeviceView {
  let view: View | null = null;
  let generation = 0;
  const listeners = new Set<(event: DeviceViewEvent) => void>();
  const emit = (event: DeviceViewEvent) => {
    for (const listener of listeners) listener(event);
  };
  const releaseSession = (sessionId: string) =>
    void request("POST", DEVICE_VIEW_ROUTES.close, { sessionId }).catch(() => undefined);

  function end(target: View, reason: string) {
    if (view !== target) return;
    view = null;
    emit({ type: "stopped", deviceId: target.deviceId, reason });
  }

  async function stopView() {
    generation += 1;
    const current = view;
    view = null;
    if (!current) return;
    await send(encodeRemoteDesktopSignalControl({ type: "close", streamId: current.streamId })).catch(() => undefined);
    releaseSession(current.sessionId);
  }

  return {
    async list(): Promise<DeviceListResult> {
      const list = decodeDeviceList(await request("POST", DEVICE_VIEW_ROUTES.list, {}));
      return { available: true, devices: list.devices };
    },
    async startView(_serverId, deviceId) {
      await stopView();
      const current = ++generation;
      const session = decodeDeviceViewSession(await request("POST", DEVICE_VIEW_ROUTES.open, { deviceId }));
      if (current !== generation) {
        releaseSession(session.id);
        return;
      }
      const next: View = {
        sessionId: session.id,
        deviceId,
        // `crypto.randomUUID` needs a secure context. The phone's peer page in development is not one.
        streamId: createTeamRequestId((size) => crypto.getRandomValues(new Uint8Array(size))),
        ready: false,
      };
      view = next;
      const path = new URL(session.streamPath, "http://host");
      path.searchParams.set(DEVICE_VIEW_MAX_WIDTH_QUERY, String(WEB_MAX_WIDTH));
      path.searchParams.set(DEVICE_VIEW_FPS_QUERY, String(WEB_FPS));
      path.searchParams.set(DEVICE_VIEW_ACK_QUERY, "1");
      try {
        await send(
          encodeRemoteDesktopSignalControl({
            type: "open",
            streamId: next.streamId,
            path: path.pathname + path.search,
          }),
        );
      } catch (error) {
        if (view === next) view = null;
        releaseSession(next.sessionId);
        throw error;
      }
    },
    stopView,
    async sendInput(input: DeviceViewInput) {
      const current = view;
      if (!current?.ready) return;
      const checked = decodeDeviceViewInputValue(input);
      await send(
        encodeRemoteDesktopSignalControl({
          type: "text",
          streamId: current.streamId,
          data: encodeDeviceViewInput(checked),
        }),
      );
    },
    onViewEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    receive(data) {
      const current = view;
      if (!current) return;
      try {
        if (typeof data === "string") {
          const control = decodeRemoteDesktopSignalControl(data);
          if (control.streamId !== current.streamId) return;
          if (control.type === "opened") current.ready = true;
          else if (control.type === "text" && current.ready) {
            const message = decodeDeviceViewHostMessage(control.data);
            if (message?.type === "config") {
              const { type: _type, ...config } = message;
              emit({ type: "config", deviceId: current.deviceId, ...config });
            }
          } else if (control.type === "close" || control.type === "error") {
            const reason =
              control.type === "error"
                ? control.message || sourceText("error.backend.deviceViewFailed")
                : control.reason ||
                  sourceText(
                    control.code !== undefined && control.code !== 1000
                      ? "error.backend.deviceViewFailed"
                      : "error.backend.deviceViewEnded",
                  );
            end(current, reason);
            releaseSession(current.sessionId);
          }
          return;
        }
        const binary = decodeRemoteDesktopSignalBinary(data);
        if (binary.streamId !== current.streamId || !current.ready) return;
        if (binary.bytes.byteLength === 0 || binary.bytes.byteLength > DEVICE_VIEW_MAX_FRAME_BYTES) return;
        emit({ type: "frame", deviceId: current.deviceId, image: binary.bytes });
        // The frame is shown. The host sends the next one.
        void send(
          encodeRemoteDesktopSignalControl({
            type: "text",
            streamId: current.streamId,
            data: encodeDeviceViewInput({ type: "ack" }),
          }),
        ).catch(() => undefined);
      } catch {
        end(current, sourceText("error.backend.deviceViewFailed"));
        void stopView();
      }
    },
    disconnect(reason) {
      generation += 1;
      const current = view;
      view = null;
      if (current)
        emit({
          type: "stopped",
          deviceId: current.deviceId,
          reason: reason || sourceText("error.backend.deviceViewEnded"),
        });
    },
  };
}
