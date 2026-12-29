/**
 * The hidden window that holds the peer connections, and the port to it. The app uses it in its own
 * process, and `team-bridge-child.ts` uses it in the bridge process.
 */
import { BrowserWindow, MessageChannelMain, type MessagePortMain } from "electron";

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

export function loadTeamWebRtcPage(window: BrowserWindow, developmentUrl: string | null | undefined): Promise<void> {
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
