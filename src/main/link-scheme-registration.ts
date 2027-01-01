import { APP_LINK_SCHEME, LEGACY_LINK_SCHEME } from "@pokebots/contracts/link-schemes";

/** The part of Electron's `app` that names the handler of a link scheme. */
export interface LinkSchemeApp {
  setAsDefaultProtocolClient(scheme: string): boolean;
  isDefaultProtocolClient(scheme: string): boolean;
  getApplicationNameForProtocol(url: string): string;
}

/**
 * Makes this app the handler of its links, and returns the schemes that the system refused.
 *
 * `pokebots` is this app's own. The official OpenBot app owns `openbot`, and can be installed on the
 * same computer. A build with its own data folder is a Pokebots build next to that app, so it takes
 * `openbot` only when no app handles it, which keeps released links working on a computer without the
 * official app. It never takes it from another app. The build with the released identity keeps it.
 * A Pokebots Desktop beta leaves `openbot` alone altogether.
 */
export function registerLinkSchemes(app: LinkSchemeApp, build: "released" | "pokebots" | "beta"): string[] {
  const schemes = [APP_LINK_SCHEME];
  if (
    build === "released" ||
    (build === "pokebots" &&
      (app.isDefaultProtocolClient(LEGACY_LINK_SCHEME) ||
        app.getApplicationNameForProtocol(`${LEGACY_LINK_SCHEME}://`) === ""))
  )
    schemes.push(LEGACY_LINK_SCHEME);
  return schemes.filter((scheme) => !app.setAsDefaultProtocolClient(scheme));
}
