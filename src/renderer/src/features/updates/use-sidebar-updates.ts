import type { UpdateStatus } from "@pokebots/contracts/ipc";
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
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { serversPort } from "../servers/servers-port";
import { refreshServerRunners, useServerRunners } from "./server-runners";
import { serverUpdateList } from "./server-update-items";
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
 * the sidebar footer's updates icon. Update all asks each server that the user can update, at the same
 * time, then runs this app's action: this computer goes last.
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

  useServerRunners(servers, serversPort().hostAdmin);
  const serverList = createMemo(() =>
    serverUpdateList(servers(), (serverId, button) => void openServerSettings(serverId, button, "updates")),
  );

  const appActionable = createMemo(() => {
    const item = app();
    return Boolean(item?.onAction && isActionableUpdateState(item.state));
  });

  const actionableCount = createMemo(() => serverList().actionableCount + (appActionable() ? 1 : 0));

  async function runUpdateAll(button: HTMLButtonElement): Promise<void> {
    const requested = serverList().updateAll();
    // The app's own action gives the servers a short time to answer before it restarts the app.
    if (appActionable()) await runAppAction(button);
    await requested;
  }

  return () => ({
    app: app(),
    servers: serverList().items,
    onUpdateAll: actionableCount() > 0 ? runUpdateAll : undefined,
    actionableCount: actionableCount(),
    updateAllNames: serverList().askedNames,
    onOpen: refreshServerRunners,
  });
}
