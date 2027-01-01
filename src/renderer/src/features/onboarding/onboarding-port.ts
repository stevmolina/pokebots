import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What onboarding reaches in main: the saved setup, the preview of an invite before the user
 * joins, the browser for the Terms of Service and the Privacy Policy, and the first value of the
 * analytics box.
 */
export interface OnboardingPort {
  getSetupState: PokebotsDesktopApi["getSetupState"];
  saveSetup: PokebotsDesktopApi["saveSetup"];
  onSetupState: PokebotsDesktopApi["onSetupState"];
  servers: Pick<PokebotsDesktopApi["servers"], "previewInvite">;
  openUrl: PokebotsDesktopApi["openUrl"];
  getAnalyticsDefault: PokebotsDesktopApi["getAnalyticsDefault"];
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function onboardingPort(): OnboardingPort {
  return window.pokebots;
}
