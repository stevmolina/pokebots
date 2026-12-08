export type VariantId = "a" | "b" | "c";

/** The style tokens of one variant. Every screen reads these and nothing else. */
export interface VT {
  bg: string;
  surface: string;
  sheet: string;
  scrim: string;
  text: string;
  sub: string;
  faint: string;
  line: string;
  accent: string;
  onAccent: string;
  primary: string;
  onPrimary: string;
  ok: string;
  softFill: string;
  iconFill: string;
  iconBorder: boolean;
  fieldFill: string;
  composerFill: string;
  chipActive: string;
  onChipActive: string;
  userBubble: string;
  onUserBubble: string;
  cards: boolean;
  cardBorder: boolean;
  cardRadius: number;
  buttonRadius: number;
  fieldRadius: number;
  composerRadius: number;
  bubbleRadius: number;
  agentBubble: boolean;
  pillTabs: boolean;
  compactTitle: boolean;
  titleCaps: boolean;
  shadow?: string;
  glow?: string;
  glowSoft?: string;
  underlineGlow?: string;
}

const ACCENT = "#2f7cf6";

/**
 * A "Quiet": near white or near black, no cards, hairlines, accent only on unread and links.
 * B "Soft cards": soft gray canvas, rounded white surfaces, filled accent buttons.
 * C "Dark focus": dark first, compact type, thin borders, a soft accent glow on the main action.
 */
export function variantTokens(id: VariantId, dark: boolean): VT {
  if (id === "a") {
    return {
      bg: dark ? "#0b0b0c" : "#fcfcfc",
      surface: dark ? "#161617" : "#f3f3f4",
      sheet: dark ? "#161617" : "#ffffff",
      scrim: "rgba(0,0,0,0.35)",
      text: dark ? "#f4f4f5" : "#0a0a0b",
      sub: dark ? "#9a9aa0" : "#707074",
      faint: dark ? "#66666b" : "#a4a4a8",
      line: dark ? "#2a2a2d" : "#e6e6e8",
      accent: ACCENT,
      onAccent: "#ffffff",
      primary: dark ? "#f4f4f5" : "#0a0a0b",
      onPrimary: dark ? "#0a0a0b" : "#ffffff",
      ok: "#34a853",
      softFill: dark ? "#1f1f21" : "#f0f0f1",
      iconFill: "transparent",
      iconBorder: false,
      fieldFill: dark ? "#1a1a1c" : "#f3f3f4",
      composerFill: dark ? "#1a1a1c" : "#f3f3f4",
      chipActive: dark ? "#f4f4f5" : "#0a0a0b",
      onChipActive: dark ? "#0a0a0b" : "#ffffff",
      userBubble: dark ? "#232326" : "#efeff0",
      onUserBubble: dark ? "#f4f4f5" : "#0a0a0b",
      cards: false,
      cardBorder: false,
      cardRadius: 16,
      buttonRadius: 19,
      fieldRadius: 14,
      composerRadius: 24,
      bubbleRadius: 20,
      agentBubble: false,
      pillTabs: false,
      compactTitle: false,
      titleCaps: false,
    };
  }
  if (id === "b") {
    return {
      bg: dark ? "#0e0f13" : "#f3f4f8",
      surface: dark ? "#1a1c22" : "#ffffff",
      sheet: dark ? "#14161b" : "#f3f4f8",
      scrim: "rgba(10,12,20,0.4)",
      text: dark ? "#f2f3f7" : "#14161c",
      sub: dark ? "#a0a4b0" : "#5f6472",
      faint: dark ? "#6c7080" : "#9aa0ae",
      line: dark ? "#2a2d36" : "#e4e6ee",
      accent: ACCENT,
      onAccent: "#ffffff",
      primary: ACCENT,
      onPrimary: "#ffffff",
      ok: "#2fa66a",
      softFill: dark ? "#23262e" : "#e8ebf5",
      iconFill: dark ? "#1a1c22" : "#ffffff",
      iconBorder: false,
      fieldFill: dark ? "#1a1c22" : "#ffffff",
      composerFill: dark ? "#1a1c22" : "#ffffff",
      chipActive: ACCENT,
      onChipActive: "#ffffff",
      userBubble: ACCENT,
      onUserBubble: "#ffffff",
      cards: true,
      cardBorder: false,
      cardRadius: 22,
      buttonRadius: 16,
      fieldRadius: 18,
      composerRadius: 26,
      bubbleRadius: 22,
      agentBubble: true,
      pillTabs: true,
      compactTitle: false,
      titleCaps: false,
      shadow: dark ? undefined : "0 2px 10px rgba(30, 40, 80, 0.07)",
    };
  }
  return {
    bg: dark ? "#08090c" : "#f6f7f9",
    surface: dark ? "#12141a" : "#ffffff",
    sheet: dark ? "#0f1116" : "#ffffff",
    scrim: "rgba(0,0,0,0.55)",
    text: dark ? "#eceef3" : "#101218",
    sub: dark ? "#8b90a0" : "#626776",
    faint: dark ? "#585d6d" : "#9a9fad",
    line: dark ? "#22252e" : "#e2e4ea",
    accent: dark ? "#4d92ff" : ACCENT,
    onAccent: "#ffffff",
    primary: dark ? "#4d92ff" : ACCENT,
    onPrimary: "#ffffff",
    ok: "#3ddc84",
    softFill: dark ? "#181b23" : "#eceef3",
    iconFill: dark ? "#12141a" : "#ffffff",
    iconBorder: true,
    fieldFill: dark ? "#0f1116" : "#ffffff",
    composerFill: dark ? "#0f1116" : "#ffffff",
    chipActive: dark ? "#4d92ff" : ACCENT,
    onChipActive: "#ffffff",
    userBubble: dark ? "#4d92ff" : ACCENT,
    onUserBubble: "#ffffff",
    cards: true,
    cardBorder: true,
    cardRadius: 14,
    buttonRadius: 10,
    fieldRadius: 12,
    composerRadius: 16,
    bubbleRadius: 14,
    agentBubble: true,
    pillTabs: false,
    compactTitle: true,
    titleCaps: true,
    glow: dark ? "0 0 18px rgba(77, 146, 255, 0.5)" : "0 2px 10px rgba(47, 124, 246, 0.3)",
    glowSoft: dark ? "0 0 14px rgba(77, 146, 255, 0.28)" : undefined,
    underlineGlow: dark ? "0 2px 10px rgba(77, 146, 255, 0.6)" : undefined,
  };
}
