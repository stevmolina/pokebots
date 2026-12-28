/**
 * What the chat sections of the sidebar remember in this window: the rows that they showed and the visits of the
 * member. A change of server builds the sidebar again, so both live at module level. They stay in memory only.
 */

import type { ChatVisits } from "@pokebots/team-client/chat-state";
import { onCleanup } from "solid-js";
import type { SidebarThreadActivity, SidebarThreadDisplay } from "./sidebar-thread-shelves";

/** The rows that each server showed last, by row key. A row without a server is not held here. */
const heldRows = new Map<string, Map<string, SidebarThreadDisplay>>();
let heldVisits: ChatVisits = new Map();
/** The rows that each mounted sidebar showed last. */
const mountedRows = new Set<{ rows: Map<string, ShownSidebarRow> }>();

/**
 * Drops the rows of the servers that the member lost, or all rows after a sign-out. The title of a row is the
 * last request of the member, which is chat text.
 */
export function forgetSidebarRows(lost: (serverId: string) => boolean = () => true): void {
  for (const serverId of heldRows.keys()) if (lost(serverId)) heldRows.delete(serverId);
  for (const { rows } of mountedRows)
    for (const [key, { serverId }] of rows) if (serverId !== undefined && lost(serverId)) rows.delete(key);
}

export function holdSidebarChatVisits(update: (previous: ChatVisits) => ChatVisits): ChatVisits {
  heldVisits = update(heldVisits);
  return heldVisits;
}

export interface ShownSidebarRow {
  serverId: string | undefined;
  display: SidebarThreadDisplay;
}

/** The memory of one sidebar. Call `previous` for each row, then `keep` with all the rows that show. */
export function createSidebarRowMemory() {
  const last = { rows: new Map<string, ShownSidebarRow>() };
  mountedRows.add(last);
  onCleanup(() => mountedRows.delete(last));
  return {
    previous(serverId: string | undefined, key: string, next: SidebarThreadActivity): SidebarThreadDisplay | undefined {
      const own = last.rows.get(key);
      if (own) return own.display;
      const held = serverId === undefined ? undefined : heldRows.get(serverId)?.get(key);
      if (!held) return undefined;
      // Work that started while away takes its time from the server, not from the old turn or the switch.
      if (
        !next.reconnecting &&
        next.phase === "working" &&
        (held.activity.phase !== "working" ||
          (held.activity.workId !== undefined && next.workId !== undefined && held.activity.workId !== next.workId))
      ) {
        return undefined;
      }
      // The row is from an earlier view of this server. Its time stays. Its phase is old, and the data of the
      // server can still load: a difference in the phase is not an event now.
      const activity = next.reconnecting ? held.activity : { ...held.activity, phase: next.phase, workId: next.workId };
      return { ...held, activity, reconnectAt: undefined };
    },
    keep(shown: Map<string, ShownSidebarRow>): void {
      last.rows = shown;
      // Replace only the servers that show now. A server that shows no row keeps the rows that it had.
      const servers = new Map<string, Map<string, SidebarThreadDisplay>>();
      for (const [key, { serverId, display }] of shown) {
        if (serverId === undefined) continue;
        const rows = servers.get(serverId) ?? new Map<string, SidebarThreadDisplay>();
        servers.set(serverId, rows.set(key, display));
      }
      for (const [serverId, rows] of servers) heldRows.set(serverId, rows);
    },
  };
}
