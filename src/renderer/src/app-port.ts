import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";
import type { CompanySignInCalls } from "./features/servers/ServerCompanySignInSection";

/**
 * What the app shell and the cross-domain root modules reach in main, plus the shell actions
 * (`openUrl`, `openExternal`) that several domains share.
 */
export interface AppPort {
  independent: PokebotsDesktopApi["independent"];
  agentComputer: PokebotsDesktopApi["agentComputer"];
  getAppInfo: PokebotsDesktopApi["getAppInfo"];
  getAppAppearancePreference: PokebotsDesktopApi["getAppAppearancePreference"];
  getAppInterfaceSizePreference: PokebotsDesktopApi["getAppInterfaceSizePreference"];
  getAppLanguagePreference: PokebotsDesktopApi["getAppLanguagePreference"];
  getAppLogoColorPreference: PokebotsDesktopApi["getAppLogoColorPreference"];
  listInstalledFonts: PokebotsDesktopApi["listInstalledFonts"];
  onAppAppearancePreference: PokebotsDesktopApi["onAppAppearancePreference"];
  onAppInterfaceSizePreference: PokebotsDesktopApi["onAppInterfaceSizePreference"];
  onAppLanguagePreference: PokebotsDesktopApi["onAppLanguagePreference"];
  onAppLogoColorPreference: PokebotsDesktopApi["onAppLogoColorPreference"];
  openExternal: PokebotsDesktopApi["openExternal"];
  getSentMessageStats: PokebotsDesktopApi["getSentMessageStats"];
  reportRendererTiming: PokebotsDesktopApi["reportRendererTiming"];
  recordConnectionLog: PokebotsDesktopApi["recordConnectionLog"];
  openUrl: PokebotsDesktopApi["openUrl"];
  openChatWindow: PokebotsDesktopApi["openChatWindow"];
  getChatWindows: PokebotsDesktopApi["getChatWindows"];
  onChatWindows: PokebotsDesktopApi["onChatWindows"];
  onQuitShortcutHint: PokebotsDesktopApi["onQuitShortcutHint"];
  onRunShortcut: PokebotsDesktopApi["onRunShortcut"];
  onOpenLinkInPanel: PokebotsDesktopApi["onOpenLinkInPanel"];
  takePendingEntityLink: PokebotsDesktopApi["takePendingEntityLink"];
  onOpenEntityLink: PokebotsDesktopApi["onOpenEntityLink"];
  setAppAppearancePreference: PokebotsDesktopApi["setAppAppearancePreference"];
  setAppInterfaceSizePreference: PokebotsDesktopApi["setAppInterfaceSizePreference"];
  setAppLanguagePreference: PokebotsDesktopApi["setAppLanguagePreference"];
  setAppLogoColorPreference: PokebotsDesktopApi["setAppLogoColorPreference"];
  agent: Pick<
    PokebotsDesktopApi["agent"],
    "readConversationPage" | "searchConversationMessages" | "searchConversationFiles" | "listRoutines" | "listAgents"
  >;
  agentTemplates: Pick<PokebotsDesktopApi["agentTemplates"], "onOpenLink" | "takePendingLink">;
  acpRegistry: PokebotsDesktopApi["acpRegistry"];
  hostedSites: PokebotsDesktopApi["hostedSites"];
  billing: PokebotsDesktopApi["billing"];
  license: PokebotsDesktopApi["license"];
  auth: CompanySignInCalls;
  hostedServers: PokebotsDesktopApi["hostedServers"];
  localAccess: PokebotsDesktopApi["localAccess"];
  routineFeed: PokebotsDesktopApi["routineFeed"];
  events: PokebotsDesktopApi["events"];
  plugins: Pick<PokebotsDesktopApi["plugins"], "onOpenListing" | "takePendingListing">;
  marketplace: Pick<PokebotsDesktopApi["marketplace"], "onOpenListing" | "takePendingListing">;
  servers: Pick<PokebotsDesktopApi["servers"], "onInvite" | "takePendingInvite">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function appPort(): AppPort {
  return window.pokebots;
}
