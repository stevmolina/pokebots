import { type AgentSteerWait, localSteerWaits } from "@pokebots/contracts/ipc";
import { createSignal, onSettled } from "solid-js";
import { queueWaitsPort } from "./queue-waits-port";

/**
 * The steered messages of one server that a running turn did not read yet, with `since` on the clock of
 * this device. They are read at the start, after each `steer-waits-changed`, and after the runtime
 * snapshot, which comes on each connect. An older host has none, so no status and no action show.
 */
export function createSteerWaits(serverId: string) {
  const [waits, setWaits] = createSignal<AgentSteerWait[]>([]);
  let reading = false;
  let again = false;
  let disposed = false;

  function read(): void {
    if (disposed) return;
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    void queueWaitsPort()
      .agent.listSteerWaits(serverId)
      .then((result) => {
        if (!disposed) setWaits(localSteerWaits(result));
      })
      // A server that is away keeps its last waits; its next connect reads them again.
      .catch(() => undefined)
      .finally(() => {
        reading = false;
        if (!again) return;
        again = false;
        read();
      });
  }

  onSettled(() => {
    const stop = queueWaitsPort().agent.onScopedEvent((scoped) => {
      if (scoped.serverId !== serverId) return;
      if (scoped.event.type === "steer-waits-changed" || scoped.event.type === "runtime-snapshot") read();
    });
    read();
    return () => {
      disposed = true;
      stop();
    };
  });

  return {
    waits,
    sendNow: ({ agentId, deliveryId, turnId }: AgentSteerWait): Promise<void> =>
      queueWaitsPort().agent.sendSteerNow({ agentId, deliveryId, expectedTurnId: turnId }, serverId),
  };
}
