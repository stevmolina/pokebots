import type { AppThemePalette } from "@pokebots/contracts/app-appearance";

/** `color-mix` of one palette color into transparency, as the base palettes use translucent ink. */
function clear(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function mix(color: string, other: string, percent: number): string {
  return `color-mix(in srgb, ${color}, ${other} ${percent}%)`;
}

/**
 * The tokens that a palette sets, over the light or dark palette that its scheme names. A palette
 * gives twelve colors; the other tokens of each family come from them, as the base palettes make
 * their hover, soft and strong steps from one color. Tokens not listed here keep the base value:
 * illustrations, provider logos, charts and the file colors stay as they are in each scheme.
 *
 * A dark palette puts cards, sheets and controls a step above the canvas, as `surface`. A light palette
 * is one color, as the base light palette is all white: the page, the frame, the sidebar, sheets and
 * surfaces are its canvas. Gray shows only as a fill (hover, pills, inputs), mixed from the text color,
 * and `surface` is the tab bar.
 */
function paletteTokens({ scheme, colors }: AppThemePalette): Record<string, string> {
  const light = scheme === "light";
  const raised = light ? colors.canvas : colors.surface;
  const tabsBar = light ? mix(colors.canvas, colors.surface, 30) : colors.surface;
  return {
    "--pokebots-bg-canvas": colors.canvas,
    "--pokebots-bg-canvas-clear": clear(colors.canvas, 0),
    "--pokebots-bg-frame": light ? colors.canvas : colors.frame,
    "--pokebots-bg-sidebar": light ? colors.canvas : colors.sidebar,
    "--pokebots-bg-native-sidebar": light ? colors.canvas : colors.sidebar,
    "--pokebots-bg-sheet": raised,
    "--pokebots-bg-sheet-inset": light ? mix(colors.canvas, colors.text, 5) : colors.frame,
    "--pokebots-bg-grouped": raised,
    "--pokebots-bg-surface": raised,
    "--pokebots-bg-surface-raised": light ? raised : mix(raised, colors.text, 3),
    "--pokebots-bg-control": raised,
    "--pokebots-bg-control-hover": mix(raised, colors.text, 4),
    "--pokebots-bg-control-active": mix(raised, colors.text, 8),
    "--pokebots-tabs-bar-bg": tabsBar,
    "--pokebots-tabs-pill-bg": light ? raised : mix(colors.surface, colors.text, 8),
    "--pokebots-marketplace-detail-bg": colors.frame,
    "--pokebots-bg-overlay": clear(colors.canvas, 92),
    "--pokebots-bg-glass": clear(raised, 76),
    "--pokebots-scroll-edge-overlay": clear(colors.canvas, 72),

    "--pokebots-border": clear(colors.border, 35),
    "--pokebots-border-strong": clear(colors.border, 50),
    "--pokebots-border-grouped": colors.border,
    "--pokebots-dialog-ring": clear(colors.border, 70),
    "--pokebots-image-outline": clear(colors.border, 60),
    "--pokebots-hover": clear(colors.text, 5),

    "--pokebots-text-primary": colors.text,
    "--pokebots-text-secondary": mix(colors.text, colors.textMuted, 25),
    "--pokebots-text-muted": colors.textMuted,
    "--pokebots-text-dim": mix(colors.textMuted, colors.canvas, 30),
    "--pokebots-text-placeholder": colors.textMuted,
    "--pokebots-text-readable": colors.textMuted,
    "--pokebots-text-grouped-secondary": colors.textMuted,
    "--pokebots-settings-text-muted": colors.textMuted,

    // The inverted element (the default button, a checked switch, the user's bubble) is the text
    // color on the canvas, as it is in both base palettes.
    "--pokebots-surface-light": colors.text,
    "--pokebots-text-on-light": colors.canvas,
    "--pokebots-text-muted-on-light": clear(colors.canvas, 64),
    "--pokebots-text-dim-on-light": clear(colors.canvas, 40),
    "--pokebots-border-on-light": clear(colors.canvas, 16),

    "--pokebots-accent": colors.accent,
    "--pokebots-accent-hover": mix(colors.accent, colors.text, 15),
    "--pokebots-accent-text": colors.accent,
    "--pokebots-accent-soft": clear(colors.accent, 16),
    "--pokebots-accent-strong": clear(colors.accent, 34),
    "--pokebots-text-on-accent": colors.accentForeground,

    "--pokebots-success": colors.success,
    "--pokebots-success-text": colors.success,
    "--pokebots-success-soft": clear(colors.success, 14),
    "--pokebots-success-wash": clear(colors.success, 6),
    "--pokebots-warning": colors.warning,
    "--pokebots-warning-text": colors.warning,
    "--pokebots-warning-soft": clear(colors.warning, 14),
    "--pokebots-danger": colors.danger,
    "--pokebots-danger-hover": mix(colors.danger, colors.text, 15),
    "--pokebots-danger-text": colors.danger,
    "--pokebots-danger-soft": clear(colors.danger, 14),
    "--pokebots-danger-soft-hover": clear(colors.danger, 22),
    "--pokebots-danger-focus": clear(colors.danger, 36),
    "--pokebots-danger-border": clear(colors.danger, 45),
  };
}

let applied: string[] = [];

/**
 * Sets the palette tokens on the root element, or removes them for null. Inline properties on the
 * root win over `tokens.css` and `tokens-light.css`, so the base palette shows again once they go.
 * The preload let only hex colors through, so each value is a color or a `color-mix` of colors.
 */
export function applyThemePalette(palette: AppThemePalette | null): void {
  const style = document.documentElement.style;
  for (const name of applied) style.removeProperty(name);
  applied = [];
  if (palette === null) return;
  for (const [name, value] of Object.entries(paletteTokens(palette))) {
    style.setProperty(name, value);
    applied.push(name);
  }
}
