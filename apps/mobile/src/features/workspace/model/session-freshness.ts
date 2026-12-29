import { useSyncExternalStore } from "react";

/** Whether a saved task page is still the host's page. `saved` is only the phone's copy. */
type SessionMark = "saved" | "current" | "gone";

const pageKey = (serverId: string, taskId: string) => `${serverId}\0${taskId}`;
const listKey = (serverId: string, agentId: string) => `${serverId}\0list\0${agentId}`;

/**
 * Honest freshness for task pages. The host stays the source of truth: a saved page is not current
 * until a read or an event on this connection confirms it. A delete or a lost access stays gone.
 */
class SessionFreshness {
  #pages = new Map<string, SessionMark>();
  #lists = new Map<string, SessionMark>();
  #listeners = new Set<() => void>();
  #revision = 0;
  #recheck = new Set<string>();
  #connections = new Map<string, object>();
  guard(serverId: string) {
    const token = this.#connections.get(serverId) ?? {};
    this.#connections.set(serverId, token);
    return () => this.#connections.get(serverId) === token;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  revision = () => this.#revision;

  page(serverId: string, taskId: string): SessionMark | undefined {
    return this.#pages.get(pageKey(serverId, taskId));
  }

  isListGone(serverId: string, agentId: string): boolean {
    return this.#lists.get(listKey(serverId, agentId)) === "gone";
  }

  /** `saved` does not bring back a page that the host no longer serves. */
  mark(serverId: string, taskId: string, mark: SessionMark) {
    const id = pageKey(serverId, taskId);
    const current = this.#pages.get(id);
    if (current === mark || (current === "gone" && mark === "saved")) return;
    this.#pages.set(id, mark);
    this.#emit();
  }

  confirmTask(serverId: string, taskId: string) {
    const id = pageKey(serverId, taskId);
    if (!this.#recheck.delete(id) || this.#pages.get(id) !== "gone") return;
    this.#pages.delete(id);
    this.#emit();
  }

  loseList(serverId: string, agentId: string, taskIds: readonly string[]) {
    this.#lists.set(listKey(serverId, agentId), "gone");
    for (const taskId of taskIds) this.#pages.set(pageKey(serverId, taskId), "gone");
    this.#emit();
  }

  /** A full reconnect missed events, so a confirmed page is only a saved copy until it is read again. */
  unconfirmServer(serverId: string) {
    this.#connections.delete(serverId);
    const prefix = `${serverId}\0`;
    let changed = false;
    // A reconnect can restore membership. Read the lists again before showing any refused page.
    for (const id of this.#lists.keys()) {
      if (id.startsWith(prefix)) {
        this.#lists.delete(id);
        changed = true;
      }
    }
    for (const [id, mark] of this.#pages) {
      if (mark === "gone" && id.startsWith(prefix)) this.#recheck.add(id);
      if (mark !== "current" || !id.startsWith(prefix)) continue;
      this.#pages.set(id, "saved");
      changed = true;
    }
    if (changed) this.#emit();
  }

  forgetServer(serverId: string) {
    this.#connections.delete(serverId);
    const prefix = `${serverId}\0`;
    let changed = false;
    for (const id of [...this.#pages.keys()]) {
      if (!id.startsWith(prefix)) continue;
      this.#recheck.delete(id);
      this.#pages.delete(id);
      changed = true;
    }
    for (const id of [...this.#lists.keys()]) {
      if (!id.startsWith(prefix)) continue;
      this.#lists.delete(id);
      changed = true;
    }
    if (changed) this.#emit();
  }

  /** Drops the previous account before the next one renders. No notify: the tree renders anyway. */
  clear() {
    this.#recheck.clear();
    this.#connections.clear();
    this.#pages.clear();
    this.#lists.clear();
    this.#revision += 1;
  }

  #emit() {
    this.#revision += 1;
    for (const listener of this.#listeners) listener();
  }
}

export const sessionMarks = new SessionFreshness();

const NO_REVISION = () => 0;

export function useSessionRevision(): number {
  return useSyncExternalStore(sessionMarks.subscribe, sessionMarks.revision, NO_REVISION);
}
