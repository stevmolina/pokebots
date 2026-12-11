import type { SessionRunnerServer, SessionRunnerSession } from "@pokebots/contracts/ipc";
import { createSignal, onCleanup, onSettled } from "solid-js";
import { computerUsePort } from "./computer-use-port";

/**
 * The joined servers whose bots may run sessions on this computer, and the sessions that run here now.
 * Main sends each change. Make it in the owner that shows them: it stops listening with that owner.
 */
export function createSessionRunnerState(options: { servers?: boolean; sessions?: boolean }) {
  const [servers, setServers] = createSignal<SessionRunnerServer[]>([]);
  const [sessions, setSessions] = createSignal<SessionRunnerSession[]>([]);
  const [failed, setFailed] = createSignal(false);
  let disposed = false;
  const { computerUse } = computerUsePort();
  const stops = [
    options.servers
      ? computerUse.onSessionRunnerServers((next) => {
          if (!disposed) setServers(next);
        })
      : undefined,
    options.sessions
      ? computerUse.onSessionRunnerSessions((next) => {
          if (!disposed) setSessions(next);
        })
      : undefined,
  ];
  onSettled(() => {
    if (options.servers)
      void computerUse
        .listSessionRunnerServers()
        .then((next) => {
          if (!disposed) setServers(next);
        })
        .catch(() => {
          if (!disposed) setFailed(true);
        });
    if (options.sessions)
      void computerUse
        .getSessionRunnerSessions()
        .then((next) => {
          if (!disposed) setSessions(next);
        })
        .catch(() => undefined);
  });
  onCleanup(() => {
    disposed = true;
    for (const stop of stops) stop?.();
  });
  return {
    servers,
    sessions,
    /** The list of servers could not be read. */
    failed,
    setServers,
    setSessions,
    isDisposed: () => disposed,
  };
}
