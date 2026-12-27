// `scripts/mobile-startup-server-e2e.ts` runs this hook, so it imports no native module.
import { useCallback, useEffect, useRef, useState } from "react";
import { FOREGROUND_ATTEMPT_MS } from "@/features/workspace/model/connection-waits";
import type { MobileServer } from "@/features/workspace/model/workspace-types";

/** How long the app waits at start for the first server before it opens a server that is online. */
const STARTUP_SERVER_WAIT_MS = 4_000;
/**
 * How long the app waits at start for the server that the user opened last. A far server can need 6 to
 * 10 seconds. This is the time that one connection attempt gets on a return to the app: an attempt that
 * takes longer counts as failed there, so the start does not wait longer for it.
 */
const LAST_SERVER_WAIT_MS = FOREGROUND_ATTEMPT_MS;

interface StartupServerInput {
  servers: readonly MobileServer[];
  activeServerId: string | null;
  lastServerId: string | null;
  foreground: boolean;
  sortByPreference(servers: readonly MobileServer[]): MobileServer[];
  /** Opens another server than the start server. Not a choice of the user, so it is not saved. */
  open(serverId: string): void;
}

/**
 * The app starts on the server that the user opened last, else on the first server of the list. When
 * that server does not connect soon, such as a computer that sleeps, the first server that is online
 * opens instead. The saved order stays. Returns a function that ends this, for a selection by the user.
 *
 * The start server online ends this too. A hosted server stays selected: it starts only while it is
 * selected, and a start takes longer than this wait. A start server that the phone shows from its cache
 * looks online in its quiet first attempt (`resuming`). That look does not end this, and the server
 * keeps that attempt: the app opens another server only after it.
 */
export function useStartupServer({
  servers,
  activeServerId,
  lastServerId,
  foreground,
  sortByPreference,
  open,
}: StartupServerInput): () => void {
  const pending = useRef(true);
  const [waitedMs, setWaitedMs] = useState(0);
  // The wait starts when the list of servers arrives, because the connections start then. The
  // background stops the attempts, so a return to the app starts the wait again.
  const waiting = foreground && servers.some((server) => server.id === activeServerId);
  useEffect(() => {
    if (!waiting) {
      setWaitedMs(0);
      return;
    }
    const timers = [STARTUP_SERVER_WAIT_MS, LAST_SERVER_WAIT_MS].map((ms) => setTimeout(() => setWaitedMs(ms), ms));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [waiting]);
  useEffect(() => {
    if (!pending.current) return;
    const active = servers.find((server) => server.id === activeServerId);
    if (active?.state === "online" || active?.hosted === true) {
      pending.current = false;
      return;
    }
    if (!foreground || active?.resuming === true) return;
    const failed = active?.state === "offline" || active?.state === "error";
    // Signal holds the attempt of a host that is not connected with no deadline, so its server stays
    // "connecting". The longer wait is only for a host that can answer.
    const limitMs =
      activeServerId === lastServerId && active?.hostOffline !== true ? LAST_SERVER_WAIT_MS : STARTUP_SERVER_WAIT_MS;
    if (!failed && waitedMs < limitMs) return;
    const online = sortByPreference(servers).find((server) => server.state === "online");
    if (!online) return;
    pending.current = false;
    open(online.id);
  }, [servers, activeServerId, lastServerId, foreground, waitedMs, sortByPreference, open]);
  return useCallback(() => {
    pending.current = false;
  }, []);
}
