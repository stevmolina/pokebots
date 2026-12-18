/** The page with the installers. It has no imports, so the entry of the main process can use it. */
export const DOWNLOAD_URL =
  process.env.POKEBOTS_PUBLIC_MAC === "1" ? "https://pokebots.xyz" : "https://openbot.run/download";
/** The list of desktop releases, with the installers of each version. */
export const RELEASES_URL =
  process.env.POKEBOTS_PUBLIC_MAC === "1"
    ? "https://github.com/stevmolina/pokebots/releases"
    : "https://github.com/nightly-labs/openbot/releases";
