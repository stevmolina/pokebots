import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What the account context reaches in main: the Pokebots account session, its devices, and the
 * usage the page rail and the Usage page show.
 */
export interface AccountPort {
  agent: Pick<PokebotsDesktopApi["agent"], "getUsage">;
  auth: Pick<
    PokebotsDesktopApi["auth"],
    | "cancelMobileConnect"
    | "createMobileConnect"
    | "createMobileConnectLink"
    | "getMobileConnectLink"
    | "getState"
    | "listSavedAccounts"
    | "switchAccount"
    | "listAccountSessions"
    | "listMobileConnectedDevices"
    | "logout"
    | "onEvent"
    | "openCompanySignIn"
    | "requestEmailCode"
    | "retry"
    | "revokeAccountSession"
    | "revokeMobileConnectedDevice"
    | "revokeMobileConnectLink"
    | "updateAvatar"
    | "updateChatColor"
    | "updateName"
    | "verifyEmailCode"
  >;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function accountPort(): AccountPort {
  return window.pokebots;
}
