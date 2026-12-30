import type { HostAdminDesktopApi, ServerSummary } from "@pokebots/contracts/ipc";
import type { HostRunner } from "@pokebots/contracts/team-protocol/host-runners-v1";
import type { AppTextKey } from "@pokebots/i18n";
import type { SidebarRunnerItem } from "@pokebots/ui/features/updates/SidebarUpdates";
import { currentText } from "@pokebots/ui/text";
import { type Accessor, createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { serverCanAdminister } from "../servers/server-capabilities";
import { SERVER_UPDATE_RETRY_MS } from "../servers/update-all-servers";

/**
 * The headless runners of each connected server, for the Updates list on desktop and web
 * (`host-runners-v1`). The server compares the versions and decides if an update can start; this file
 * reads the answer and shows it.
 */

export type ServerRunnerCalls = Pick<HostAdminDesktopApi, "getRunners" | "updateRunner">;

/** How often the list is read while a runner updates. */
const POLL_MS = 2000;

const [runners, setRunners] = createSignal<Readonly<Record<string, readonly HostRunner[]>>>({});
let calls: ServerRunnerCalls | null = null;
/** Bumped by each answer that counts, so a slow read cannot replace a newer one. */
const reads = new Map<string, number>();

async function load(serverId: string, request: Promise<{ runners: HostRunner[] }>): Promise<void> {
  const read = (reads.get(serverId) ?? 0) + 1;
  reads.set(serverId, read);
  const answer = await request;
  if (reads.get(serverId) === read) setRunners((all) => ({ ...all, [serverId]: answer.runners }));
}

function readRunners(serverId: string): void {
  // A server that restarts does not answer. The rows stay as they were until the next read.
  if (calls) void load(serverId, calls.getRunners(serverId)).catch(() => undefined);
}

/**
 * Reads the runners of each server that this user can manage: on each connection, now and then, and
 * often while one updates. `servers` needs the capabilities that each host itself advertises.
 */
export function useServerRunners(servers: Accessor<readonly ServerSummary[]>, source: ServerRunnerCalls): void {
  calls = source;
  const targets = () =>
    servers()
      .filter((server) => server.kind === "local" || server.state === "online")
      .filter((server) => serverCanAdminister(server, "host-runners-v1"))
      .map((server) => server.id);
  const read = new Set<string>();
  createEffect(targets, (ids) => {
    for (const id of read) {
      if (ids.includes(id)) continue;
      read.delete(id);
      reads.delete(id);
      setRunners((all) => Object.fromEntries(Object.entries(all).filter(([server]) => server !== id)));
    }
    for (const id of ids) {
      if (read.has(id)) continue;
      read.add(id);
      readRunners(id);
    }
  });
  const slow = setInterval(() => refreshServerRunners(), SERVER_UPDATE_RETRY_MS);
  createEffect(
    () => targets().filter((id) => runners()[id]?.some((runner) => runner.step !== null)),
    (ids) => {
      if (ids.length === 0) return;
      const fast = setInterval(() => ids.forEach(readRunners), POLL_MS);
      return () => clearInterval(fast);
    },
  );
  onCleanup(() => {
    clearInterval(slow);
    calls = null;
  });
}

/** Reads all the lists again, such as when the user opens the Updates list. */
export function refreshServerRunners(): void {
  for (const id of Object.keys(untrack(runners))) readRunners(id);
}

async function updateRunner(serverId: string, runner: HostRunner): Promise<void> {
  try {
    if (calls) await load(serverId, calls.updateRunner(runner.id, serverId));
  } catch (cause) {
    const title = currentText().t("sidebar.updates.runner.updateFailed", { name: runner.name });
    actionToast.error(title, { error: cause, fallback: title });
  }
}

/** Starts the update of each runner of `serverIds` that can take one. */
export async function updateRunnersOf(serverIds: readonly string[]): Promise<void> {
  const all = untrack(runners);
  await Promise.all(
    serverIds.flatMap((id) =>
      (all[id] ?? []).filter((runner) => runner.canUpdate).map((runner) => updateRunner(id, runner)),
    ),
  );
}

const REASON_KEY: Readonly<Record<string, AppTextKey>> = {
  container: "sidebar.updates.runner.reason.container",
  package: "sidebar.updates.runner.reason.package",
  source: "sidebar.updates.runner.reason.source",
  "read-only": "sidebar.updates.runner.reason.readOnly",
  "old-runner": "sidebar.updates.runner.reason.oldRunner",
  "no-program": "sidebar.updates.runner.reason.noProgram",
};

const FAILURE_KEY: Readonly<Record<string, AppTextKey>> = {
  download: "sidebar.updates.runner.failure.download",
  checksum: "sidebar.updates.runner.failure.checksum",
  write: "sidebar.updates.runner.failure.write",
  start: "sidebar.updates.runner.failure.start",
  "no-answer": "sidebar.updates.runner.failure.noAnswer",
};

/** The rows of the runners of one server. */
export function serverRunnerItems(serverId: string): SidebarRunnerItem[] {
  return (runners()[serverId] ?? []).map((runner) => ({
    id: runner.id,
    name: runner.name,
    ...rowOf(runner),
    onAction: runner.canUpdate ? () => updateRunner(serverId, runner) : undefined,
  }));
}

function rowOf(runner: HostRunner): Omit<SidebarRunnerItem, "id" | "name" | "onAction"> {
  if (runner.step === "waiting") return { state: "waiting" };
  if (runner.step === "downloading") return { state: "updating", step: "download" };
  if (runner.step === "restarting") return { state: "updating", step: "restart" };
  if (runner.step !== null) return { state: "updating" };
  // A computer that is off now and then is normal, so this row asks for nothing.
  if (!runner.online) return { state: "offline", statusKey: "computerUse.runner.offline", quiet: true };
  if (runner.failure !== null) return { state: "failed", noteKey: FAILURE_KEY[runner.failure] };
  if (runner.version === "current") return { state: "current" };
  return {
    state: runner.canUpdate ? "available" : "refused",
    statusKey: runner.version === "outdated" ? "sidebar.updates.runner.outdated" : "sidebar.updates.runner.unknown",
    noteKey: runner.reason === null ? undefined : REASON_KEY[runner.reason],
  };
}
