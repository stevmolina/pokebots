import { createSignal } from "solid-js";

/**
 * The order of the top folders in the "All machines" view. The folders come from more than one server,
 * and no server knows the folders of another, so this device keeps the order that mixes them.
 *
 * The order says which places in the list belong to which server. The folders of one server always show
 * in the order of that server, so a change from another device still shows here.
 */

/** Adds each folder of `defaults` that `saved` does not have, next to the folders of its server. */
function completeOrder(
  saved: readonly string[],
  defaults: readonly string[],
  serverOf: (id: string) => string | undefined,
): string[] {
  const result = [...new Set(saved)];
  const known = new Set(result);
  for (const [index, id] of defaults.entries()) {
    if (known.has(id)) continue;
    const sameServer = (other: string) => known.has(other) && serverOf(other) === serverOf(id);
    const previous = defaults.slice(0, index).findLast(sameServer);
    const next = defaults.slice(index + 1).find(sameServer);
    if (previous !== undefined) result.splice(result.indexOf(previous) + 1, 0, id);
    else if (next !== undefined) result.splice(result.indexOf(next), 0, id);
    else result.push(id);
    known.add(id);
  }
  return result;
}

/** The top folders in view order. `defaults` has them server by server, each in the order of its server. */
export function orderAllMachinesFolders(
  saved: readonly string[],
  defaults: readonly string[],
  serverOf: (id: string) => string | undefined,
): string[] {
  const shown = new Set(defaults);
  const queues = new Map<string | undefined, string[]>();
  for (const id of defaults) queues.set(serverOf(id), [...(queues.get(serverOf(id)) ?? []), id]);
  return completeOrder(saved, defaults, serverOf)
    .filter((id) => shown.has(id))
    .map((id) => queues.get(serverOf(id))?.shift() ?? id);
}

/**
 * The order to save so that the view shows `next`. A saved folder that is not on screen keeps its place,
 * because its server can be offline. `isGone` names the saved folders that no longer exist.
 */
export function savedAllMachinesFolders(
  saved: readonly string[],
  next: readonly string[],
  isGone: (id: string) => boolean,
): string[] {
  const shown = new Set(next);
  const result: string[] = [];
  const placed = new Set<string>();
  const kept = [...new Set(saved)].filter((id) => shown.has(id) || !isGone(id));
  // Each folder that is off screen stays after the shown folder that it follows now.
  const followers = new Map<string | null, string[]>();
  let anchor: string | null = null;
  for (const id of kept) {
    if (shown.has(id)) anchor = id;
    else followers.set(anchor, [...(followers.get(anchor) ?? []), id]);
  }
  for (const id of [null, ...next]) {
    if (id !== null && !placed.has(id)) result.push(id);
    if (id !== null) placed.add(id);
    result.push(...(followers.get(id) ?? []));
  }
  return result;
}

/** The saved order of this device, one folder id per line. */
export function createAllMachinesSectionOrder(storageKey: string) {
  let initial: string[] = [];
  try {
    initial = (window.localStorage.getItem(storageKey) ?? "").split("\n").filter(Boolean);
  } catch {
    // Without storage, the order lasts until the window closes.
  }
  const [sectionOrder, setSectionOrder] = createSignal<readonly string[]>(initial);
  return {
    sectionOrder,
    saveSectionOrder(order: readonly string[]): void {
      setSectionOrder(order);
      try {
        window.localStorage.setItem(storageKey, order.join("\n"));
      } catch {
        // Without storage, the order lasts until the window closes.
      }
    },
  };
}
