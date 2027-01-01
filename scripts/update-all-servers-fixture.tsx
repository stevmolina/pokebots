// The page of scripts/update-all-servers-e2e.ts: the real app on the preview API. The script holds the
// servers and this app's updater, so they keep their state when the page loads again.
import type {
  HostUpdateProgress,
  HostUpdateStatus,
  ServerSummary,
  UpdateRestartRequest,
  UpdateStatus,
} from "@pokebots/contracts/ipc";
import { render } from "@solidjs/web";
import "../src/renderer/src/styles.css";
import { App } from "../src/renderer/src/App";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";

declare global {
  interface Window {
    e2eServers: () => Promise<ServerSummary[]>;
    e2eHost: (
      call: "status" | "check" | "start",
      serverId: string,
      mode?: UpdateRestartRequest,
    ) => Promise<HostUpdateStatus>;
    e2eProgress: (serverId: string) => Promise<HostUpdateProgress | null>;
    e2eAppStatus: () => Promise<UpdateStatus>;
    e2eAppInstall: () => Promise<void>;
    e2ePushServers?: (servers: ServerSummary[]) => void;
  }
}

const mock = createMockPokebots({ servers: await window.e2eServers(), updateStatus: await window.e2eAppStatus() });
const { api } = mock;
api.servers.list = () => window.e2eServers();
const listeners = new Set<(servers: ServerSummary[]) => void>();
api.servers.onEvent = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
window.e2ePushServers = (servers) => {
  for (const listener of listeners) listener(servers);
};
api.hostAdmin.getUpdateStatus = (serverId) => window.e2eHost("status", serverId ?? "");
api.hostAdmin.checkForUpdate = (serverId) => window.e2eHost("check", serverId ?? "");
api.hostAdmin.startUpdate = (mode, serverId) => window.e2eHost("start", serverId ?? "", mode);
api.hostAdmin.getUpdateProgress = (serverId) => window.e2eProgress(serverId ?? "");
api.update.install = () => window.e2eAppInstall();
window.pokebots = api;

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element.");
render(() => <App />, root);
