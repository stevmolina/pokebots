import { z } from "zod";
import type { PeerStorage } from "./storage";
import { safeText, type ThreadInfo, threadInfo } from "./transfer";
export interface SharedAgent {
  id: string;
  name: string;
  instructions: string;
  model: string;
  skills: Record<string, string>;
  memory: Record<string, string>;
}

const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/u)
  .refine((s) => !Object.hasOwn(Object.prototype, s));
const clean = (limit: number) => z.string().max(limit).refine(safeText);
const settings = z.strictObject({
  name: clean(200).min(1),
  instructions: clean(20000),
  model: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u)
    .refine(safeText),
});
const edit = z.discriminatedUnion("kind", [
  z.strictObject({ agentId: id, kind: z.literal("settings"), value: settings.nullable() }),
  z.strictObject({ agentId: id, kind: z.enum(["memory", "skill"]), key: id, value: clean(20000).nullable() }),
]);
const version = z.strictObject({ change: edit, by: id, clock: z.record(id, z.int().nonnegative()) });
const snapshot = z.strictObject({
  machine: id,
  sequence: z.int().nonnegative(),
  changes: z.array(version).max(5000),
  threads: z.array(threadInfo).max(5000),
});
const disk = snapshot.extend({ remoteSequence: z.int(), conflicts: z.array(version).max(200) });
type Version = z.infer<typeof version>;
type Change = z.infer<typeof edit>;
function key(change: Change) {
  return [change.agentId, change.kind, change.kind === "settings" ? "" : change.key].join(":");
}
function includes(a: Version, b: Version) {
  return Object.entries(b.clock).every(([author, rev]) => (a.clock[author] ?? 0) >= rev);
}

// Two peers, one register per setting group, skill or memory. A null value is a durable deletion.
// Concurrent edits keep both values for review. A delete wins a tie, then the machine id decides.
export class PeerSync {
  #data: z.infer<typeof disk>;
  constructor(
    private readonly db: PeerStorage,
    private readonly machineId: string,
  ) {
    this.#data = disk.parse(
      db.read("sync") ?? {
        machine: machineId,
        sequence: 0,
        changes: [],
        threads: [],
        remoteSequence: -1,
        conflicts: [],
      },
    );
  }
  #save(next: z.infer<typeof disk>) {
    if (
      next.changes.length > 5000 ||
      next.threads.length > 5000 ||
      Buffer.byteLength(JSON.stringify(next)) > 16 * 1024 * 1024
    )
      throw new Error("Sync limit");
    this.db.write("sync", next);
    this.#data = next;
  }
  edit(input: unknown) {
    const change = edit.parse(input);
    const changes = new Map(this.#data.changes.map((row) => [key(row.change), row]));
    const clock = { ...changes.get(key(change))?.clock };
    clock[this.machineId] = (clock[this.machineId] ?? 0) + 1;
    changes.set(key(change), { change, by: this.machineId, clock });
    this.#save({ ...this.#data, changes: [...changes.values()] });
  }
  agents() {
    const agents = new Map<string, SharedAgent>();
    for (const { change } of this.#data.changes) {
      if (change.kind === "settings" && change.value)
        agents.set(change.agentId, { id: change.agentId, ...change.value, skills: {}, memory: {} });
    }
    for (const { change } of this.#data.changes) {
      const agent = agents.get(change.agentId);
      if (agent && change.kind !== "settings" && change.value !== null) {
        const fields = change.kind === "skill" ? agent.skills : agent.memory;
        fields[change.key] = change.value;
      }
    }
    return [...agents.values()];
  }
  publish(threads: ThreadInfo[]) {
    const local = threads.filter((t) => t.status !== "moved");
    const remote = this.#data.threads.filter((t) => t.owner !== this.machineId && !local.some((l) => l.id === t.id));
    const next = [...local, ...remote];
    if (JSON.stringify(next) !== JSON.stringify(this.#data.threads))
      this.#save({ ...this.#data, sequence: this.#data.sequence + 1, threads: next });
  }
  directory() {
    return this.#data.threads;
  }
  snapshot() {
    const { machine, sequence, changes, threads } = this.#data;
    return { machine, sequence, changes, threads: threads.filter((t) => t.owner === machine) };
  }
  merge(input: unknown, source: string) {
    const data = snapshot.parse(input);
    if (data.machine !== source || source === this.machineId) throw new Error("Invalid peer");
    const changes = new Map(this.#data.changes.map((row) => [key(row.change), row]));
    const conflicts = [...this.#data.conflicts];
    for (const remote of data.changes) {
      const k = key(remote.change);
      const local = changes.get(k);
      if (!local || (!includes(local, remote) && includes(remote, local))) {
        changes.set(k, remote);
        continue;
      }
      if (includes(local, remote)) continue;
      const remoteWins = local.change.value !== null && (remote.change.value === null || remote.by > local.by);
      const winner = remoteWins ? remote : local;
      conflicts.push(remoteWins ? local : remote);
      const clock = { ...local.clock };
      for (const [author, rev] of Object.entries(remote.clock)) clock[author] = Math.max(clock[author] ?? 0, rev);
      changes.set(k, { ...winner, clock });
    }
    const next = { ...this.#data, changes: [...changes.values()], conflicts: conflicts.slice(-200) };
    // A frozen local transfer hides the remote row until confirmation. Apply the same
    // directory again after confirmation, even when the destination did not change.
    if (data.sequence >= next.remoteSequence) {
      const local = next.threads.filter((t) => t.owner === this.machineId);
      next.threads = [...local, ...data.threads.filter((t) => t.owner === source && !local.some((l) => l.id === t.id))];
      next.remoteSequence = data.sequence;
    }
    if (JSON.stringify(next) !== JSON.stringify(this.#data)) this.#save(next);
  }
  conflicts() {
    return this.#data.conflicts;
  }
}
