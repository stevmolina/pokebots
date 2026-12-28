import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";
import type { CompanySignInCalls } from "./features/servers/ServerCompanySignInSection";

/**
 * What the app shell and the cross-domain root modules reach in main, plus the shell actions
 * (`openUrl`, `openExternal`) that several domains share.
 */
export interface AppPort {
  independent: OpenBotDesktopApi["independent"];
  agentComputer: OpenBotDesktopApi["agentComputer"];
  getAppInfo: OpenBotDesktopApi["getAppInfo"];
  getAppAppearancePreference: OpenBotDesktopApi["getAppAppearancePreference"];
  getAppInterfaceSizePreference: OpenBotDesktopApi["getAppInterfaceSizePreference"];
  getAppLanguagePreference: OpenBotDesktopApi["getAppLanguagePreference"];
  getAppLogoColorPreference: OpenBotDesktopApi["getAppLogoColorPreference"];
  listInstalledFonts: OpenBotDesktopApi["listInstalledFonts"];
  onAppAppearancePreference: OpenBotDesktopApi["onAppAppearancePreference"];
  onAppInterfaceSizePreference: OpenBotDesktopApi["onAppInterfaceSizePreference"];
  onAppLanguagePreference: OpenBotDesktopApi["onAppLanguagePreference"];
  onAppLogoColorPreference: OpenBotDesktopApi["onAppLogoColorPreference"];
  openExternal: OpenBotDesktopApi["openExternal"];
  getSentMessageStats: OpenBotDesktopApi["getSentMessageStats"];
  reportRendererTiming: OpenBotDesktopApi["reportRendererTiming"];
  recordConnectionLog: OpenBotDesktopApi["recordConnectionLog"];
  openUrl: OpenBotDesktopApi["openUrl"];
  openChatWindow: OpenBotDesktopApi["openChatWindow"];
  getChatWindows: OpenBotDesktopApi["getChatWindows"];
  onChatWindows: OpenBotDesktopApi["onChatWindows"];
  onQuitShortcutHint: OpenBotDesktopApi["onQuitShortcutHint"];
  onRunShortcut: OpenBotDesktopApi["onRunShortcut"];
  onOpenLinkInPanel: OpenBotDesktopApi["onOpenLinkInPanel"];
  takePendingEntityLink: OpenBotDesktopApi["takePendingEntityLink"];
  onOpenEntityLink: OpenBotDesktopApi["onOpenEntityLink"];
  setAppAppearancePreference: OpenBotDesktopApi["setAppAppearancePreference"];
  setAppInterfaceSizePreference: OpenBotDesktopApi["setAppInterfaceSizePreference"];
  setAppLanguagePreference: OpenBotDesktopApi["setAppLanguagePreference"];
  setAppLogoColorPreference: OpenBotDesktopApi["setAppLogoColorPreference"];
  agent: Pick<
    OpenBotDesktopApi["agent"],
    "readConversationPage" | "searchConversationMessages" | "searchConversationFiles" | "listRoutines" | "listAgents"
  >;
  agentTemplates: Pick<OpenBotDesktopApi["agentTemplates"], "onOpenLink" | "takePendingLink">;
  acpRegistry: OpenBotDesktopApi["acpRegistry"];
  hostedSites: OpenBotDesktopApi["hostedSites"];
  billing: OpenBotDesktopApi["billing"];
  license: OpenBotDesktopApi["license"];
  auth: CompanySignInCalls;
  hostedServers: OpenBotDesktopApi["hostedServers"];
  localAccess: OpenBotDesktopApi["localAccess"];
  routineFeed: OpenBotDesktopApi["routineFeed"];
  events: OpenBotDesktopApi["events"];
  plugins: Pick<OpenBotDesktopApi["plugins"], "onOpenListing" | "takePendingListing">;
  marketplace: Pick<OpenBotDesktopApi["marketplace"], "onOpenListing" | "takePendingListing">;
  servers: Pick<OpenBotDesktopApi["servers"], "onInvite" | "takePendingInvite">;
}

/** Read on each call: tests and stories replace `window.openbot` per case. */
export function appPort(): AppPort {
  return window.openbot;
}
