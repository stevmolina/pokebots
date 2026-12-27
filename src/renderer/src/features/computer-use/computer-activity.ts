import type { RemoteComputerSession } from "@pokebots/contracts/ipc";
import { toast } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, onCleanup, onSettled } from "solid-js";
import { usePlatform } from "../../platform";
import { computerUsePort } from "./computer-use-port";
import { createSessionRunnerState } from "./use-session-runner";

/** What one joined server does on this computer now. */
export interface ComputerActivityEntry {
  key: string;
  serverId: string;
  serverName: string;
  /** "control": its agents use the screen or run commands. "chat": its bots run a chat here. */
  kind: "control" | "chat";
  /** False while the session waits between two steps. */
  busy: boolean;
}

export type ComputerActivity = ReturnType<typeof createComputerActivity>;

/**
 * The joined servers that act on this computer. An entry stays for the whole session, not only while
 * a request runs: an agent pauses between steps, and an entry that comes and goes takes its Stop
 * button away from under the pointer. Main ends a session two minutes after its last request.
 */
export function createComputerActivity() {
  const { t } = useText();
  const platform = usePlatform();
  const [remote, setRemote] = createSignal<RemoteComputerSession[]>([]);
  const [stopping, setStopping] = createSignal<ReadonlySet<string>>(new Set());
  const runner = createSessionRunnerState({ sessions: true });
  const { computerUse } = computerUsePort();

  const stopListening = computerUse.onRemoteSessions((next) => {
    if (!runner.isDisposed()) setRemote(next);
  });
  onSettled(() => {
    void computerUse
      .getRemoteSessions()
      .then((next) => {
        if (!runner.isDisposed()) setRemote(next);
      })
      .catch(() => undefined);
  });
  onCleanup(stopListening);

  const entries = createMemo(() => {
    const byKey = new Map<string, ComputerActivityEntry>();
    const add = (kind: ComputerActivityEntry["kind"], session: Omit<ComputerActivityEntry, "key" | "kind">) => {
      const key = `${kind}:${session.serverId}`;
      const busy = session.busy || byKey.get(key)?.busy === true;
      byKey.set(key, { key, kind, serverId: session.serverId, serverName: session.serverName, busy });
    };
    for (const session of remote()) add("control", session);
    for (const session of runner.sessions()) add("chat", session);
    return [...byKey.values()];
  });

  /** Ends the sessions of the server and turns its switch off, so it cannot start again by itself. */
  async function stop(entry: ComputerActivityEntry): Promise<void> {
    if (stopping().has(entry.key)) return;
    setStopping((current) => new Set(current).add(entry.key));
    try {
      const port = computerUsePort().computerUse;
      if (entry.kind === "control") await port.stopRemoteSession(entry.serverId);
      else await port.stopSessionRunnerSessions(entry.serverId);
      if (runner.isDisposed()) return;
      if (entry.kind === "control")
        setRemote((current) => current.filter((session) => session.serverId !== entry.serverId));
      else runner.setSessions((current) => current.filter((session) => session.serverId !== entry.serverId));
      toast.success(t("computerUse.activity.stopped", { server: entry.serverName }));
    } catch (error) {
      toast.error(t("computerUse.activity.stopFailed", { server: entry.serverName }), { error });
    } finally {
      if (!runner.isDisposed()) setStopping((current) => new Set([...current].filter((key) => key !== entry.key)));
    }
  }

  const describe = (entry: ComputerActivityEntry) => {
    if (entry.kind === "chat") return t("computerUse.activity.runningChat");
    return platform.appInfo()?.platform === "darwin"
      ? t("computerUse.activity.usingMac")
      : t("computerUse.activity.usingComputer");
  };

  return { entries, describe, stop, isStopping: (key: string) => stopping().has(key) };
}
