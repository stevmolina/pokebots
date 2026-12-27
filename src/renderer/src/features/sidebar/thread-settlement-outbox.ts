import {
  parseUpdateThreadSettlementInput,
  type ThreadSettlementPatch,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { z } from "zod";

const STORAGE_KEY = "openbot:thread-settlement-outbox:v1";
const outboxSchema = z.record(z.string(), z.array(z.unknown()));

/** The changes for this window when the storage is blocked or full. */
let memory: Record<string, ThreadSettlementPatch[]> = {};

/** Storage first: another window can have sent a change already. */
function read(): Record<string, ThreadSettlementPatch[]> {
  try {
    const stored = outboxSchema.parse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
    return Object.fromEntries(
      Object.entries(stored).map(([key, patches]) => [key, parseUpdateThreadSettlementInput({ patches }).patches]),
    );
  } catch {
    return memory;
  }
}

function write(key: string, patches: ThreadSettlementPatch[]): void {
  const { [key]: _replaced, ...rest } = read();
  memory = patches.length > 0 ? { ...rest, [key]: patches } : rest;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // This window still keeps the changes until it closes.
  }
}

/** The changes that the host of this server did not take yet. */
export function heldSettlementPatches(key: string): ThreadSettlementPatch[] {
  return read()[key] ?? [];
}

/** Keeps changes until the host takes them. A later change of a chat adds to its earlier one. */
export function holdSettlementPatches(key: string, patches: readonly ThreadSettlementPatch[]): void {
  const held = new Map(
    heldSettlementPatches(key).map((patch) => [threadSettlementKey(patch.agentId, patch.threadId), patch]),
  );
  for (const patch of patches) {
    const id = threadSettlementKey(patch.agentId, patch.threadId);
    held.set(id, { ...held.get(id), ...patch });
  }
  write(key, [...held.values()]);
}

/** Drops the changes that the host answered. A chat that changed again after the request stays. */
export function releaseSettlementPatches(key: string, sent: readonly ThreadSettlementPatch[]): void {
  const answered = new Set(sent.map((patch) => JSON.stringify(patch)));
  write(
    key,
    heldSettlementPatches(key).filter((patch) => !answered.has(JSON.stringify(patch))),
  );
}
