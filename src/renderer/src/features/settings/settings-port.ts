import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What the settings context reaches in main: the app-wide preferences, the switches for updates,
 * notifications and the Dynamic Island, the local agents and their background processes of the
 * Agents tab, and the agents and the user's own notification levels of each server for the
 * Notifications tab.
 */
export interface SettingsPort {
  getAgentDefaults: PokebotsDesktopApi["getAgentDefaults"];
  getAgentMemoryLimitPreference: PokebotsDesktopApi["getAgentMemoryLimitPreference"];
  getAnalyticsPreference: PokebotsDesktopApi["getAnalyticsPreference"];
  getAppBehaviorPreference: PokebotsDesktopApi["getAppBehaviorPreference"];
  getApprovalAutomation: PokebotsDesktopApi["getApprovalAutomation"];
  getBusyMessageModePreference: PokebotsDesktopApi["getBusyMessageModePreference"];
  getExternalLinkPreference: PokebotsDesktopApi["getExternalLinkPreference"];
  listExternalLinkBrowsers: PokebotsDesktopApi["listExternalLinkBrowsers"];
  chooseExternalLinkApp: PokebotsDesktopApi["chooseExternalLinkApp"];
  onExternalLinkFallback: PokebotsDesktopApi["onExternalLinkFallback"];
  getRemoteNetworkRoute: PokebotsDesktopApi["getRemoteNetworkRoute"];
  getRemoteSessionReusePreference: PokebotsDesktopApi["getRemoteSessionReusePreference"];
  onAgentMemoryLimitPreference: PokebotsDesktopApi["onAgentMemoryLimitPreference"];
  onAnalyticsPreference: PokebotsDesktopApi["onAnalyticsPreference"];
  onApprovalAutomation: PokebotsDesktopApi["onApprovalAutomation"];
  onOpenSettings: PokebotsDesktopApi["onOpenSettings"];
  onOpenUpdateSettings: PokebotsDesktopApi["onOpenUpdateSettings"];
  setAnalyticsPreference: PokebotsDesktopApi["setAnalyticsPreference"];
  setAppBehaviorPreference: PokebotsDesktopApi["setAppBehaviorPreference"];
  setExternalLinkPreference: PokebotsDesktopApi["setExternalLinkPreference"];
  setRemoteNetworkRoute: PokebotsDesktopApi["setRemoteNetworkRoute"];
  setRemoteSessionReusePreference: PokebotsDesktopApi["setRemoteSessionReusePreference"];
  agent: Pick<
    PokebotsDesktopApi["agent"],
    "listAgents" | "updateAgent" | "listAgentNotificationLevels" | "setAgentNotificationLevel" | "onScopedEvent"
  >;
  dynamicIsland: Pick<
    PokebotsDesktopApi["dynamicIsland"],
    "getBuiltInDisplayGeometry" | "getPreference" | "onPreference" | "setPreference" | "setXWayland"
  >;
  notifications: Pick<PokebotsDesktopApi["notifications"], "getPreference" | "openSettings" | "setPreference" | "test">;
  update: Pick<PokebotsDesktopApi["update"], "getPreference" | "onPreference" | "setPreference">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function settingsPort(): SettingsPort {
  return window.pokebots;
}
