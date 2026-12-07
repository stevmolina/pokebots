import { router, usePathname } from "expo-router";
import { type PropsWithChildren, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  type PanGestureConfig,
  usePanGesture,
} from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { AppDrawerContext } from "@/features/servers/components/app-drawer-context";
import { haptics } from "@/shared/lib/haptics";
import { END_X } from "@/shared/lib/text-direction";

/** The route of the menu sheet that the avatar opens: `app/(app)/account-menu`. */
const MENU_ROUTE = "/account-menu";
/** A pan from the start edge of the home screen this far, or this fast, opens the menu sheet. */
const OPEN_DISTANCE = 72;
const OPEN_VELOCITY = 600;

/**
 * Opens the menu sheet from the avatar of the home screen, and from a pan towards the end edge of
 * the home screen, as the drawer did. The sheet is a route, so it closes as every sheet does. The
 * pan gesture stays one object, because the chat rows attach their own swipes to it.
 */
export function AppDrawerShell({ children }: PropsWithChildren) {
  const pathname = usePathname();
  // One open at a time: a second tap or pan while the sheet comes up does not push it again.
  const opening = useRef(false);
  useEffect(() => {
    if (pathname === MENU_ROUTE) opening.current = false;
  }, [pathname]);

  const openDrawer = useCallback(() => {
    if (opening.current || pathname === MENU_ROUTE) return;
    opening.current = true;
    void haptics.impact();
    router.push(MENU_ROUTE);
    // A push that the stack refuses (the app is leaving the screen) must not lock the menu.
    setTimeout(() => {
      opening.current = false;
    }, 1000);
  }, [pathname]);
  // The sheet closes with every navigation from outside the app, which dismisses the sheets first.
  const closeDrawer = useCallback(() => undefined, []);

  const openingEnabled = useSharedValue(false);
  const [openingBlocked, setOpeningBlocked] = useState(false);
  useEffect(() => {
    openingEnabled.set(!openingBlocked && pathname === "/connected");
  }, [openingBlocked, openingEnabled, pathname]);
  const openingConfig = useMemo<PanGestureConfig>(
    () => ({
      onTouchesDown: (event) => {
        "worklet";
        if (!openingEnabled.get()) GestureStateManager.fail(event.handlerTag);
      },
      activeOffsetX: 12 * END_X,
      failOffsetX: -10 * END_X,
      failOffsetY: [-10, 10],
      onDeactivate: (event) => {
        "worklet";
        const distance = event.translationX * END_X;
        const velocity = event.velocityX * END_X;
        if (distance > OPEN_DISTANCE || velocity > OPEN_VELOCITY) scheduleOnRN(openDrawer);
      },
    }),
    [openDrawer, openingEnabled],
  );
  const openingGesture = usePanGesture(openingConfig);

  const contextValue = useMemo(
    () => ({ closeDrawer, openDrawer, openingGesture, setOpeningBlocked }),
    [closeDrawer, openDrawer, openingGesture],
  );
  return (
    <AppDrawerContext.Provider value={contextValue}>
      <GestureDetector gesture={openingGesture}>
        <View className="flex-1">{children}</View>
      </GestureDetector>
    </AppDrawerContext.Provider>
  );
}
