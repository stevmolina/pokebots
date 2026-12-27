import { type ComponentProps, useEffect, useState } from "react";
import Animated from "react-native-reanimated";

import type { Entrance } from "@/features/auth/components/sign-in-motion";

// Time after the end of an entrance before it is removed.
const SETTLE_SLACK_MS = 100;

/**
 * Plays an entrance once, when the element mounts. Then it removes the animation, so the element
 * stays visible also when a slow phone dropped frames or never ran it.
 */
export function SignInEntrance({
  entrance,
  ...props
}: Omit<ComponentProps<typeof Animated.View>, "entering" | "style"> & { entrance: Entrance | null }) {
  // Only the first render counts. A new value must not start the animation again.
  const [animation, setAnimation] = useState(entrance);
  useEffect(() => {
    if (!animation) return;
    const timer = setTimeout(
      () => setAnimation(null),
      animation.animationDelay + animation.animationDuration + SETTLE_SLACK_MS,
    );
    return () => clearTimeout(timer);
  }, [animation]);
  return <Animated.View {...props} style={animation} />;
}
