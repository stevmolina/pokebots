/**
 * Folders that hold a key to the app and that no Workspace only agent has a reason to read. The other
 * reads stay open for such an agent, as the Access setting says. The sandboxes that can refuse a read
 * refuse it here: `process-confinement.ts` and `claude-workspace-sandbox.ts`. Codex cannot, because
 * its `workspaceWrite` policy has no list of denied reads.
 */
let folders: readonly string[] = [];

/** Call it before a provider starts: a process that already runs keeps the list it started with. */
export function setUnreadableFolders(next: readonly string[]): void {
  folders = [...next];
}

export function unreadableFolders(): readonly string[] {
  return folders;
}
