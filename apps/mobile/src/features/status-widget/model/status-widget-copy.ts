import * as Linking from "expo-linking";
import { currentText } from "@/shared/lib/text";
import { emptyStatusWidget, type StatusWidgetProps, type StatusWidgetText } from "./status-widget-state";

/** The words the widget shows. It cannot translate, so they are baked into the snapshot. */
export function statusWidgetText(): StatusWidgetText {
  const { t } = currentText();
  return {
    appName: t("mobile.liveActivity.appName"),
    emptyDetail: t("mobile.liveActivity.stale.detail"),
    unread: (count) => t("mobile.liveActivity.unread", { count }),
    working: t("mobile.liveActivity.badge.working"),
    approval: t("mobile.liveActivity.badge.approval"),
  };
}

/** `openbot://widget` on a store build, or `pokebots://widget` on TestFlight. */
export function statusWidgetPrefix(): string {
  try {
    const url = new URL(Linking.createURL("widget"));
    if (url.host === "widget") return `${url.protocol}//widget`;
  } catch {
    // The development scheme can be unset. The store build opens openbot://.
  }
  return "openbot://widget";
}

/** The snapshot after sign-out, an expired session, or a start with no session. */
export function clearedStatusWidget(): StatusWidgetProps {
  return emptyStatusWidget(statusWidgetText(), statusWidgetPrefix());
}
