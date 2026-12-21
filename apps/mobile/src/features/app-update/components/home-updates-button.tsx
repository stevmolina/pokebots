import { router } from "expo-router";
import { Spinner } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import CircleArrowUp from "lucide-react-native/icons/circle-arrow-up";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { type AppUpdate, installAppUpdate } from "@/features/app-update/model/app-update";
import { updateAvailable, updateRunning, useServerUpdate } from "@/features/servers/model/use-server-update";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { GLASS_CAPSULE_HEIGHT, GlassCapsule } from "@/shared/components/glass-capsule";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";

interface HomeUpdatesButtonProps {
  serverId: string | null;
  serverName: string;
  appUpdate: AppUpdate | null;
}

/**
 * Minimalist circular updates button beside the bottom search pill on home. Opens a native menu
 * (Liquid Glass on iOS, HeroUI Menu on Android) defaulting to Update all, with a quiet Details
 * submenu for per-target actions. Hides when nothing needs attention.
 */
export function HomeUpdatesButton({ serverId, serverName, appUpdate }: HomeUpdatesButtonProps) {
  const { t, format } = useText();
  const liquidGlass = useLiquidGlass();
  const [foreground, fieldBackground] = useThemeColor(["foreground", "default"]);
  const accent = String(useCSSVariable("--openbot-accent"));
  const { startServerUpdate } = useMobileWorkspaceActions();
  const { access, query, show } = useServerUpdate(serverId ?? "", { poll: false });
  const [busy, setBusy] = useState(false);

  const serverStatus = serverId ? query.data?.status : undefined;
  const serverNeedsUpdate = Boolean(serverId && access && serverStatus && updateAvailable(serverStatus));
  const serverUpdating = Boolean(serverId && serverStatus && updateRunning(serverStatus));
  const hasServer = serverNeedsUpdate || serverUpdating;
  const hasApp = appUpdate !== null;
  const count = (hasApp ? 1 : 0) + (hasServer ? 1 : 0);
  const actionableCount = (hasApp ? 1 : 0) + (serverNeedsUpdate ? 1 : 0);

  const targetNames = useMemo(() => {
    const names: string[] = [];
    if (hasApp) names.push(t("mobile.app.update.appName"));
    if (hasServer && serverName) names.push(serverName);
    return names;
  }, [hasApp, hasServer, serverName, t]);

  const actions = useMemo((): MenuAction[] => {
    if (count === 0) return [];
    const list: MenuAction[] = [];
    if (actionableCount > 0) {
      list.push({
        id: "update-all",
        title: actionableCount > 1 ? t("mobile.app.update.updateAll") : t("mobile.app.update.install"),
        subtitle: format.list(targetNames),
        image: "arrow.up.circle",
      });
    }
    const detailSubactions: MenuAction[] = [];
    if (hasApp) {
      detailSubactions.push({
        id: "detail-app",
        title: t("mobile.app.update.appName"),
        subtitle:
          appUpdate?.kind === "store"
            ? t("mobile.app.update.title", { version: appUpdate.version })
            : t("mobile.app.update.readyTitle"),
        image: "arrow.up.circle",
      });
    }
    if (hasServer && serverId) {
      detailSubactions.push({
        id: "detail-server",
        title: serverName,
        subtitle: serverUpdating
          ? serverStatus?.availableVersion
            ? t("mobile.server.update.status.downloadingUnknown", { version: serverStatus.availableVersion })
            : t("mobile.server.update.status.installing", { name: serverName })
          : t("mobile.server.settings.updateAvailable"),
        image: "ellipsis",
      });
    }
    if (detailSubactions.length > 0) {
      list.push({
        id: "details",
        title: t("mobile.app.update.details"),
        image: "list.bullet",
        subactions: detailSubactions,
      });
    }
    return list;
  }, [
    actionableCount,
    appUpdate,
    count,
    format,
    hasApp,
    hasServer,
    serverId,
    serverName,
    serverStatus?.availableVersion,
    serverUpdating,
    t,
    targetNames,
  ]);

  if (count === 0) return null;

  async function runUpdateAll(): Promise<void> {
    if (busy) return;
    setBusy(true);
    void haptics.impact("light");
    try {
      // Start server updates in idle-wait mode before reloading the phone app so the request lands.
      if (serverNeedsUpdate && serverId && access) {
        const nextStatus = await startServerUpdate(serverId, access, "when-idle");
        await show({ status: nextStatus });
      }
      if (appUpdate) {
        await installAppUpdate(appUpdate);
      }
    } catch (error) {
      showFailureAlert(t("mobile.app.update.failedTitle"), error, t("mobile.app.update.restartFailed"));
    } finally {
      setBusy(false);
    }
  }

  function handleAction(eventId: string): void {
    if (eventId === "update-all") {
      void runUpdateAll();
      return;
    }
    if (eventId === "detail-app" && appUpdate) {
      void installAppUpdate(appUpdate).catch((error) => {
        showFailureAlert(t("mobile.app.update.failedTitle"), error, t("mobile.app.update.restartFailed"));
      });
      return;
    }
    if (eventId === "detail-server" && serverId) {
      router.push({ pathname: "/server-settings/updates", params: { serverId } });
    }
  }

  const running = busy || (serverUpdating && !hasApp);

  return (
    <MenuView
      actions={actions}
      shouldOpenOnLongPress={false}
      onPressAction={(event) => handleAction(event.nativeEvent.event)}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("mobile.app.update.menuLabel")}
        style={{ height: GLASS_CAPSULE_HEIGHT, width: GLASS_CAPSULE_HEIGHT }}
      >
        <GlassCapsule
          liquidGlass={liquidGlass}
          fallbackBackground={fieldBackground}
          width={GLASS_CAPSULE_HEIGHT}
          height={GLASS_CAPSULE_HEIGHT}
        >
          <View className="flex-1 items-center justify-center">
            {running ? (
              <Spinner size="sm" />
            ) : (
              <>
                <CircleArrowUp size={20} color={String(foreground)} strokeWidth={1.9} />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    top: 12,
                    right: 12,
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    backgroundColor: accent,
                  }}
                />
              </>
            )}
          </View>
        </GlassCapsule>
      </View>
    </MenuView>
  );
}
