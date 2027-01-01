import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What provider state reaches in main: connecting, signing in and refreshing providers, and the
 * runtimes Pokebots installs for them, on this computer or on a host the account administers.
 */
export interface ProvidersPort {
  cancelProviderCodeLogin: PokebotsDesktopApi["cancelProviderCodeLogin"];
  connectProvider: PokebotsDesktopApi["connectProvider"];
  connectProviderInMainlandChina: PokebotsDesktopApi["connectProviderInMainlandChina"];
  cancelProviderSignIn: PokebotsDesktopApi["cancelProviderSignIn"];
  refreshAgentProviders: PokebotsDesktopApi["refreshAgentProviders"];
  setProviderOn: PokebotsDesktopApi["setProviderOn"];
  restartProvider: PokebotsDesktopApi["restartProvider"];
  cancelProviderRestart: PokebotsDesktopApi["cancelProviderRestart"];
  chooseInstalledCli: PokebotsDesktopApi["chooseInstalledCli"];
  startProviderCodeLogin: PokebotsDesktopApi["startProviderCodeLogin"];
  providerRuntimes: PokebotsDesktopApi["providerRuntimes"];
  connectProviderAccount: PokebotsDesktopApi["connectProviderAccount"];
  connectProviderAccountKey: PokebotsDesktopApi["connectProviderAccountKey"];
  cancelProviderAccountSignIn: PokebotsDesktopApi["cancelProviderAccountSignIn"];
  renameProviderAccount: PokebotsDesktopApi["renameProviderAccount"];
  removeProviderAccount: PokebotsDesktopApi["removeProviderAccount"];
  setProviderAccountPool: PokebotsDesktopApi["setProviderAccountPool"];
  signOutProvider: PokebotsDesktopApi["signOutProvider"];
  providerUsageResets: PokebotsDesktopApi["providerUsageResets"];
  resetProviderUsage: PokebotsDesktopApi["resetProviderUsage"];
  /** The same, for the host of a joined server the account administers. */
  providerAdmin: PokebotsDesktopApi["providerAdmin"];
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function providersPort(): ProvidersPort {
  return window.pokebots;
}
