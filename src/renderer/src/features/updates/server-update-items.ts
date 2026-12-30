import type { ServerSummary } from "@pokebots/contracts/ipc";
import type { SidebarUpdateItem } from "@pokebots/ui/features/updates/SidebarUpdates";
import { remoteUpdateServer, serverRoleCanAdminister } from "../servers/server-capabilities";
import { type ServerUpdateRow, serverUpdateRows, updateListedServer } from "../servers/server-update-flow";
import { serverUpdateRequested, updateAllServers } from "../servers/update-all-servers";
import { serverRunnerItems, updateRunnersOf } from "./server-runners";

/** The joined servers of the sidebar's Updates list, the same on desktop and web. */
export interface ServerUpdateList {
  items: SidebarUpdateItem[];
  /** How many servers have an update that a click starts here. */
  actionableCount: number;
  /** The servers that Update all asks, also those that this session does not know to be out of date. */
  askedNames: string[];
  /** Asks the servers, and updates each runner whose server has no update of its own. */
  updateAll: () => Promise<void>;
}

/** `servers` needs the capabilities that each host itself advertises. */
export function serverUpdateList(
  servers: readonly ServerSummary[],
  openSettings: (serverId: string, button: HTMLButtonElement) => void,
): ServerUpdateList {
  let actionableCount = 0;
  const listed = new Set<string>();
  const items = serverUpdateRows().flatMap((row): SidebarUpdateItem[] => {
    const server = servers.find((entry) => entry.id === row.serverId);
    const running = row.state === "scheduled" || row.state === "updating" || row.state === "restarting";
    // A server that was left, or whose role no longer allows updates, has no row.
    // One that restarts into its update has no capabilities for a moment, and keeps its row.
    if (!server || (!remoteUpdateServer(server) && !running)) return [];
    // An offline server whose request waits has its own row below.
    if (!running && waitsOffline(server)) return [];
    listed.add(server.id);
    const startable = row.state === "available" || row.state === "failed" || startsNow(row, server);
    if (row.opensHere && startable) actionableCount += 1;
    return [
      {
        id: server.id,
        name: server.name,
        state: restartsIntoUpdate(server) ? "restarting" : row.state,
        detail: row.detail,
        step: row.step,
        progress: row.percent,
        secondsLeft: row.secondsLeft,
        onAction: actionOf(row, server, openSettings),
      },
    ];
  });
  const waiting = servers
    .filter((server) => !listed.has(server.id) && waitsOffline(server))
    .map(
      (server): SidebarUpdateItem => ({
        id: server.id,
        name: server.name,
        state: restartsIntoUpdate(server) ? "restarting" : "offline",
      }),
    );
  const updates = [...items, ...waiting];
  // A server without an update row, such as this computer, is listed for its runners.
  const rows = [
    ...updates,
    ...servers
      .filter((server) => !updates.some((item) => item.id === server.id) && serverRunnerItems(server.id).length > 0)
      .map((server): SidebarUpdateItem => ({ id: server.id, name: server.name, state: "listed" })),
  ].map((item) => ({ ...item, runners: serverRunnerItems(item.id) }));
  // A server that updates now makes its runners out of date again, so they wait for the new version.
  const settled = rows.filter(({ state }) => state === "current" || state === "updated" || state === "listed");
  const runnerCount = settled.flatMap(({ runners }) => runners).filter(({ onAction }) => onAction).length;
  return {
    items: rows,
    actionableCount: actionableCount + runnerCount,
    updateAll: async () => {
      await Promise.all([updateAllServers(), updateRunnersOf(settled.map(({ id }) => id))]);
    },
    askedNames: servers
      .filter((server) => server.kind === "remote")
      .filter((server) => serverRoleCanAdminister(server) || remoteUpdateServer(server))
      .map((server) => server.name),
  };
}

function actionOf(
  row: ServerUpdateRow,
  server: ServerSummary,
  openSettings: (serverId: string, button: HTMLButtonElement) => void,
): SidebarUpdateItem["onAction"] {
  if (row.state === "current" || row.state === "updated" || row.state === "refused" || row.state === "denied")
    return undefined;
  if (row.state === "scheduled" && !startsNow(row, server)) return undefined;
  return (button: HTMLButtonElement) =>
    row.opensHere ? updateListedServer(row, serverRoleCanAdminister(server)) : openSettings(row.serverId, button);
}

/** The update waits for a quiet time, and this user may skip the wait. A member's own request waits too. */
function startsNow(row: ServerUpdateRow, server: ServerSummary): boolean {
  return row.state === "scheduled" && serverRoleCanAdminister(server);
}

/** The host said that it restarts into an update. This lasts while it is away for that restart. */
function restartsIntoUpdate(server: ServerSummary): boolean {
  return server.hostRestart?.state === "restarting";
}

/** Update all asked for this server, and it is not connected now. */
function waitsOffline(server: ServerSummary): boolean {
  return server.kind === "remote" && server.state !== "online" && serverUpdateRequested(server.id);
}
