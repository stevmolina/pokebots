import { useCSSVariable } from "uniwind";

/**
 * The colors of the sign-in controls. The accent marks input focus. `--pokebots-border-strong` is almost invisible on the dark canvas,
 * so a control shows as a filled surface with a clear ring only when it has focus or a state.
 */
export function useSignInColors() {
  const surface = useCSSVariable("--pokebots-bg-control-active");
  const brand = useCSSVariable("--pokebots-accent-text");
  const actionForeground = useCSSVariable("--pokebots-action-foreground");
  const text = useCSSVariable("--pokebots-text-primary");
  const muted = useCSSVariable("--pokebots-text-muted");
  const danger = useCSSVariable("--pokebots-danger");
  const success = useCSSVariable("--pokebots-success");
  const radius = useCSSVariable("--pokebots-radius-lg");
  return {
    surface: String(surface ?? "#2a2a2a"),
    brand: String(brand),
    actionForeground: String(actionForeground),
    text: String(text ?? "#ffffff"),
    muted: String(muted ?? "#979797"),
    danger: String(danger ?? "#fd2f3b"),
    success: String(success ?? "#31cf76"),
    radius: Number.parseFloat(String(radius ?? "12")),
  };
}

export type SignInColors = ReturnType<typeof useSignInColors>;

/** The height of every sign-in control, so a button and the field that replaces it match. */
export const SIGN_IN_CONTROL_HEIGHT = 52;
