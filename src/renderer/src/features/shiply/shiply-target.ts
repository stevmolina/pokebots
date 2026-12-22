import { LOCAL_SERVER_ID, type ServerSummary } from "@pokebots/contracts/ipc";
import { SHIPLY_CAPABILITY } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createMemo } from "solid-js";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { desktopShiplyCalls, type ShiplyCalls } from "./shiply-port";

export interface ShiplyTarget {
  serverId: string;
  calls: ShiplyCalls;
  /** The server runs on this computer, so its `local` devices are on this computer. */
  ownComputer: boolean;
}

/**
 * The Shiply of the server that the view shows: this computer, or a joined server with `shiply-v1`.
 * The web client gets the calls from its runtime only while its host serves them.
 * One object for each server, so the cards do not start again when the server summary changes.
 */
export function createShiplyTarget(source: {
  server: () => ServerSummary | undefined;
  /** Present in the web client. */
  web: () => { calls: ShiplyCalls | undefined } | undefined;
}): () => ShiplyTarget | undefined {
  const key = createMemo(() => {
    const server = source.server();
    const web = source.web();
    if (web) return web.calls ? `web:${server?.id ?? ""}` : "";
    if (!server) return "";
    if (server.kind === "local") return `local:${LOCAL_SERVER_ID}`;
    return serverSupportsCapability(server, SHIPLY_CAPABILITY) ? `remote:${server.id}` : "";
  });
  return createMemo(() => {
    const value = key();
    if (!value) return undefined;
    const [kind = "", ...rest] = value.split(":");
    const serverId = rest.join(":");
    const calls = kind === "web" ? source.web()?.calls : desktopShiplyCalls(serverId);
    return calls ? { serverId, calls, ownComputer: kind === "local" } : undefined;
  });
}

/** What the Device pane shows for Shiply: a booked session, or one simulator of the host. */
export type ShiplyPaneContent =
  | { kind: "session"; task: string; lease: string; control: boolean }
  | { kind: "local"; udid: string };

/** `id` changes at each open, so the pane starts again. */
export type ShiplyPaneView = ShiplyPaneContent & { chat: string; id: number };
