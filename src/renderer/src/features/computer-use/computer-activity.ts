import type { AvatarColor, AvatarHue, RemoteComputerSession, SessionRunnerSession } from "@pokebots/contracts/ipc";
import { toast } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, onCleanup, onSettled } from "solid-js";
import { computerUsePort } from "./computer-use-port";
import { createSessionRunnerState } from "./use-session-runner";

export type ComputerActivityKind = "control" | "chat";

/** Minimal avatar identity used to render a bot's own mascot in the sidebar activity dock. */
export interface ComputerActivityAvatar {
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor: AvatarColor | null;
  avatarUrl: string | null;
}

export interface ComputerActivityAvatarSource {
  serverId: string;
  agents: readonly {
    name: string;
    avatarSeed: string;
    avatarHue?: AvatarHue | null | undefined;
    avatarColor?: AvatarColor | null | undefined;
    avatarUrl?: string | null | undefined;
  }[];
}

export interface ComputerActivityAvatarLookup {
  byServer: ReadonlyMap<string, ReadonlyMap<string, ComputerActivityAvatar>>;
  byName: ReadonlyMap<string, ComputerActivityAvatar>;
}

/** Summary counts shown on the collapsed sidebar activity bar. */
export interface ComputerActivitySummary {
  totalCount: number;
  screenCount: number;
  busyScreenCount: number;
  anyBusy: boolean;
}

/** What one bot (or joined server fallback) does on this computer now. */
export interface ComputerActivityEntry {
  key: string;
  serverId: string;
  serverName: string;
  /** Unique active bot names for this entry, newest first. Empty when an older host sent none. */
  agentNames: string[];
  /** Compact display name: "Pokedev", "Pokedev +1", or serverName fallback. */
  actorLabel: string;
  /** True when no bot names were reported and actorLabel falls back to serverName. */
  usesServerFallback: boolean;
  /** Active capabilities for this row: ["control"], ["chat"], or ["control", "chat"]. */
  kinds: readonly ComputerActivityKind[];
  /** False while the session waits between two steps. */
  busy: boolean;
}

export interface ComputerActivity {
  entries: () => readonly ComputerActivityEntry[];
  describe: (entry: ComputerActivityEntry) => string;
  tooltip: (entry: ComputerActivityEntry) => string;
  stop: (entry: ComputerActivityEntry, kind?: ComputerActivityKind) => Promise<void>;
  stopAll: () => Promise<void>;
  isStopping: (key: string) => boolean;
  isStoppingAll: () => boolean;
}

export function summarizeComputerActivity(entries: readonly ComputerActivityEntry[]): ComputerActivitySummary {
  let screenCount = 0;
  let busyScreenCount = 0;
  let anyBusy = false;
  for (const entry of entries) {
    if (entry.busy) anyBusy = true;
    if (entry.kinds.includes("control")) {
      screenCount += 1;
      if (entry.busy) busyScreenCount += 1;
    }
  }
  return {
    totalCount: entries.length,
    screenCount,
    busyScreenCount,
    anyBusy,
  };
}

export function buildComputerActivityAvatarLookup(
  sources: readonly ComputerActivityAvatarSource[],
): ComputerActivityAvatarLookup {
  const byServer = new Map<string, Map<string, ComputerActivityAvatar>>();
  const byName = new Map<string, ComputerActivityAvatar>();
  for (const source of sources) {
    let serverMap = byServer.get(source.serverId);
    if (!serverMap) {
      serverMap = new Map();
      byServer.set(source.serverId, serverMap);
    }
    for (const agent of source.agents) {
      const normalized = agent.name.trim().toLowerCase();
      if (!normalized) continue;
      const avatar: ComputerActivityAvatar = {
        avatarSeed: agent.avatarSeed,
        avatarHue: agent.avatarHue ?? null,
        avatarColor: agent.avatarColor ?? null,
        avatarUrl: agent.avatarUrl ?? null,
      };
      if (!serverMap.has(normalized)) serverMap.set(normalized, avatar);
      if (!byName.has(normalized)) byName.set(normalized, avatar);
    }
  }
  return { byServer, byName };
}

export function resolveComputerActivityAvatar(
  entry: Pick<ComputerActivityEntry, "serverId" | "agentNames" | "usesServerFallback">,
  lookup: ComputerActivityAvatarLookup,
): ComputerActivityAvatar | undefined {
  if (entry.usesServerFallback || entry.agentNames.length === 0) return undefined;
  const first = entry.agentNames[0]?.trim().toLowerCase();
  if (!first) return undefined;
  return lookup.byServer.get(entry.serverId)?.get(first) ?? lookup.byName.get(first);
}

function uniqueNames(names: Iterable<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const trimmed = raw?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function formatActorLabel(
  agentNames: readonly string[],
  serverName: string,
): {
  actorLabel: string;
  usesServerFallback: boolean;
} {
  if (agentNames.length === 0) return { actorLabel: serverName, usesServerFallback: true };
  if (agentNames.length === 1) return { actorLabel: agentNames[0] ?? serverName, usesServerFallback: false };
  return { actorLabel: `${agentNames[0]} +${agentNames.length - 1}`, usesServerFallback: false };
}

function sameActorSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  if (left.length === 0) return true;
  const set = new Set(left);
  return right.every((name) => set.has(name));
}

/**
 * Builds compact sidebar activity rows from remote computer control sessions and local runner chat
 * sessions. When one server has both screen control and chat for the same bot(s) (or both unnamed),
 * they merge into a single row so the sidebar never repeats the same server twice.
 */
