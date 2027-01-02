import type { AppInfo } from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import {
  Bell,
  CircleArrowDown,
  CreditCard,
  MessageCircle,
  Mic,
  MousePointer2,
  Palette,
  PanelRight,
  PanelTop,
  Power,
  Server,
  Settings,
  Smartphone,
  UserRound,
} from "@pokebots/ui";

export type SettingsTab =
  | "general"
  | "appearance"
  | "app-behavior"
  | "notifications"
  | "voice"
  | "dynamic-island"
  | "agent-dock"
  | "quick-chat"
  | "computer-use"
  | "profile"
  | "billing"
  | "mobile-connect"
  | "updates"
  | "hosted-servers"
  | "machines";

/**
 * A row of a tab that the settings search finds. The title key is also the anchor of the row: the
 * row markup sets `data-settings-row` to this key, so a search result can move to the row.
 */
type SettingsRow = {
  titleKey: AppTextKey;
  descriptionKey?: AppTextKey;
  /** Other words that find the row, such as other names for it. The row does not show them. */
  keywordsKey?: AppTextKey;
  /** True: the row shows only on macOS. False: never on macOS. Missing: on each platform. */
  macOS?: boolean;
  /** True: the row shows only while the app shows this computer, and not a joined server. */
  thisComputer?: boolean;
};

/** False for a row that this window does not show, so the search does not find it. */
export function settingsRowShown(
  row: { macOS?: boolean; thisComputer?: boolean },
  platform: AppInfo["platform"] | undefined,
  joinedServer: boolean,
): boolean {
  if (row.thisComputer && joinedServer) return false;
  return row.macOS === undefined || row.macOS === (platform === "darwin");
}

/**
 * A tab holds the keys of its label and its header text, not the text itself. The list is read at
 * module level, before any component exists to translate it, and a label captured there would keep
 * the language the app started in. `rows` lists the rows of the tab in page order, for the search.
 */
type SettingsNavItem = {
  value: SettingsTab;
  titleKey: AppTextKey;
  descriptionKey: AppTextKey;
  icon: typeof Settings;
  /** The label of the group of the tab. The first tabs, which most users need, have no group. */
  group?: AppTextKey;
  rows: ReadonlyArray<SettingsRow>;
};

