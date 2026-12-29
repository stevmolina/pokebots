/**
 * The hidden window that holds the peer connections, and the port to it. The app uses it in its own
 * process, and `team-bridge-child.ts` uses it in the bridge process.
 */
import { BrowserWindow, MessageChannelMain, type MessagePortMain, type WebContents } from "electron";
import { readTeamUdpPortRange, TEAM_UDP_PORT_RANGE_ENV } from "./team-udp-port-range";

export function createTeamWebRtcWindow(preloadPath: string): BrowserWindow {
  return new BrowserWindow({
    show: false,
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
}

/**
 * Sets the UDP port range on this window only.
 * A missing API, or a missing or rejected value, does nothing. The window stays unrestricted,
 * the text is not logged, and TURN is left as it is.
 */
export function applyTeamWebRtcUdpPortRange(
  contents: WebContents,
  value: string | undefined = process.env[TEAM_UDP_PORT_RANGE_ENV],
): void {
  const range = readTeamUdpPortRange(value);
  if (!range) return;
  if (typeof contents.setWebRTCUDPPortRange !== "function") return;
  contents.setWebRTCUDPPortRange(range);
}

export function loadTeamWebRtcPage(window: BrowserWindow, developmentUrl: string | null | undefined): Promise<void> {
  // The in-process host and the bridge child both load through here, before the page can open a socket.
  applyTeamWebRtcUdpPortRange(window.webContents);
  window.webContents.setBackgroundThrottling(false);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return developmentUrl
    ? window.loadURL(new URL("team-webrtc.html", `${developmentUrl}/`).toString())
    : window.loadURL("openbot-app://app/team-webrtc.html");
}

/** Gives the page its end of a new port. Listen on the returned end before the page can answer. */
export function createTeamWebRtcPort(): { port: MessagePortMain; give: (window: BrowserWindow) => void } {
  const { port1, port2 } = new MessageChannelMain();
  return { port: port1, give: (window) => window.webContents.postMessage("openbot-team-webrtc-port", null, [port2]) };
}
