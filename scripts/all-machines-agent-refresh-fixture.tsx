// Runs the desktop renderer with a joined server whose first agent list is held by the E2E script.
import type { ServerSummary } from "@pokebots/contracts/ipc";
import { render } from "@solidjs/web";
import { App } from "../src/renderer/src/App";
import { STORY_FOREIGN_AGENT, STORY_SERVERS } from "../src/renderer/src/preview/fixtures";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import "../src/renderer/src/styles.css";

declare global {
  interface Window {
    e2eListRemoteAgents: () => Promise<void>;
    e2eAgentListRequests: number;
    e2eRefreshMachines: () => void;
  }
}

const [local, remote] = STORY_SERVERS;
if (!remote) throw new Error("Missing joined server fixture");
let servers: ServerSummary[] = [local, { ...remote, name: "Work server", connectionSequence: 1 }];
const { api } = createMockPokebots({ servers });
const listAgents = api.agent.listAgents;
window.e2eAgentListRequests = 0;
api.agent.listAgents = async (serverId) => {
  if (serverId !== remote.id) return listAgents(serverId);
  window.e2eAgentListRequests += 1;
  await window.e2eListRemoteAgents();
  return [{ ...STORY_FOREIGN_AGENT, name: "Work Research Agent" }];
};
const listeners = new Set<(servers: ServerSummary[]) => void>();
api.servers.list = async () => servers;
api.servers.onEvent = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
window.e2eRefreshMachines = () => {
  servers = [local, { ...remote, name: "Research server", connectionSequence: 2 }];
  for (const listener of listeners) listener(servers);
};
window.localStorage.setItem("openbot:sidebar-all-machines", "true");
window.pokebots = api;
render(() => <App />, document.body);
