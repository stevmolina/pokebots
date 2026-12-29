import { nativeApplication } from "@/shared/lib/native-application";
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

/** Match the installed app even when more than one app accepts the legacy scheme. */
export function statusWidgetPrefix(): string {
  return nativeApplication?.applicationId === "xyz.pokebots.mobile" ? "pokebots://widget" : "openbot://widget";
}

/** The snapshot after sign-out, an expired session, or a start with no session. */
export function clearedStatusWidget(): StatusWidgetProps {
  return emptyStatusWidget(statusWidgetText(), statusWidgetPrefix());
}
