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

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function desktopShiplyCalls(serverId: string): ShiplyCalls {
  return {
    status: () => window.pokebots.shiply.status(serverId),
    linkStart: () => window.pokebots.shiply.linkStart(serverId),
    linkCancel: () => window.pokebots.shiply.linkCancel(serverId),
    unlink: () => window.pokebots.shiply.unlink(serverId),
    setHostOffer: (enabled) => window.pokebots.shiply.setHostOffer({ enabled }, serverId),
    devices: () => window.pokebots.shiply.devices(serverId),
    route: (input) => window.pokebots.shiply.route(input, serverId),
    start: (input) => window.pokebots.shiply.start(input, serverId),
    approve: (requestId, maxCents) => window.pokebots.shiply.approve({ requestId, maxCents }, serverId),
    request: (requestId) => window.pokebots.shiply.request({ requestId }, serverId),
    sessions: (limit) => window.pokebots.shiply.sessions(limit === undefined ? {} : { limit }, serverId),
    session: (ref) => window.pokebots.shiply.session(ref, serverId),
    frame: (input) => window.pokebots.shiply.frame(input, serverId),
    control: (input) => window.pokebots.shiply.control(input, serverId),
    stop: (ref) => window.pokebots.shiply.stop(ref, serverId),
    replay: (input) => window.pokebots.shiply.replay(input, serverId),
    // Main forwards the events of the server that the window shows.
    onChanged: (listener) =>
      window.pokebots.agent.onEvent((event) => {
        if (event.type === "shiply-changed") listener();
      }),
  };
}
