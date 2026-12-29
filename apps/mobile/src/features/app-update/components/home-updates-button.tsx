import { router } from "expo-router";
import { Spinner } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import CircleArrowUp from "lucide-react-native/icons/circle-arrow-up";
import { useMemo } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import type { AppUpdate } from "@/features/app-update/model/app-update";
import { useAppInstall, usePhoneUpdateRows, usePhoneUpdatesStore } from "@/features/servers/model/use-phone-updates";
import { GLASS_CAPSULE_HEIGHT, GlassCapsule } from "@/shared/components/glass-capsule";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";

/**
 * Minimalist circular updates button beside the bottom search pill on home. Opens a native menu
 * (Liquid Glass on iOS, HeroUI Menu on Android) with Update all, and Details for the Updates sheet
 * with each server. Hides when nothing needs attention.
 */
export function HomeUpdatesButton({ appUpdate }: { appUpdate: AppUpdate | null }) {
  const { t } = useText();
  const liquidGlass = useLiquidGlass();
  const [foreground, fieldBackground] = useThemeColor(["foreground", "default"]);
  const accent = String(useCSSVariable("--pokebots-accent"));
  const rows = usePhoneUpdateRows();
  const busy = usePhoneUpdatesStore((state) => state.running);
  const { updateAll } = useAppInstall(appUpdate);

  const pending = rows.filter((row) => row.state !== "current" && row.state !== "updated");
  const count = pending.length + (appUpdate ? 1 : 0);
  const actionableCount =
    pending.filter((row) => row.state === "available" || row.state === "failed").length + (appUpdate ? 1 : 0);
  const allRunning =
    !appUpdate && count > 0 && pending.every((row) => row.state === "updating" || row.state === "restarting");

  const actions = useMemo((): MenuAction[] => {
    const list: MenuAction[] = [];
    if (actionableCount > 0) {
      list.push({
        id: "update-all",
        title: actionableCount > 1 ? t("mobile.app.update.updateAll") : t("mobile.app.update.install"),
        image: "arrow.up.circle",
      });
    }
    list.push({ id: "details", title: t("mobile.app.update.details"), image: "list.bullet" });
    return list;
  }, [actionableCount, t]);

  if (count === 0) return null;

  function handleAction(eventId: string): void {
    // The sheet shows what each server does.
    router.push("/updates");
    if (eventId !== "update-all") return;
    void haptics.impact("light");
    void updateAll();
  }

  const running = busy || allRunning;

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
