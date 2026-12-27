import { type CSSAnimationProperties, cubicBezier, Easing, FadeOut, Keyframe } from "react-native-reanimated";

/** Strong ease-out for elements that enter or leave. */
export const SIGN_IN_EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/**
 * The iOS sheet curve for elements that move to another place. It starts at once and settles
 * without overshoot. The sign-in buttons use the same curve as a CSS transition.
 */
export const SIGN_IN_EASE_MOVE = Easing.bezier(0.32, 0.72, 0, 1);

/** A soft, symmetric curve for text that changes in place. */
export const SIGN_IN_TEXT_EASE = Easing.bezier(0.45, 0, 0.55, 1);

// CSS animations take `cubicBezier`; `withTiming` and keyframes take a worklet `Easing` function.
const ENTER_EASE = cubicBezier(0.23, 1, 0.32, 1);

const ENTER_MS = 220;
const EXIT_MS = 120;
const RISE = 8;

/** How one element comes in. `SignInEntrance` plays it. */
export type Entrance = CSSAnimationProperties & { animationDelay: number; animationDuration: number };

/**
 * An entrance is a CSS animation over an element that is visible without it: only the animation
 * hides the element, during the delay. A Reanimated `entering` animation instead hides the native
 * view until its first frame, so an entrance that a slow phone drops leaves the view invisible.
 */
function entrance(delay: number, duration: number, offset?: { translateX: number } | { translateY: number }) {
  const from = offset ? { opacity: 0, transform: [offset] } : { opacity: 0 };
  const rest = offset && ("translateX" in offset ? { translateX: 0 } : { translateY: 0 });
  const to = rest ? { opacity: 1, transform: [rest] } : { opacity: 1 };
  return {
    animationName: { from, to },
    animationDuration: duration,
    animationDelay: delay,
    animationTimingFunction: ENTER_EASE,
    // Holds the start values during the delay, so a staggered element never shows before its turn.
    animationFillMode: "backwards",
  } satisfies Entrance;
}

/** The entrances and fades of the sign-in screen. Reduced motion keeps the fades and drops all movement. */
export function signInMotion(reduced: boolean) {
  const fadeIn = (delay = 0) => entrance(reduced ? 0 : delay, ENTER_MS);
  return {
    /** An element that rises into place. `delay` staggers a group. */
    enter: (delay = 0): Entrance => (reduced ? fadeIn() : entrance(delay, ENTER_MS, { translateY: RISE })),
    /** A cross-fade in place, for text that changes but keeps its position. */
    fadeIn,
    fadeOut: FadeOut.duration(EXIT_MS),
  };
}

export type SignInMotion = ReturnType<typeof signInMotion>;

/** Where a pane comes from, or goes to. */
export type PaneDirection = "vertical" | "left" | "right";

// A pane waits for the block to make room: it starts when the block has done most of its move. A
// pane that only changes places beside another one starts sooner.
export const PANE_ENTER_DELAY_MS = 320;
export const PANE_SIDE_ENTER_DELAY_MS = 160;
export const PANE_STAGGER_MS = 45;
const PANE_ENTER_MS = 300;
const PANE_EXIT_MS = 160;
const PANE_RISE = 10;
const PANE_SHIFT = 24;

/**
 * The entrance of one element of a pane: the elements rise in one after another, or come in from
 * the side when the pane replaces another one beside it. Reduced motion keeps only a fade.
 */
export function paneEnter(index: number, from: PaneDirection, reduced: boolean, startMs: number): Entrance {
  if (reduced) return entrance(index * PANE_STAGGER_MS, ENTER_MS);
  const delay = startMs + index * PANE_STAGGER_MS;
  if (from === "vertical") return entrance(delay, PANE_ENTER_MS, { translateY: PANE_RISE });
  return entrance(delay, PANE_ENTER_MS, { translateX: from === "left" ? -PANE_SHIFT : PANE_SHIFT });
}

/** The pane leaves as one piece, down a little or to the side, before the next one comes in. */
export function paneExit(to: PaneDirection, reduced: boolean) {
  if (reduced) return FadeOut.duration(EXIT_MS);
  const x = to === "left" ? -PANE_SHIFT : to === "right" ? PANE_SHIFT : 0;
  const y = to === "vertical" ? PANE_RISE : 0;
  return new Keyframe({
    0: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }] },
    100: { opacity: 0, transform: [{ translateX: x }, { translateY: y }], easing: SIGN_IN_EASE_OUT },
  }).duration(PANE_EXIT_MS);
}