export function buildComputerActivityEntries(
  remote: readonly RemoteComputerSession[],
  chatSessions: readonly SessionRunnerSession[],
): ComputerActivityEntry[] {
  const controlByServer = new Map<string, { serverName: string; agentNames: string[]; busy: boolean }>();
  for (const session of remote) {
    const existing = controlByServer.get(session.serverId);
    const agentNames = uniqueNames([...(existing?.agentNames ?? []), ...(session.agentNames ?? [])]);
    controlByServer.set(session.serverId, {
      serverName: session.serverName,
      agentNames,
      busy: session.busy || existing?.busy === true,
    });
  }

  const chatByServer = new Map<string, { serverName: string; sessions: SessionRunnerSession[] }>();
  for (const session of chatSessions) {
    const existing = chatByServer.get(session.serverId);
    if (existing) {
      existing.serverName = session.serverName;
      existing.sessions.push(session);
    } else {
      chatByServer.set(session.serverId, { serverName: session.serverName, sessions: [session] });
    }
  }

  const serverOrder = new Set<string>([...controlByServer.keys(), ...chatByServer.keys()]);
  const entries: ComputerActivityEntry[] = [];

  for (const serverId of serverOrder) {
    const control = controlByServer.get(serverId);
    const chatGroup = chatByServer.get(serverId);
    const chat = chatGroup
      ? {
          serverName: chatGroup.serverName,
          agentNames: uniqueNames(
            [...chatGroup.sessions].sort((a, b) => b.startedAt - a.startedAt).map((session) => session.agentName),
          ),
          busy: chatGroup.sessions.some((session) => session.busy),
        }
      : undefined;

    if (control && chat && sameActorSet(control.agentNames, chat.agentNames)) {
      const serverName = control.serverName || chat.serverName;
      const agentNames = control.agentNames.length > 0 ? control.agentNames : chat.agentNames;
      const { actorLabel, usesServerFallback } = formatActorLabel(agentNames, serverName);
      entries.push({
        key: `both:${serverId}`,
        serverId,
        serverName,
        agentNames,
        actorLabel,
        usesServerFallback,
        kinds: ["control", "chat"],
        busy: control.busy || chat.busy,
      });
      continue;
    }

    if (control) {
      const { actorLabel, usesServerFallback } = formatActorLabel(control.agentNames, control.serverName);
      entries.push({
        key: `control:${serverId}`,
        serverId,
        serverName: control.serverName,
        agentNames: control.agentNames,
        actorLabel,
        usesServerFallback,
        kinds: ["control"],
        busy: control.busy,
      });
    }

    if (chat) {
      const { actorLabel, usesServerFallback } = formatActorLabel(chat.agentNames, chat.serverName);
      entries.push({
        key: `chat:${serverId}`,
        serverId,
        serverName: chat.serverName,
        agentNames: chat.agentNames,
        actorLabel,
        usesServerFallback,
        kinds: ["chat"],
        busy: chat.busy,
      });
    }
  }

  return entries;
}

/**
 * The joined servers that act on this computer. An entry stays for the whole session, not only while
 * a request runs: an agent pauses between steps, and an entry that comes and goes takes its Stop
 * button away from under the pointer. Main ends a session two minutes after its last request.
 */
export function createComputerActivity() {
  const { t } = useText();
  const [remote, setRemote] = createSignal<RemoteComputerSession[]>([]);
  const [stopping, setStopping] = createSignal<ReadonlySet<string>>(new Set());
  const [stoppingAll, setStoppingAll] = createSignal(false);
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

  const entries = createMemo(() => buildComputerActivityEntries(remote(), runner.sessions()));

  /** Ends one or both sessions of the server and turns the switch off so it cannot restart itself. */
  async function stop(entry: ComputerActivityEntry, kind?: ComputerActivityKind): Promise<void> {
    if (stopping().has(entry.key)) return;
    const targets = kind ? [kind] : entry.kinds;
    setStopping((current) => new Set(current).add(entry.key));
    try {
      const port = computerUsePort().computerUse;
      for (const target of targets) {
        if (target === "control") await port.stopRemoteSession(entry.serverId);
        else await port.stopSessionRunnerSessions(entry.serverId);
      }
      if (runner.isDisposed()) return;
      for (const target of targets) {
        if (target === "control")
          setRemote((current) => current.filter((session) => session.serverId !== entry.serverId));
        else runner.setSessions((current) => current.filter((session) => session.serverId !== entry.serverId));
      }
      toast.success(t("computerUse.activity.stopped", { server: entry.serverName }));
    } catch (error) {
      toast.error(t("computerUse.activity.stopFailed", { server: entry.serverName }), { error });
    } finally {
      if (!runner.isDisposed()) setStopping((current) => new Set([...current].filter((key) => key !== entry.key)));
    }
  }

  /** Ends every active remote session on this computer. */
  async function stopAll(): Promise<void> {
    if (stoppingAll()) return;
    const current = entries();
    if (current.length === 0) return;
    setStoppingAll(true);
    try {
      await Promise.allSettled(current.map((entry) => stop(entry)));
    } finally {
      if (!runner.isDisposed()) setStoppingAll(false);
    }
  }

  const describe = (entry: ComputerActivityEntry) => {
    if (entry.kinds.length > 1) return t("computerUse.activity.screenAndChat");
    return entry.kinds[0] === "chat" ? t("computerUse.activity.chat") : t("computerUse.activity.screen");
  };

  const tooltip = (entry: ComputerActivityEntry) => {
    const actors = entry.agentNames.length > 0 ? entry.agentNames.join(", ") : entry.serverName;
    const who = entry.usesServerFallback
      ? entry.serverName
      : t("computerUse.activity.onServer", { actor: actors, server: entry.serverName });
    return `${who} · ${describe(entry)}`;
  };

  return {
    entries,
    describe,
    tooltip,
    stop,
    stopAll,
    isStopping: (key: string) => stopping().has(key),
    isStoppingAll: () => stoppingAll(),
  };
}
