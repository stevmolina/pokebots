import { useMemo } from "react";
import { useCSSVariable } from "uniwind";

/**
 * The colors of the calm look (home, chat, drawer, the agent profile and the design preview) by role.
 * Each role reads one token of `packages/brand/src/tokens-native.css`, so the phone has one color
 * system, and the light and dark themes come from the tokens.
 */
const ROLE_TOKENS = {
  /** The list and the chat use the same flat background. */
  background: "--pokebots-bg-native-canvas",
  title: "--pokebots-text-primary",
  /** Chat preview line under a row title. */
  preview: "--pokebots-text-grouped-secondary",
  /** Row time and centered chat time stamps. */
  time: "--pokebots-text-dim",
  /** Section labels and the last gray link of the list. */
  section: "--pokebots-text-grouped-secondary",
  /** The count beside a section label, lighter than the label. */
  sectionCount: "--pokebots-text-dim",
  /** The one accent: unread dot, unread pill, links, checks. */
  accent: "--pokebots-accent",
  onAccent: "--pokebots-text-on-accent",
  /** Agent message bubble. */
  agentBubble: "--pokebots-bg-control",
  agentText: "--pokebots-text-primary",
  /** Gray circles inside the composer (+, mic). */
  composerButton: "--pokebots-bg-control-active",
  placeholder: "--pokebots-text-muted",
  icon: "--pokebots-text-primary",
  /** The solid stand-in for glass when Liquid Glass is off or Reduce Transparency is on. */
  glassFallback: "--pokebots-bg-surface-raised",
  /** Quiet lines for tasks and routine runs in a chat. */
  quietLine: "--pokebots-text-muted",
  /** Profile and its pages. */
  pageBackground: "--pokebots-bg-native-canvas",
  groupBackground: "--pokebots-bg-grouped",
  groupSeparator: "--pokebots-border-grouped",
  /** A value beside a row label, such as "Idle" or "1 active". */
  rowValue: "--pokebots-text-grouped-secondary",
  /** Group captions and the help text under a group. */
  groupCaption: "--pokebots-text-dim",
  /** The gray Edit pill and the inactive filter chips. */
  softFill: "--pokebots-bg-control-active",
  /** The active filter chip and the Done pill. */
  strongFill: "--pokebots-action",
  /** The Library list sits in one gray group. */
  libraryGroup: "--pokebots-bg-grouped",
  /** Settings and the grid sheet. */
  sheetBackground: "--pokebots-bg-sheet",
  /** Sign out and other destructive rows. */
  danger: "--pokebots-danger-text",
} as const;

export type CalmColors = { readonly [Role in keyof typeof ROLE_TOKENS]: string };

const TOKENS = Object.values(ROLE_TOKENS);

/** The calm colors of the current theme. The object stays the same until the theme changes. */
export function useCalmColors(): CalmColors {
  const values = useCSSVariable(TOKENS);
  return useMemo(() => {
    const color = (token: (typeof TOKENS)[number]) => String(values[TOKENS.indexOf(token)]);
    const colors: { [Role in keyof typeof ROLE_TOKENS]: string } = {
      background: color(ROLE_TOKENS.background),
      title: color(ROLE_TOKENS.title),
      preview: color(ROLE_TOKENS.preview),
      time: color(ROLE_TOKENS.time),
      section: color(ROLE_TOKENS.section),
      sectionCount: color(ROLE_TOKENS.sectionCount),
      accent: color(ROLE_TOKENS.accent),
      onAccent: color(ROLE_TOKENS.onAccent),
      agentBubble: color(ROLE_TOKENS.agentBubble),
      agentText: color(ROLE_TOKENS.agentText),
      composerButton: color(ROLE_TOKENS.composerButton),
      placeholder: color(ROLE_TOKENS.placeholder),
      icon: color(ROLE_TOKENS.icon),
      glassFallback: color(ROLE_TOKENS.glassFallback),
      quietLine: color(ROLE_TOKENS.quietLine),
      pageBackground: color(ROLE_TOKENS.pageBackground),
      groupBackground: color(ROLE_TOKENS.groupBackground),
      groupSeparator: color(ROLE_TOKENS.groupSeparator),
      rowValue: color(ROLE_TOKENS.rowValue),
      groupCaption: color(ROLE_TOKENS.groupCaption),
      softFill: color(ROLE_TOKENS.softFill),
      strongFill: color(ROLE_TOKENS.strongFill),
      libraryGroup: color(ROLE_TOKENS.libraryGroup),
      sheetBackground: color(ROLE_TOKENS.sheetBackground),
      danger: color(ROLE_TOKENS.danger),
    };
    return colors;
  }, [values]);
}
