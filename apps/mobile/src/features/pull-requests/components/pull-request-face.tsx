import { checkProgress, pullRequestVerdict } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { memo, useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import { BloubAvatarPreview } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { useReducedMotion } from "@/shared/lib/motion";

/** The ring in a box of 100: the same stroke and radius as on desktop. */
const RADIUS = 47;
const AROUND = 2 * Math.PI * RADIUS;
/** The bot makes room for the ring. */
const RINGED_SCALE = 0.74;
const SETTLE = { duration: 260, easing: Easing.out(Easing.cubic) };
const HOP_MS = 700;
/** The hop of a merge: crouch, jump, land, rest. */
const HOP = [
  { at: 0.15, scaleX: 1.08, scaleY: 0.88, y: 0 },
  { at: 0.45, scaleX: 0.96, scaleY: 1.05, y: -0.19 },
  { at: 0.75, scaleX: 1.05, scaleY: 0.94, y: 0 },
  { at: 1, scaleX: 1, scaleY: 1, y: 0 },
] as const;

/**
 * The bot carries the state of a pull request, so no icon, colour or badge repeats it. It stands when
 * all is well, slumps when a check fails, wears a ring while checks run, and hops once at a merge. The
 * words beside it say the same, so a screen reader does not read the picture.
 */
export const PullRequestFace = memo(function PullRequestFace({
  pull,
  agent,
  size,
}: {
  pull: PullRequest;
  agent: MobileAgent | undefined;
  size: number;
}) {
  const { tone } = pullRequestVerdict(pull);
  const reduced = useReducedMotion();
  const [track, progress] = useCSSVariable(["--pokebots-bg-control-active", "--pokebots-text-secondary"]).map(String);
  const slump = useSharedValue(tone === "trouble" ? 1 : 0);
  const room = useSharedValue(tone === "working" ? RINGED_SCALE : 1);
  const hopX = useSharedValue(1);
  const hopY = useSharedValue(1);
  const lift = useSharedValue(0);
  const before = useRef(tone);

  useEffect(() => {
    const nextSlump = tone === "trouble" ? 1 : 0;
    const nextRoom = tone === "working" ? RINGED_SCALE : 1;
    slump.set(reduced ? nextSlump : withTiming(nextSlump, SETTLE));
    room.set(reduced ? nextRoom : withTiming(nextRoom, SETTLE));
    const merged = before.current !== tone && tone === "merged";
    before.current = tone;
    if (!merged || reduced) return;
    const steps = (pick: (step: (typeof HOP)[number]) => number) => {
      let from = 0;
      const [first, ...rest] = HOP.map((step) => {
        const duration = (step.at - from) * HOP_MS;
        from = step.at;
        return withTiming(pick(step), { duration, easing: Easing.inOut(Easing.quad) });
      });
      return withDelay(120, withSequence(first ?? withTiming(1), ...rest));
    };
    hopX.set(steps((step) => step.scaleX));
    hopY.set(steps((step) => step.scaleY));
    lift.set(steps((step) => step.y * size));
  }, [tone, reduced, size, slump, room, hopX, hopY, lift]);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateY: lift.get() },
      { rotate: `${-14 * slump.get()}deg` },
      { scaleX: room.get() * hopX.get() },
      { scaleY: room.get() * hopY.get() * (1 - 0.1 * slump.get()) },
    ],
  }));

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {tone === "working" ? (
        <Svg width={size} height={size} viewBox="0 0 100 100" style={{ position: "absolute" }}>
          <Circle cx={50} cy={50} r={RADIUS} fill="none" stroke={track} strokeWidth={4} />
          <Circle
            cx={50}
            cy={50}
            r={RADIUS}
            fill="none"
            stroke={progress}
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={`${checkProgress(pull) * AROUND} ${AROUND}`}
            // The ring fills from the top.
            transform="rotate(-90 50 50)"
          />
        </Svg>
      ) : null}
      <Animated.View style={[{ transformOrigin: tone === "working" ? "center" : "bottom" }, style]}>
        <BloubAvatarPreview
          agentId={agent?.id}
          serverId={agent?.serverId}
          avatarUrl={agent?.avatarUrl}
          hue={agent?.avatarHue ?? null}
          color={agent?.avatarColor ?? null}
          seed={agent?.avatarSeed ?? "pokebots"}
          size={size}
          animateIdle={false}
        />
      </Animated.View>
    </View>
  );
});
