import type { AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import { agentsOfLostParents } from "@pokebots/team-client/chat-lineage";
import { mergeTaskList } from "./agent-tasks-state";

interface ListRead {
  /** The newest event of the agent, as the host sent it. */
  event: AgentTasksSnapshot | undefined;
  /** The event came after the read started, so its threads are newer than the answer. */
  newer: boolean;
  /** A change came during the read that the answer can miss. */
  again: boolean;
}

export interface BackgroundTaskEventsOptions {
  /** The stored lists of a server, by agent. */
  snapshots: (serverId: string) => Readonly<Record<string, AgentTasksSnapshot>> | undefined;
  store: (serverId: string, snapshot: AgentTasksSnapshot) => void;
  /** Reads the list of an agent. Undefined when the answer has no use any more, for example after a server switch. */
  read: (serverId: string, agentId: string) => Promise<AgentTasksSnapshot | undefined>;
}

/**
 * Keeps the thread lists of a server that is not open current from its events. An event does not say what a
 * thread is for, so a new thread waits for a read of the list, and a change that can change the purpose
 * starts one. One read of an agent runs at a time, and progress lines start none.
 */
export function createBackgroundTaskEvents(options: BackgroundTaskEventsOptions) {
  const reads = new Map<string, ListRead>();

  function readList(serverId: string, agentId: string, event?: AgentTasksSnapshot): void {
    const key = JSON.stringify([serverId, agentId]);
    const running = reads.get(key);
    if (running) {
      running.again = true;
      return;
    }
    const read: ListRead = { event, newer: false, again: false };
    reads.set(key, read);
    const held = () => options.snapshots(serverId)?.[agentId];
    void options
      .read(serverId, agentId)
      .then(
        (listed) => {
          if (!listed) return;
          // A list with no purposes, after a failed read of them, keeps the known ones.
          const fresh = { ...listed, tasks: mergeTaskList(listed, held()).tasks };
          if (!read.newer || !read.event) return options.store(serverId, fresh);
          const { tasks, unplaced } = mergeTaskList(read.event, fresh, true);
          if (unplaced.length > 0) read.again = true;
          options.store(serverId, { ...read.event, tasks });
        },
        () => {
          read.again = false;
          // Nothing says what the new threads are for, so they show. Their next change starts the read again.
          const stored = held();
          if (read.event && stored)
            options.store(serverId, { ...read.event, tasks: mergeTaskList(read.event, stored).tasks });
        },
      )
      .finally(() => {
        reads.delete(key);
        if (read.again) readList(serverId, agentId, read.event);
      });
  }

  /** Stores the list of an event. `purposed`: the host serves `agent-thread-purpose-v1`. */
  return function applyTaskList(serverId: string, snapshot: AgentTasksSnapshot, purposed: boolean): void {
    const { agentId } = snapshot;
    const lists = options.snapshots(serverId) ?? {};
    const previous = lists[agentId];
    const { tasks, unplaced, stalePurpose } = mergeTaskList(snapshot, previous, purposed);
    const lostParents = agentsOfLostParents(() => Object.values(lists), previous, snapshot);
    options.store(serverId, { ...snapshot, tasks });
    const running = reads.get(JSON.stringify([serverId, agentId]));
    if (running) {
      running.event = snapshot;
      running.newer = true;
      if (stalePurpose) running.again = true;
    } else if (unplaced.length > 0 || stalePurpose) readList(serverId, agentId, snapshot);
    for (const lost of lostParents) readList(serverId, lost);
  };
}
