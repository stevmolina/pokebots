import type {
  ShiplyControlInput,
  ShiplyControlResult,
  ShiplyDeviceList,
  ShiplyFrameInput,
  ShiplyFrameResult,
  ShiplyReplayChunk,
  ShiplyReplayInput,
  ShiplyRequest,
  ShiplyRoute,
  ShiplyRouteInput,
  ShiplySession,
  ShiplySessionList,
  ShiplySessionRef,
  ShiplyStartInput,
  ShiplyStartResult,
  ShiplyStatus,
  ShiplyStopResult,
} from "@pokebots/contracts/team-protocol/shiply-v1";

/**
 * What the Shiply views reach: the devices of the person on one server. The desktop sends these
 * through preload; the web client sends them on its connection to the host.
 */
export interface ShiplyCalls {
  status(): Promise<ShiplyStatus>;
  linkStart(): Promise<ShiplyStatus>;
  linkCancel(): Promise<ShiplyStatus>;
  unlink(): Promise<ShiplyStatus>;
  setHostOffer(enabled: boolean): Promise<ShiplyStatus>;
  devices(): Promise<ShiplyDeviceList>;
  route(input: ShiplyRouteInput): Promise<ShiplyRoute>;
  start(input: ShiplyStartInput): Promise<ShiplyStartResult>;
  approve(requestId: string, maxCents: number): Promise<ShiplyStartResult>;
  request(requestId: string): Promise<ShiplyRequest>;
  sessions(limit?: number): Promise<ShiplySessionList>;
  session(ref: ShiplySessionRef): Promise<ShiplySession>;
  frame(input: ShiplyFrameInput): Promise<ShiplyFrameResult>;
  control(input: ShiplyControlInput): Promise<ShiplyControlResult>;
  stop(ref: ShiplySessionRef): Promise<ShiplyStopResult>;
  replay(input: ShiplyReplayInput): Promise<ShiplyReplayChunk>;
  /** A change to the link, a device or a session of this person. Returns the unsubscribe. */
  onChanged(listener: () => void): () => void;
}

/** Read on each call: tests and stories replace `window.openbot` per case. */
export function desktopShiplyCalls(serverId: string): ShiplyCalls {
  return {
    status: () => window.openbot.shiply.status(serverId),
    linkStart: () => window.openbot.shiply.linkStart(serverId),
    linkCancel: () => window.openbot.shiply.linkCancel(serverId),
    unlink: () => window.openbot.shiply.unlink(serverId),
    setHostOffer: (enabled) => window.openbot.shiply.setHostOffer({ enabled }, serverId),
    devices: () => window.openbot.shiply.devices(serverId),
    route: (input) => window.openbot.shiply.route(input, serverId),
    start: (input) => window.openbot.shiply.start(input, serverId),
    approve: (requestId, maxCents) => window.openbot.shiply.approve({ requestId, maxCents }, serverId),
    request: (requestId) => window.openbot.shiply.request({ requestId }, serverId),
    sessions: (limit) => window.openbot.shiply.sessions(limit === undefined ? {} : { limit }, serverId),
    session: (ref) => window.openbot.shiply.session(ref, serverId),
    frame: (input) => window.openbot.shiply.frame(input, serverId),
    control: (input) => window.openbot.shiply.control(input, serverId),
    stop: (ref) => window.openbot.shiply.stop(ref, serverId),
    replay: (input) => window.openbot.shiply.replay(input, serverId),
    // Main forwards the events of the server that the window shows.
    onChanged: (listener) =>
      window.openbot.agent.onEvent((event) => {
        if (event.type === "shiply-changed") listener();
      }),
  };
}