/** The tabs in the order of the section list. The tabs that most users need come first. */
export const navItems: ReadonlyArray<SettingsNavItem> = [
  {
    value: "general",
    titleKey: "settings.tab.general.title",
    descriptionKey: "settings.tab.general.description",
    icon: Settings,
    rows: [
      { titleKey: "settings.sendShortcut.title", descriptionKey: "settings.sendShortcut.description" },
      { titleKey: "sidebar.order.title", descriptionKey: "settings.chatOrder.description" },
      { titleKey: "settings.showAgentSteps.title", descriptionKey: "settings.showAgentSteps.description" },
      {
        titleKey: "settings.compactMessageActions.title",
        descriptionKey: "settings.compactMessageActions.description",
      },
      { titleKey: "settings.externalLinks.title", descriptionKey: "settings.externalLinks.description" },
      { titleKey: "settings.analytics.title", descriptionKey: "settings.analytics.description" },
      {
        titleKey: "settings.localAccess.title",
        descriptionKey: "settings.localAccess.description",
        thisComputer: true,
      },
    ],
  },
  {
    value: "appearance",
    titleKey: "settings.appearance.title",
    descriptionKey: "settings.tab.appearance.description",
    icon: Palette,
    rows: [
      { titleKey: "settings.appearance.theme.title", descriptionKey: "settings.appearance.theme.description" },
      {
        titleKey: "settings.appearance.transparentWindow.title",
        descriptionKey: "settings.appearance.transparentWindow.description",
        macOS: true,
      },
      { titleKey: "settings.logoColor.title", descriptionKey: "settings.logoColor.description" },
      { titleKey: "settings.chatColor.title", descriptionKey: "settings.chatColor.description" },
      { titleKey: "settings.chatBackground.title", descriptionKey: "settings.chatBackground.description" },
      { titleKey: "settings.chatBackdrop.title", descriptionKey: "settings.chatBackdrop.description" },
      { titleKey: "settings.language.title", descriptionKey: "settings.language.description" },
      { titleKey: "settings.interfaceSize.title", descriptionKey: "settings.interfaceSize.description" },
      { titleKey: "settings.interfaceFont.title", descriptionKey: "settings.interfaceFont.description" },
      { titleKey: "settings.codeFont.title", descriptionKey: "settings.codeFont.description" },
      { titleKey: "settings.backgroundBlur.title", descriptionKey: "settings.backgroundBlur.description" },
      { titleKey: "settings.movingFaces.title", descriptionKey: "settings.movingFaces.description" },
    ],
  },
  {
    value: "notifications",
    titleKey: "settings.tab.notifications.title",
    descriptionKey: "settings.tab.notifications.description",
    icon: Bell,
    rows: [
      { titleKey: "settings.notifications.whatYouHear" },
      { titleKey: "settings.desktopNotifications.title", descriptionKey: "settings.desktopNotifications.description" },
      { titleKey: "settings.notificationPreview.title", descriptionKey: "settings.notificationPreview.description" },
      { titleKey: "settings.testNotification.title", descriptionKey: "settings.testNotification.description" },
      { titleKey: "settings.taskSound.title", descriptionKey: "settings.taskSound.description" },
      { titleKey: "settings.soundFeedback.title", descriptionKey: "settings.soundFeedback.description" },
    ],
  },
  {
    value: "voice",
    titleKey: "settings.tab.voice.title",
    descriptionKey: "settings.tab.voice.description",
    icon: Mic,
    rows: [
      { titleKey: "settings.voice.dictation.section" },
      { titleKey: "settings.voice.language.section", descriptionKey: "settings.voice.language.description" },
      { titleKey: "settings.voice.pause.title", descriptionKey: "settings.voice.pause.description" },
      {
        titleKey: "settings.voice.speech.readReplies.title",
        descriptionKey: "settings.voice.speech.readReplies.description",
      },
      { titleKey: "settings.voice.speech.voice.title" },
      { titleKey: "settings.voice.speech.speed.title" },
      { titleKey: "settings.voice.geminiLive.title", descriptionKey: "settings.voice.geminiLive.description" },
      { titleKey: "settings.voice.timings.title", descriptionKey: "settings.voice.timings.description" },
      {
        titleKey: "settings.voice.speech.codexLive.title",
        descriptionKey: "settings.voice.speech.codexLive.description",
      },
    ],
  },
  {
    value: "profile",
    titleKey: "settings.tab.profile.title",
    descriptionKey: "settings.tab.profile.description",
    icon: UserRound,
    group: "settings.sections.group.account",
    rows: [
      { titleKey: "sharedRooms.yourId", keywordsKey: "settings.search.yourIdKeywords" },
      { titleKey: "settings.profile.email.title", descriptionKey: "settings.profile.email.description" },
      { titleKey: "settings.profile.sessions.title", descriptionKey: "settings.profile.sessions.description" },
    ],
  },
  {
    value: "billing",
    titleKey: "settings.tab.billing.title",
    descriptionKey: "settings.tab.billing.description",
    icon: CreditCard,
    group: "settings.sections.group.account",
    rows: [],
  },
  {
    value: "mobile-connect",
    titleKey: "settings.tab.mobileConnect.title",
    descriptionKey: "settings.tab.mobileConnect.description",
    icon: Smartphone,
    group: "settings.sections.group.account",
    rows: [
      {
        titleKey: "settings.mobileConnect.phones.title",
        descriptionKey: "settings.mobileConnect.phones.description",
      },
      { titleKey: "settings.mobileConnect.phones.add", descriptionKey: "settings.mobileConnect.add.question" },
      { titleKey: "settings.mobileConnect.link.title", descriptionKey: "settings.mobileConnect.link.cardHint" },
      {
        titleKey: "settings.mobileConnect.route.title",
        descriptionKey: "settings.mobileConnect.route.description",
      },
    ],
  },
  {
    value: "app-behavior",
    titleKey: "settings.appBehavior.title",
    descriptionKey: "settings.tab.appBehavior.description",
    icon: Power,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.launchAtLogin.title", descriptionKey: "settings.launchAtLogin.description" },
      { titleKey: "settings.restoreWorkspace.title", descriptionKey: "settings.restoreWorkspace.description" },
      { titleKey: "settings.keepRemoteSessions.title", descriptionKey: "settings.keepRemoteSessions.description" },
      { titleKey: "settings.quitGuard.title", descriptionKey: "settings.quitGuard.description", macOS: true },
      { titleKey: "settings.keepRunning.title", descriptionKey: "settings.keepRunning.description", macOS: false },
      { titleKey: "settings.menuBar.title", descriptionKey: "settings.menuBar.description", macOS: true },
      { titleKey: "settings.keepAwake.title", descriptionKey: "settings.keepAwake.description" },
      { titleKey: "settings.keepAwakeOnBattery.title", descriptionKey: "settings.keepAwakeOnBattery.description" },
    ],
  },
  {
    value: "dynamic-island",
    titleKey: "settings.tab.dynamicIsland.title",
    descriptionKey: "settings.tab.dynamicIsland.description",
    icon: PanelTop,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.notch.show.title", descriptionKey: "settings.notch.show.description", macOS: true },
      {
        titleKey: "settings.notch.show.titleTopOfScreen",
        descriptionKey: "settings.notch.show.description",
        macOS: false,
      },
      { titleKey: "settings.notch.needsYouOnly.title", descriptionKey: "settings.notch.needsYouOnly.description" },
      { titleKey: "settings.notch.idle.title", descriptionKey: "settings.notch.idle.description" },
      { titleKey: "settings.notch.displays.title", descriptionKey: "settings.notch.displays.description" },
      { titleKey: "settings.notch.haptics.title", descriptionKey: "settings.notch.haptics.description", macOS: true },
      { titleKey: "settings.notch.servers.title", descriptionKey: "settings.notch.servers.description" },
      { titleKey: "settings.notch.size.title", descriptionKey: "settings.notch.size.description" },
    ],
  },
  {
    value: "agent-dock",
    titleKey: "settings.tab.agentDock.title",
    descriptionKey: "settings.tab.agentDock.description",
    icon: PanelRight,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.agentDock.show.title", descriptionKey: "settings.agentDock.show.description" },
      { titleKey: "settings.agentDock.placement.title", descriptionKey: "settings.agentDock.placement.description" },
      { titleKey: "settings.agentDock.display.title", descriptionKey: "settings.agentDock.display.description" },
      { titleKey: "settings.agentDock.size.title", descriptionKey: "settings.agentDock.size.description" },
      { titleKey: "settings.agentDock.agents.title" },
    ],
  },
  {
    value: "quick-chat",
    titleKey: "settings.tab.quickChat.title",
    descriptionKey: "settings.tab.quickChat.description",
    icon: MessageCircle,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.quickChat.show.title", descriptionKey: "settings.quickChat.show.description" },
      { titleKey: "settings.quickChat.shortcut.title", descriptionKey: "settings.quickChat.shortcut.description" },
    ],
  },
  {
    value: "computer-use",
    titleKey: "settings.tab.computerUse.title",
    descriptionKey: "settings.tab.computerUse.description",
    icon: MousePointer2,
    group: "settings.sections.group.thisComputer",
    rows: [{ titleKey: "computerUse.permissions.title", descriptionKey: "computerUse.permissions.description" }],
  },
  {
    value: "updates",
    titleKey: "settings.tab.updates.title",
    descriptionKey: "settings.tab.updates.description",
    icon: CircleArrowDown,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.updates.track.title", descriptionKey: "settings.updates.track.description" },
      { titleKey: "settings.updates.idleRestart.title" },
      { titleKey: "settings.updates.autoDownload.title", descriptionKey: "settings.updates.autoDownload.description" },
      { titleKey: "settings.updates.autoInstall.title", descriptionKey: "settings.updates.autoInstall.description" },
      {
        titleKey: "settings.updates.autoUpdateProviders.title",
        descriptionKey: "settings.updates.autoUpdateProviders.description",
      },
      {
        titleKey: "settings.updates.keepAgentsRunning.title",
        descriptionKey: "settings.updates.keepAgentsRunning.description",
      },
      { titleKey: "settings.updates.allowRemote.title", descriptionKey: "settings.updates.allowRemote.description" },
      { titleKey: "settings.updates.managed.title", descriptionKey: "settings.updates.managed.description" },
    ],
  },
  {
    value: "hosted-servers",
    titleKey: "settings.tab.hostedServers.title",
    descriptionKey: "settings.tab.hostedServers.description",
    icon: Server,
    rows: [],
  },
  {
    value: "machines",
    titleKey: "app.settingsPage.machines",
    descriptionKey: "settings.tab.machines.description",
    icon: Server,
    rows: [],
  },
];

