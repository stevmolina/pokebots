// The web page of scripts/update-all-servers-e2e.ts: the real web client on a mock host. The script holds
// the servers. The first one is the server that this tab opens; the others have status connections.
import type { ServerSummary } from "@pokebots/contracts/ipc";
import { HOST_UPDATE_PROGRESS_ROUTES } from "@pokebots/contracts/team-protocol/host-update-progress-v1";
import { HOST_UPDATE_TIMED_ROUTES } from "@pokebots/contracts/team-protocol/host-update-timed-v1";
import { HOST_UPDATE_ROUTES } from "@pokebots/contracts/team-protocol/host-update-v1";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { render } from "@solidjs/web";
import { z } from "zod";
import { WebWorkspace } from "../src/renderer/src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/renderer/src/features/web-client/web-client-context";
import type { WebHostConnections } from "../src/renderer/src/features/web-client/web-host-connections";
import { mockAccountCatalogFetch } from "../src/renderer/src/preview/mock-account-catalog";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import { mockWebRuntimeFor } from "../src/renderer/src/preview/mock-web-runtime";
import "../src/renderer/src/styles.css";
import "../src/renderer/src/features/web-client/web-client.css";

declare global {
  interface Window {
    e2ePushHosts?: () => Promise<void>;
  }
}

const servers = (await window.e2eServers()).filter((server) => server.kind === "remote");
const byId = (id: string) => window.e2eServers().then((list) => list.find((server) => server.id === id));
const capabilities = new Map<string, readonly string[]>();
function keep(server: ServerSummary): void {
  const list = server.compatibility?.capabilities;
  if (list) capabilities.set(server.id, list);
  else capabilities.delete(server.id);
}
servers.forEach(keep);
const opened = servers[0];
if (!opened) throw new Error("The script gave no server.");

const startBody = z.object({ restart: z.enum(["now", "when-idle"]) });

/** The update routes of one server, as its Team API answers them. */
function requests(serverId: string): TeamApiRequest {
  return async (_method, path, decode, body = {}) => {
    let answer: unknown;
    if (path === HOST_UPDATE_PROGRESS_ROUTES.progress) answer = await window.e2eProgress(serverId);
    else if (path === HOST_UPDATE_ROUTES.status) answer = await window.e2eHost("status", serverId);
    else if (path === HOST_UPDATE_ROUTES.check) answer = await window.e2eHost("check", serverId);
    else if (path === HOST_UPDATE_TIMED_ROUTES.start) answer = await window.e2eHost("start", serverId, "timed");
    else if (path === HOST_UPDATE_ROUTES.start)
      answer = await window.e2eHost("start", serverId, startBody.parse(body).restart);
    else throw new Error(`The fixture has no route ${path}.`);
    return decode(answer);
  };
}

const mock = createMockPokebots();
const createRuntime: WebRuntimeFactory = (_accountId, events) => {
  const base = mockWebRuntimeFor(mock, { ...events, event: () => {} });
  const push = async (server: ServerSummary) => {
    keep(server);
    const state = server.state === "online" ? "online" : "offline";
    if (server.id === opened.id) events.connection({ hostId: server.id, state, message: null });
    else events.hostState?.(server.id, state);
  };
  window.e2ePushHosts = async () => {
    for (const server of await window.e2eServers()) if (server.kind === "remote") await push(server);
  };
  const unused = async (): Promise<never> => {
    throw new Error("The fixture does not serve this call.");
  };
  const hosts: WebHostConnections = {
    setHosts: () => {
      for (const server of servers)
        if (server.id !== opened.id) void byId(server.id).then((next) => next && push(next));
    },
    select: async () => {},
    handOver: () => null,
    returnHandover: () => false,
    agentsByHost: () => ({}),
    holdSelected: () => {},
    reportSelected: () => {},
    refresh: () => {},
    capabilities: (hostId) => capabilities.get(hostId) ?? null,
    request: requests,
    agentNotificationLevels: async () => ({ server: null, agents: [] }),
    postWebPush: unused,
    notificationSettings: unused,
    setAgentNotificationLevel: unused,
    setOwnServerNotificationLevel: unused,
    dispose: async () => {},
  };
  return {
    ...base,
    hosts,
    admin: {
      request: requests(opened.id),
      download: requests(opened.id),
      team: mock.api.host,
    },
    listHosts: async () =>
      servers.map((server) => ({
        hostId: server.id,
        name: server.name,
        logoKey: null,
        devicePublicKey: `${server.id}-key`,
        membershipId: `${server.id}-member`,
        role: server.role === "member" ? ("member" as const) : ("owner" as const),
      })),
    connect: async (host) => {
      // As a real client, the connection opens only when the host answers.
      let server = await byId(host.hostId);
      while (server?.state !== "online") {
        await new Promise((done) => setTimeout(done, 200));
        server = await byId(host.hostId);
      }
      keep(server);
      events.connection({ hostId: host.hostId, state: "online", message: null });
      return [...(capabilities.get(host.hostId) ?? [])];
    },
  };
};

render(
  () => (
    <div class="web-app">
      <WebWorkspace
        accountId="preview-account"
        accountEmail="you@example.com"
        accountName="Preview User"
        accountFetch={mockAccountCatalogFetch()}
        onSessionCheck={async () => {}}
        onLogout={async () => {}}
        accountSwitcher={{ listSavedAccounts: async () => [], addAccount: () => {}, switchAccount: async () => {} }}
        createRuntime={createRuntime}
        language="system"
        onChangeLanguage={() => {}}
      />
    </div>
  ),
  document.body,
);
