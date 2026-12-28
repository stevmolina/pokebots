import type { ChatWindowTarget } from "@pokebots/contracts/ipc";

/**
 * The chat that this window shows alone (#2964), or null in the main window. Main opens a chat
 * window at the app URL with `?window=chat&server=<id>&agent=<id>`.
 */
export function readChatWindowTarget(search: string): ChatWindowTarget | null {
  const query = new URLSearchParams(search);
  const serverId = query.get("server");
  const agentId = query.get("agent");
  if (query.get("window") !== "chat" || !serverId || !agentId) return null;
  return { serverId, agentId };
}

/** Extra full windows keep their own navigation and leave the first window's overlays alone. */
export function isAdditionalWindow(): boolean {
  return new URLSearchParams(window.location.search).get("window") === "additional";
}

const ACTIVE_OWNER = "openbot:navigation-owner";
const ORIGINAL_OWNER = "openbot:original-navigation-owner";

function storage() {
  return isAdditionalWindow() ? window.sessionStorage : window.localStorage;
}

// Pin each document to its own account. The old document can still flush its
// drafts during pagehide after another window updates the active owner.
let prefix: string | undefined;
let ephemeralOwner: string | undefined;
function navigationPrefix() {
  if (prefix === undefined) {
    const target = storage();
    const owner = target.getItem(ACTIVE_OWNER);
    prefix = owner && owner !== target.getItem(ORIGINAL_OWNER) ? `openbot:account:${owner}:` : "";
  }
  return prefix;
}

/** The first account keeps its existing keys, including drafts saved before the upgrade. */
export function bindNavigationOwner(id: string): boolean {
  try {
    const target = storage();
    const current = navigationPrefix();
    if (!target.getItem(ORIGINAL_OWNER)) target.setItem(ORIGINAL_OWNER, id);
    if (target.getItem(ACTIVE_OWNER) !== id) target.setItem(ACTIVE_OWNER, id);
    return current === (id === target.getItem(ORIGINAL_OWNER) ? "" : `openbot:account:${id}:`);
  } catch {
    // Blocked storage cannot hold a draft. If reads work but the write
    // failed (quota), do not open a different account with these drafts.
    let owner: string | null;
    try {
      owner = storage().getItem(ACTIVE_OWNER);
    } catch {
      owner = null;
    }
    if (owner && owner !== id) throw new Error("Account storage unavailable.");
    ephemeralOwner ??= id;
    return ephemeralOwner === id;
  }
}

export function windowNavigationStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const target = storage();
  const scope = navigationPrefix();
  return {
    getItem: (key) => target.getItem(scope + key),
    setItem: (key, value) => target.setItem(scope + key, value),
    removeItem: (key) => target.removeItem(scope + key),
  };
}
