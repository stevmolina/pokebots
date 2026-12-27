import { type ComponentProps, useEffect, useState } from "react";
import Animated from "react-native-reanimated";

import type { Entrance } from "@/features/auth/components/sign-in-motion";

// Time after the planned end of an entrance before the element settles.
const SETTLE_SLACK_MS = 100;

// The animation attaches one frame after the element mounts. Without this, the element shows for
// that frame, on top of the pane that leaves.
const PENDING = { opacity: 0 };
const SETTLED = { opacity: 1 };

/**
 * Plays an entrance once, when the element mounts. Then a timer sets the element visible, so it
 * does not stay hidden when a slow phone drops frames or never runs the animation.
 */
export function SignInEntrance({
  entrance,
  ...props
}: Omit<ComponentProps<typeof Animated.View>, "entering" | "style"> & { entrance: Entrance | null }) {
  // Only the first render counts. A new value must not start the animation again.
  const [animation] = useState(entrance);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!animation) return;
    const timer = setTimeout(
      () => setSettled(true),
      animation.animationDelay + animation.animationDuration + SETTLE_SLACK_MS,
    );
    return () => clearTimeout(timer);
  }, [animation]);
  return <Animated.View {...props} style={animation ? (settled ? SETTLED : [PENDING, animation]) : undefined} />;
}
