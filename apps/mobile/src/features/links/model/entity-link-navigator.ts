import type { ParsedEntityLink } from "@pokebots/contracts/entity-links";

let navigate: ((target: ParsedEntityLink) => void) | null = null;
let pending: ParsedEntityLink | null = null;

/** Opens a parsed entity link in the running workspace, or holds it until the workspace mounts. */
export function openEntityLinkTarget(target: ParsedEntityLink): void {
  if (navigate) {
    navigate(target);
    return;
  }
  pending = target;
}

/** Registers the workspace navigator for incoming entity deep links and flushes any pending link. */
export function setEntityLinkNavigator(open: (target: ParsedEntityLink) => void): () => void {
  navigate = open;
  const waiting = pending;
  pending = null;
  if (waiting) open(waiting);
  return () => {
    if (navigate === open) navigate = null;
  };
}

export function resetEntityLinkNavigator(): void {
  pending = null;
}
