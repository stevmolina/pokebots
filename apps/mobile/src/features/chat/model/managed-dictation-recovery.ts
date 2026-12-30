import { create } from "zustand";
import type { ManagedDictationRecording } from "./managed-dictation";

interface Recovery {
  serverId: string;
  recording: ManagedDictationRecording;
}

interface PendingRecordings {
  /** Prevent an unmount from restoring audio after an account change. */
  generation: number;
  entries: ReadonlyMap<string, Recovery>;
  serverVersions: ReadonlyMap<string, number>;
}

/** Like the composer draft, pending audio stays in this phone's app memory across chat navigation. */
export const usePendingDictations = create<PendingRecordings>(() => ({
  generation: 0,
  entries: new Map(),
  serverVersions: new Map(),
}));

export function clearPendingDictations(): void {
  usePendingDictations.setState(({ generation }) => ({
    generation: generation + 1,
    entries: new Map(),
    serverVersions: new Map(),
  }));
}

export function deleteServerDictations(serverIds: ReadonlySet<string>): void {
  usePendingDictations.setState(({ entries, serverVersions }) => {
    const versions = new Map(serverVersions);
    for (const id of serverIds) versions.set(id, (versions.get(id) ?? 0) + 1);
    return {
      entries: new Map([...entries].filter(([, entry]) => !serverIds.has(entry.serverId))),
      serverVersions: versions,
    };
  });
}

export function savePendingDictation(
  key: string,
  serverId: string,
  generation: number,
  serverVersion: number,
  recording: ManagedDictationRecording,
): void {
  usePendingDictations.setState((state) => {
    if (state.generation !== generation || (state.serverVersions.get(serverId) ?? 0) !== serverVersion) return state;
    return { entries: new Map(state.entries).set(key, { serverId, recording }) };
  });
}

export function removePendingDictation(key: string, recording: ManagedDictationRecording): void {
  usePendingDictations.setState((state) => {
    if (state.entries.get(key)?.recording !== recording) return state;
    const entries = new Map(state.entries);
    entries.delete(key);
    return { entries };
  });
}
