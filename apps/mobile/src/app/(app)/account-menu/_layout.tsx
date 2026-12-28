import { Stack } from "expo-router/stack";
import { useCSSVariable } from "uniwind";
import { androidBackOptions } from "@/shared/components/android-header-button";
import { headerFontOptions } from "@/shared/lib/app-font";
import { isIOS } from "@/shared/lib/platform";
import { sheetHeaderInsetOptions } from "@/shared/lib/sheet-header";

export const unstable_settings = { anchor: "index" };

/** The menu sheet of the home screen's avatar. Its rows close it and open their screen. */
export default function AccountMenuLayout() {
  const background = String(useCSSVariable("--pokebots-bg-sheet"));
  return (
    <Stack
      screenOptions={(props) => ({
        ...androidBackOptions(props),
        ...sheetHeaderInsetOptions,
        ...headerFontOptions,
        headerShadowVisible: false,
        headerTransparent: isIOS,
        headerStyle: { backgroundColor: isIOS ? "transparent" : background },
        headerBlurEffect: "none",
        scrollEdgeEffects: { top: "hidden", bottom: "soft" },
        contentStyle: { backgroundColor: background },
      })}
    >
      {/* The cards name themselves, as the account sheet of the reference: the bar has only its buttons. */}
      <Stack.Screen name="index" options={{ title: "" }} />
    </Stack>
  );
}
