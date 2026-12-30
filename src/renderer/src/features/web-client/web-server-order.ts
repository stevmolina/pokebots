import { z } from "zod";

type ServerOrderStorage = Pick<Storage, "getItem" | "setItem">;

const serverOrderSchema = z.array(z.string().trim().min(1));

function serverOrderKey(accountId: string): string {
  return `openbot.web.server-order:${accountId}`;
}

/** The rail order that this browser keeps for one account. Mobile keeps its own order the same way. */
export function readWebServerOrder(accountId: string, storage: ServerOrderStorage = window.localStorage): string[] {
  try {
    const parsed = serverOrderSchema.safeParse(JSON.parse(storage.getItem(serverOrderKey(accountId)) ?? "[]"));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function writeWebServerOrder(
  accountId: string,
  hostIds: readonly string[],
  storage: ServerOrderStorage = window.localStorage,
): void {
  try {
    storage.setItem(serverOrderKey(accountId), JSON.stringify(hostIds));
  } catch {
    // A UI preference must not block navigation when browser storage is unavailable.
  }
}

function machineViewKey(accountId: string): string {
  return `openbot.web.single-machine:${accountId}`;
}

/** A saved machine never narrows a different connection opened by a link or chat history. */
export function webShowsAllMachines(
  hosts: readonly { id: string }[],
  activeId: string | undefined,
  singleMachine: string | null,
): boolean {
  return hosts.length > 0 && (activeId !== singleMachine || !hosts.some((host) => host.id === singleMachine));
}

/** One machine the account chose deliberately. Empty storage means All machines. */
export function readWebSingleMachine(accountId: string, storage?: ServerOrderStorage): string | null {
  try {
    return (storage ?? window.localStorage).getItem(machineViewKey(accountId)) || null;
  } catch {
    return null;
  }
}

export function writeWebSingleMachine(accountId: string, hostId: string | null, storage?: ServerOrderStorage): void {
  try {
    (storage ?? window.localStorage).setItem(machineViewKey(accountId), hostId ?? "");
  } catch {
    // When storage is unavailable, the choice still applies in this tab.
  }
}

/** Saved hosts come first. A host without a saved position keeps its directory order at the end. */
export function orderWebHosts<T extends { hostId: string }>(hosts: readonly T[], order: readonly string[]): T[] {
  const position = new Map(order.map((id, index) => [id, index]));
  return hosts
    .map((host, index) => ({ host, rank: position.get(host.hostId) ?? order.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ host }) => host);
}