/** A section of the list on the left of the settings. A section with several tabs shows them as chips. */
export type SettingsSection =
  | "general"
  | "appearance"
  | "notifications"
  | "voice"
  | "account"
  | "computer"
  | "updates"
  | "machines";

type SettingsSectionItem = {
  value: SettingsSection;
  titleKey: AppTextKey;
  /** The tabs of the section, in the order of its chips. The first is the one that the section opens on. */
  tabs: ReadonlyArray<SettingsTab>;
};

/**
 * The eight sections of the settings list. Each tab keeps its own panel, so a link to one tab still opens
 * it: the section that holds the tab opens with that tab chosen.
 */
export const settingsSections: ReadonlyArray<SettingsSectionItem> = [
  { value: "general", titleKey: "settings.tab.general.title", tabs: ["general"] },
  { value: "appearance", titleKey: "settings.appearance.title", tabs: ["appearance"] },
  { value: "notifications", titleKey: "settings.tab.notifications.title", tabs: ["notifications"] },
  { value: "voice", titleKey: "settings.tab.voice.title", tabs: ["voice"] },
  {
    value: "account",
    titleKey: "settings.sections.group.account",
    tabs: ["profile", "billing", "mobile-connect"],
  },
  {
    value: "computer",
    titleKey: "settings.sections.group.thisComputer",
    tabs: ["app-behavior", "dynamic-island", "agent-dock", "quick-chat", "computer-use"],
  },
  { value: "updates", titleKey: "settings.tab.updates.title", tabs: ["updates"] },
  { value: "machines", titleKey: "app.settingsPage.machines", tabs: ["machines"] },
];

