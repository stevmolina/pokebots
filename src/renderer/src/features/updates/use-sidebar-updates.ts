import type { ServerSummary, UpdateStatus } from "@pokebots/contracts/ipc";
import { classifyFailure } from "@pokebots/telemetry";
import { toast } from "@pokebots/ui";
import {
  isActionableUpdateState,
  type SidebarUpdateItem,
  type SidebarUpdatesModel,
} from "@pokebots/ui/features/updates/SidebarUpdates";
import { updateWaitState } from "@pokebots/ui/features/updates/update-status";
import { useText } from "@pokebots/ui/text";
import { createMemo } from "solid-js";
import { actionToast } from "../../action-toast";
import { usePlatform } from "../../platform";
import { beam } from "../../theme-sweep";
import { remoteUpdateServer, serverRoleCanAdminister } from "../servers/server-capabilities";
import { useServerSettings } from "../servers/server-settings";
import { serverUpdateRows, startServerUpdate, updateListedServer } from "../servers/server-update-flow";
import { useServers } from "../servers/servers-context";
import { serverUpdateRequested, updateAllServers } from "../servers/update-all-servers";
import { useUpdates } from "./updates-context";

const UPDATE_FAILED_TOAST_ID = "app-update-action-failed";

/** The row state of this app's updater. Null: nothing to show for the app (no updater, or none waits). */
function appState(status: UpdateStatus) {
  switch (status.phase) {
    case "available":
      return "available";
    case "downloading":
      return "preparing";
    case "ready":
      return "ready";
    case "installing":
      return "installing";
    case "error":
      // A failed check found no update: Settings > Updates shows it, the trigger stays quiet.
      if (status.errorCode === "check_failed") return null;
      return "failed";
    default:
      return null;
  }
}

/**
 * Joins this desktop app's updater and each joined server the user may update into one model for
 * the sidebar footer's updates icon. Update all asks each server that the user administers, then runs
 * this app's action.
 */
export function useSidebarUpdates(): () => SidebarUpdatesModel {
  const { t, errorMessage } = useText();
  const updates = useUpdates();
  const platform = usePlatform();
  const { servers } = useServers();
  const { openServerSettings } = useServerSettings();

  const appName = () => {
    switch (platform.appInfo()?.platform) {
      case "darwin":
        return t("sidebar.updates.appMac");
      case "win32":
        return t("sidebar.updates.appWindows");
      default:
        return t("sidebar.updates.appLinux");
    }
  };

  async function runAppAction(button: HTMLButtonElement): Promise<void> {
    toast.dismiss(UPDATE_FAILED_TOAST_ID);
    const phase = updates.status().phase;
    if (phase === "ready" || phase === "available") {
      try {
        void beam(button, phase === "ready" ? "out" : "in");
      } catch (cause) {
        reportError(cause);
      }
    }
    try {
      await updates.runAction();
    } catch (cause) {
      const title = t("account.menu.updateFailed");
      actionToast.error(title, {
        id: UPDATE_FAILED_TOAST_ID,
        error: cause,
        fallback: title,
        duration: Number.POSITIVE_INFINITY,
        report: { operation: "update", source: "action", cause_code: classifyFailure(cause) },
      });
    }
  }

  const app = createMemo((): SidebarUpdateItem | null => {
    const status = updates.status();
    const state = updateWaitState(status) ?? appState(status);
    if (!state) return null;
    const managed = status.managedByHost === true;
    const detail = status.message?.trim() ? errorMessage(status.message, t("account.update.failedRetry")) : null;
    return {
      id: "app",
      name: appName(),
      state: state === "failed" && status.retryScheduled === true ? "retrying" : state,
      detail: state === "failed" ? detail : null,
      progress: status.progress,
      // The host installs updates for every tenant on a managed Mac: the row shows the state only.
      onAction: managed ? undefined : runAppAction,
    };
  });

  const serverEntries = createMemo(() => {
    const list = servers();
    return serverUpdateRows().flatMap((row) => {
      const server = list.find((entry) => entry.id === row.serverId);
      // An offline server whose request waits has its own row below.
      if (server && waitsOffline(server)) return [];
      // A server that was left, or whose role no longer allows updates, has no row.
      // One that restarts into its update has no capabilities for a moment, and keeps its row.
      if (!remoteUpdateServer(server) && !(server && row.state === "updating")) return [];
      return [
        {
          row,
          item: {
            id: row.serverId,
            name: server?.name ?? row.name,
            state: server && restartsIntoUpdate(server) ? "restarting" : row.state,
            detail: row.detail,
            onAction:
              row.state === "current" || row.state === "updated"
                ? undefined
                : (button: HTMLButtonElement) =>
                    row.opensHere
                      ? updateListedServer(row, serverRoleCanAdminister(server))
                      : openServerSettings(row.serverId, button, "updates"),
          } satisfies SidebarUpdateItem,
        },
      ];
    });
  });

  const offlineItems = createMemo((): SidebarUpdateItem[] =>
    servers()
      .filter(waitsOffline)
      .map((server) => ({
        id: server.id,
        name: server.name,
        state: restartsIntoUpdate(server) ? "restarting" : "offline",
      })),
  );

  /** The servers that Update all asks, also those that this session does not know to be out of date. */
  const administered = createMemo(() =>
    servers().filter((server) => server.kind === "remote" && serverRoleCanAdminister(server)),
  );

  const actionableServerIds = createMemo(() =>
    serverEntries()
      .filter(({ row }) => row.opensHere && (row.state === "available" || row.state === "failed"))
      .map(({ row }) => row.serverId),
  );

  const appActionable = createMemo(() => {
    const item = app();
    return Boolean(item?.onAction && isActionableUpdateState(item.state));
  });

  const actionableCount = createMemo(() => actionableServerIds().length + (appActionable() ? 1 : 0));

  async function runUpdateAll(button: HTMLButtonElement): Promise<void> {
    const asked = new Set(administered().map((server) => server.id));
    // A member's server is not asked for a new version. A known one updates when its agents are idle.
    const others = actionableServerIds().filter((id) => !asked.has(id));
    const requested = Promise.all([updateAllServers(), ...others.map((id) => startServerUpdate(id, "when-idle"))]);
    // The app's own action gives the servers a short time to answer before it restarts the app.
    if (appActionable()) await runAppAction(button);
    await requested;
  }

  return () => ({
    app: app(),
    servers: [...serverEntries().map((entry) => entry.item), ...offlineItems()],
    onUpdateAll: actionableCount() > 0 ? runUpdateAll : undefined,
    actionableCount: actionableCount(),
    updateAllNames: administered().map((server) => server.name),
  });
}

/** The host said that it restarts into an update. This lasts while it is away for that restart. */
function restartsIntoUpdate(server: ServerSummary): boolean {
  return server.hostRestart?.state === "restarting";
}

/** Update all asked for this server, and it is not connected now. */
function waitsOffline(server: ServerSummary): boolean {
  return server.kind === "remote" && server.state !== "online" && serverUpdateRequested(server.id);
}
