import { isAppLinkProtocol } from "@pokebots/contracts/link-schemes";

/**
 * The link that expo-sharing opens: the iOS share extension after it saves the share, and Android
 * for a share intent. It carries nothing; the share waits in native storage.
 */
export function isIncomingShareLink(path: string): boolean {
  try {
    const url = new URL(path);
    return isAppLinkProtocol(url.protocol) && url.host === "expo-sharing";
  } catch {
    return false;
  }
}