/** The section that holds a tab. Hosted servers lives in Billing, so it belongs to Account. */
export function sectionOfTab(tab: SettingsTab): SettingsSectionItem {
  const target = tab === "hosted-servers" ? "billing" : tab;
  const found = settingsSections.find((section) => section.tabs.includes(target));
  if (!found) throw new Error(`Settings tab without a section: ${tab}`);
  return found;
}

export function navItem(tab: SettingsTab): SettingsNavItem {
  const found = navItems.find((item) => item.value === tab);
  if (!found) throw new Error(`Unknown settings tab: ${tab}`);
  return found;
}

/**
 * Whether the settings panel and its search show the tab. Hosted servers opens from its own entry, not
 * from this panel. The Dynamic Island, the agent dock and Quick Chat are features of the main window on
 * macOS, Windows and Linux.
 */
export function settingsTabShown(
  tab: SettingsTab,
  window: { platform: AppInfo["platform"] | undefined; chatWindow: boolean },
): boolean {
  if (tab === "hosted-servers") return false;
  if (tab === "dynamic-island") return dynamicIslandSettingsShown(window.platform, window.chatWindow);
  if (tab === "agent-dock" || tab === "quick-chat") return window.platform !== undefined && !window.chatWindow;
  return true;
}

/**
 * The Dynamic Island exists on macOS, Windows and Linux, and only the main window owns it: main rejects
 * its calls from a chat window.
 */
export function dynamicIslandSettingsShown(platform: AppInfo["platform"] | undefined, chatWindow: boolean): boolean {
  return platform !== undefined && !chatWindow;
}
