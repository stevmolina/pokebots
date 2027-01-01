/**
 * The two custom schemes of app links.
 *
 * `pokebots` is this app's own scheme. `openbot` is the scheme of released links: installed apps,
 * outside registrations and shared links still carry it, and the official OpenBot app, which can be
 * installed next to Pokebots, owns it. So a reader accepts both, and a writer uses `openbot` only
 * where an installed reader or an outside registration still needs it.
 */
export const APP_LINK_SCHEME = "pokebots";
export const LEGACY_LINK_SCHEME = "openbot";

/**
 * The scheme of the "open app" buttons on web pages. A page deploys at once, but an app that is already
 * installed reads only the released scheme, so its button would do nothing. Change this to
 * `APP_LINK_SCHEME` when the installed desktop and phone apps read both.
 */
export const WEB_BUTTON_LINK_SCHEME = LEGACY_LINK_SCHEME;

/** True for the `protocol` of a parsed URL in either scheme. */
export function isAppLinkProtocol(protocol: string): boolean {
  return protocol === `${APP_LINK_SCHEME}:` || protocol === `${LEGACY_LINK_SCHEME}:`;
}

/** True when `value` is `<scheme>://<address>`, alone or with a query or a path after it, in either scheme. */
export function isAppLinkTo(value: string, address: string): boolean {
  return [APP_LINK_SCHEME, LEGACY_LINK_SCHEME].some((scheme) => {
    const link = `${scheme}://${address}`;
    return value === link || value.startsWith(`${link}?`) || value.startsWith(`${link}/`);
  });
}
