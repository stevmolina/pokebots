import { isCompanySignInReturn } from "@/features/auth/model/company-sign-in-return";
import { acceptDevelopmentConnectLink } from "@/features/auth/model/development-connect-link";
import { designPreviewRoute } from "@/features/design-preview/model/preview-switch";
import { redirectIncomingLink } from "@/features/links/model/incoming-links";
import { isLiveActivityLink, liveActivityRoute } from "@/features/live-activity/model/live-activity-link";
import { isMessagingInstallReturn } from "@/features/servers/model/connectors";
import { isIncomingShareLink } from "@/features/share/model/share-link";
import { holdShareSheet } from "@/features/share/model/share-sheet-opener";
import { isStatusWidgetLink, statusWidgetRoute } from "@/features/status-widget/model/status-widget-link";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  // `bun run dev:mobile` pairs a simulator without a tap. DevelopmentConnectLinkHandler redeems it.
  if (acceptDevelopmentConnectLink(path, __DEV__)) return null;
  // The browser session of the Slack or Discord connector page takes the return of a Slack or Discord install.
  // The same link from another place has no install to finish, so it opens nothing.
  if (isMessagingInstallReturn(path)) return null;
  // The browser session of a company sign-in takes its return. Another copy of the link opens nothing.
  if (isCompanySignInReturn(path)) return null;
  // A cold device can connect without the home workspace. Discard external
  // parameters so a link cannot choose the destination of the owner's login.
  if (/^(?:[a-z][\w+.-]*:\/\/)?\/?independent\/?(?:[?#].*)?$/iu.test(path)) return "/independent";
  // The calm design preview, with made-up data. It reads no server, so it needs no further check.
  const preview = designPreviewRoute(path);
  if (preview) return preview;
  try {
    if (isLiveActivityLink(path)) return liveActivityRoute(path, initial);
    if (isStatusWidgetLink(path)) return statusWidgetRoute(path, initial);
    if (isIncomingShareLink(path)) {
      // Android: the share sheet waits until this route goes (`share-sheet-opener.ts`).
      holdShareSheet();
      return "/incoming-share";
    }
    return redirectIncomingLink(path, initial);
  } catch {
    return "/incoming-link";
  }
}
