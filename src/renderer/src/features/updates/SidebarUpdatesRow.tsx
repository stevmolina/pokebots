import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { classifyFailure } from "@pokebots/telemetry";
import { toast } from "@pokebots/ui";
import { type SidebarUpdateItem, SidebarUpdates } from "@pokebots/ui/features/updates/SidebarUpdates";
import { updateWaitState } from "@pokebots/ui/features/updates/update-status";
import { useText } from "@pokebots/ui/text";
import { createMemo } from "solid-js";
import { actionToast } from "../../action-toast";
import { usePlatform } from "../../platform";
import { beam } from "../../theme-sweep";
import { remoteUpdateServer } from "../servers/server-capabilities";
import { useServerSettings } from "../servers/server-settings";
import { serverUpdateRows, showServerUpdate } from "../servers/server-update-flow";
import { useServers } from "../servers/servers-context";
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
      // A failed check found no update: Settings > Updates shows it, the row stays quiet.
      if (status.errorCode === "check_failed") return null;
      return "failed";
    default:
      return null;
  }
}

/**
 * The one Updates row of the desktop sidebar. It joins this app's updater and the update of each
 * joined server that the user may update. The app row keeps the updater's own action (download,
 * restart, retry); each server row opens that server's update dialog, which keeps its confirmation,
 * its member permission and its reconnect handling.
 */
export function SidebarUpdatesRow() {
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

  const serverItems = createMemo((): SidebarUpdateItem[] => {
    const list = servers();
    return serverUpdateRows().flatMap((row): SidebarUpdateItem[] => {
      const server = list.find((entry) => entry.id === row.serverId);
      // A server that was left, or whose role no longer allows updates, has no row.
      if (!remoteUpdateServer(server)) return [];
      return [
        {
          id: row.serverId,
          name: server?.name ?? row.name,
          state: row.state,
          onAction:
            row.state === "current"
              ? undefined
              : (button) =>
                  row.opensHere ? showServerUpdate(row.serverId) : openServerSettings(row.serverId, button, "updates"),
        },
      ];
    });
  });

  return (
    <div class="sidebar-updates-slot">
      <SidebarUpdates app={app()} servers={serverItems()} />
    </div>
  );
}
