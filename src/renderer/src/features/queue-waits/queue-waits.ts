import { type AgentQueueWait, localQueueWaits } from "@pokebots/contracts/ipc";
import { createSignal, onSettled } from "solid-js";
import { queueWaitsPort } from "./queue-waits-port";

const NONE: AgentQueueWait[] = [];

/**
 * The messages that wait for their turn on each server, with `since` on the clock of this device. A
 * server is read when a view first asks for it, after each `queue-waits-changed`, and after its runtime
 * snapshot, which comes on each connect. A host that sends no change event is read after a queue change.
 */
export function createQueueWaits() {
  const [byServer, setByServer] = createSignal<Record<string, AgentQueueWait[]>>({});
  /** The servers that a view asked for. True while the host sends no change event. */
  const asked = new Map<string, boolean>();
  const reading = new Set<string>();
  const again = new Set<string>();
  let disposed = false;

  function read(serverId: string): void {
    if (disposed) return;
    if (reading.has(serverId)) {
      again.add(serverId);
      return;
    }
    reading.add(serverId);
    void queueWaitsPort()
      .agent.listQueueWaits(serverId)
      .then((result) => {
        if (disposed) return;
        asked.set(serverId, !result.live);
        setByServer((current) => ({ ...current, [serverId]: localQueueWaits(result) }));
      })
      // A server that is away keeps its last waits; its next connect reads them again.
      .catch(() => undefined)
      .finally(() => {
        reading.delete(serverId);
        if (again.delete(serverId)) read(serverId);
      });
  }

  onSettled(() => {
    const stop = queueWaitsPort().agent.onScopedEvent(({ serverId, event }) => {
      const polls = asked.get(serverId);
      if (polls === undefined) return;
      if (
        event.type === "queue-waits-changed" ||
        event.type === "runtime-snapshot" ||
        (polls && event.type === "queue-changed")
      )
        read(serverId);
    });
    return () => {
      disposed = true;
      stop();
    };
  });

  return {
    waits(serverId: string): AgentQueueWait[] {
      if (!asked.has(serverId)) {
        asked.set(serverId, false);
        queueMicrotask(() => read(serverId));
      }
      return byServer()[serverId] ?? NONE;
    },
  };
}
