import { canAdministerServer } from "@pokebots/contracts/ipc";
import type { ServerUpdateRequests } from "@pokebots/team-client/server-update-requests";
import { usePathname } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Keyboard } from "react-native";
import { useCSSVariable } from "uniwind";
import { create } from "zustand";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { type AppUpdate, installAppUpdate } from "@/features/app-update/model/app-update";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { hasComposerDrafts } from "@/features/chat/model/composer-drafts";
import { useMobileWorkspace, useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { createWorkspaceCache } from "@/features/workspace/model/workspace-cache";
import { useBloubColors } from "@/shared/components/bloub-stage/bloub-look";
import { restartHeld } from "@/shared/lib/restart-hold";
import { currentText } from "@/shared/lib/text";
import { createPhoneUpdates, type PhoneUpdateRow, type PhoneUpdates, updateAllThenApp } from "./update-all";

/** The screens where "Update all" may restart the app: the user writes nothing there. */
const RESTART_SCREENS = new Set(["/connected", "/updates"]);
const NO_ROWS: readonly PhoneUpdateRow[] = [];

export const usePhoneUpdatesStore = create<{
  updates: PhoneUpdates | null;
  /** "Update all" runs. */
  running: boolean;
  /** The app did not restart, because the user writes a message or records. */
  held: boolean;
  pathname: string;
}>(() => ({ updates: null, running: false, held: false, pathname: "/connected" }));

/** Follows the server updates of the signed-in account. It renders nothing. */
export function PhoneUpdatesDriver() {
  const { session } = useMobileSession();
  const scope = session ? `${session.apiUrl}:${session.user.id}` : null;
  const { servers, serverDirectoryState, serverUpdateAccess } = useMobileWorkspace();
  const actions = useMobileWorkspaceActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const pathname = usePathname();
  const [updates, setUpdates] = useState<PhoneUpdates | null>(null);

  useEffect(() => usePhoneUpdatesStore.setState({ pathname }), [pathname]);

  useEffect(() => {
    if (!scope) return;
    let disposed = false;
    let created: PhoneUpdates | null = null;
    const cache = createWorkspaceCache(scope);
    void (async () => {
      let saved: ServerUpdateRequests = (await cache?.readUpdateRequests().catch(() => null)) ?? {};
      if (disposed) return;
      created = createPhoneUpdates({
        calls: {
          status: (id, access) => actionsRef.current.loadServerUpdate(id, access),
          check: (id, access) => actionsRef.current.checkServerUpdate(id, access),
          start: (id, access, mode) => actionsRef.current.startServerUpdate(id, access, mode),
          progress: (id) => actionsRef.current.loadServerUpdateProgress(id),
        },
        requests: {
          read: () => saved,
          write: (next) => {
            saved = next;
            void cache?.writeUpdateRequests(next).catch(() => undefined);
          },
        },
      });
      setUpdates(created);
      usePhoneUpdatesStore.setState({ updates: created });
    })();
    return () => {
      disposed = true;
      created?.dispose();
      usePhoneUpdatesStore.setState({ updates: null, running: false, held: false });
    };
  }, [scope]);

  useEffect(() => {
    // Only the list of the account service says which servers are gone.
    if (serverDirectoryState !== "ready") return;
    updates?.setServers(
      servers.map((server) => ({
        id: server.id,
        name: server.name,
        online: server.state === "online",
        canManage: canAdministerServer(server.role),
        access: serverUpdateAccess(server.id),
        hostRestarting: server.hostRestart?.state === "restarting",
      })),
    );
  }, [updates, servers, serverDirectoryState, serverUpdateAccess]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void updates?.refresh();
    });
    return () => subscription.remove();
  }, [updates]);

  return null;
}

export function usePhoneUpdateRows(): readonly PhoneUpdateRow[] {
  const updates = usePhoneUpdatesStore((state) => state.updates);
  return useSyncExternalStore(
    (listener) => updates?.subscribe(listener) ?? (() => undefined),
    () => updates?.rows() ?? NO_ROWS,
  );
}

/** A restart would lose what the user writes or records now. */
function mayRestart(): boolean {
  return (
    !Keyboard.isVisible() &&
    !restartHeld() &&
    !hasComposerDrafts() &&
    RESTART_SCREENS.has(usePhoneUpdatesStore.getState().pathname)
  );
}

/** Installs the update of this app, and asks or restarts nothing else. */
export function useAppInstall(appUpdate: AppUpdate | null) {
  const colors = useBloubColors();
  const accent = String(useCSSVariable("--pokebots-accent"));
  const reloadColor = (colors.dark ? colors.dimBody : colors.body) || accent;
  async function install(): Promise<void> {
    if (appUpdate) await installAppUpdate(appUpdate, reloadColor);
  }
  return {
    install,
    /** "Update all": each server, then this app. */
    async updateAll(): Promise<void> {
      const { updates, running } = usePhoneUpdatesStore.getState();
      if (!updates || running) return;
      usePhoneUpdatesStore.setState({ running: true, held: false });
      try {
        const result = await updateAllThenApp({
          servers: updates,
          app: appUpdate ? { restarts: appUpdate.kind === "ready", install } : null,
          mayRestart,
        });
        usePhoneUpdatesStore.setState({ held: result === "held" });
      } catch (error) {
        reportFailure(error);
      } finally {
        usePhoneUpdatesStore.setState({ running: false });
      }
    },
  };
}

export function reportFailure(error: unknown): void {
  const { t } = currentText();
  showFailureAlert(error, "update", t("mobile.app.update.failedTitle"), t("mobile.app.update.restartFailed"));
}
