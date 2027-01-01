import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { plugin } from "bun";
import { createRoot, flush } from "solid-js";

// Mount both production domains without loading unrelated account, update and UI services.
plugin({
  name: "settings",
  setup(build) {
    build.module("@pokebots/ui", () => ({ loader: "object", exports: { toast: {} } }));
    build.module("@pokebots/ui/text", () => ({
      loader: "object",
      exports: { currentText: () => ({ t: (key) => key, errorMessage: String }) },
    }));
    const dependencies = {
      "simple-context":
        "export function createSimpleContext({init}) {let value;return {provider:()=>value=init(),use:()=>value}}",
      platform: "export const usePlatform=()=>({chatWindow:null})",
      "account-context": "export const useAuth=()=>({})",
      analytics: "export const desktopAnalytics={}",
      "action-toast": "export const actionToast={}",
      "app-defaults": "export const FALLBACK_HOST_STATUS={}",
      "link-panel-handlers": "export function invalidateSoleServerOwner(){}",
      "status-alerts": "export const statusAlertsShown=()=>false",
      "server-update-flow":
        "export function checkServerUpdate(){} export function followsServerUpdate(){} export function offerServerUpdate(){}",
      "update-all-servers":
        "export const SERVER_UPDATE_RETRY_MS=60000; export function setServerUpdateCandidates(){} export function settleServerUpdates(){}",
    };
    for (const [file, contents] of Object.entries(dependencies))
      build.onLoad({ filter: new RegExp(`/${file}\\.tsx?$`) }, () => ({ contents, loader: "ts" }));
  },
});
const { ServersProvider } = await import("../src/renderer/src/features/servers/servers-context.tsx");
const { ServerSettingsProvider } = await import("../src/renderer/src/features/servers/server-settings.tsx");
const subscribe = () => () => {};
const rows = (active) =>
  ["local", "east", "west"].map((id) => ({
    id,
    active: id === active,
    kind: id === "local" ? "local" : "remote",
    role: "member",
    state: "online",
    compatibility: { capabilities: [] },
  }));
const requests = [];
const presence = [];
globalThis.window = {
  pokebots: {
    host: { onEvent: subscribe, getStatus: async () => ({}) },
    auth: { onEvent: subscribe },
    hostedServers: { list: async () => null },
    servers: {
      list: async () => rows("east"),
      onEvent: subscribe,
      onPresence: subscribe,
      refreshIdentity: (id) =>
        new Promise((resolve) => requests.push((active) => resolve(rows(active).find((row) => row.id === id)))),
      getPresenceFor: async (id) => {
        presence.push(id);
        return { members: [] };
      },
    },
  },
};
const { servers, settings, dispose } = createRoot((dispose) => ({
  servers: ServersProvider(),
  settings: ServerSettingsProvider(),
  dispose,
}));
flush();
await servers.initialServersReady;
flush();
try {
  settings.openServerSettings("east", null);
  flush();
  requests.shift()("west");
  await new Promise(setImmediate);
  flush();
  assert.equal(servers.activeServerId(), "east");
  assert.deepEqual(presence, ["east"]);
  settings.openServerSettings("west", null);
  flush();
  const earlier = requests.shift();
  servers.setServers(rows("west"));
  settings.openServerSettings("east", null);
  flush();
  requests.shift()("east");
  await new Promise(setImmediate);
  earlier("east");
  await new Promise(setImmediate);
  flush();
  assert.equal(servers.activeServerId(), "west");
  assert.deepEqual(presence, ["east", "east"]);
  await mkdir(".openbot-build/window-routing", { recursive: true });
  await writeFile(
    ".openbot-build/window-routing/settings.json",
    JSON.stringify({ selected: servers.activeServerId(), presence }),
  );
} finally {
  dispose();
}
