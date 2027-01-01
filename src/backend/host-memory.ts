/**
 * How much memory the computer that runs Pokebots has left. Only a server gives one (hosted,
 * self-hosted or a container): one unit or container holds Pokebots, its browser tabs and every
 * provider process. The main process reads the system; this file has no Electron import, so the
 * backend can use it.
 */
export type HostMemoryLevel = "ok" | "low" | "critical";

export interface HostMemory {
  level(): HostMemoryLevel;
  /**
   * How many more turns can start now with the free memory, CPU and disk, less the turns that just
   * started. 0 while one of them is under pressure. Infinity when nothing can be read. It counts
   * resources, never chats. Absent: never limited.
   */
  startRoom?(): number;
  /**
   * The most turns with no person's message that the CPU and memory pressure allow now, or null for
   * no such limit. It falls under pressure and comes back one turn at a time. Absent: never limited.
   */
  backgroundTurnLimit?(): number | null;
  /**
   * Counts the memory of a turn that starts now, before its processes grow. Returns the release, for
   * a start that ends with no turn.
   */
  reserveTurn(): () => void;
  /** Called after each sample. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** True on a hosted server: its plan sets the memory, so the low-memory notice names the plan. */
  readonly hostedPlan: boolean;
}
