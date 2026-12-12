import { REMOTE_RETRY_LIMIT } from "@pokebots/team-client";
import { Typography } from "heroui-native";
import { View } from "react-native";

import { ConnectionCountdown } from "@/features/workspace/components/connection-countdown";
import { AnimatedCounter } from "@/features/workspace/components/connection-counter";
import { ConnectionStatusReveal } from "@/features/workspace/components/connection-status-reveal";
import { useLiveServerRecovery } from "@/features/workspace/context/server-recovery-countdown";
import {
  recoveryAttempt,
  recoveryCountdown,
  serverStatusLabel,
  showsConnectionStatus,
  showsPlannedRestart,
} from "@/features/workspace/model/server-status";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

function ConnectionStatusText({ server: shown, note }: { server: MobileServer; note: string | null }) {
  const { t, sourceText } = useText();
  const server = useLiveServerRecovery(shown);
  const recovery = server.recoveryStatus;
  // A host that Signal says is not connected shows as offline, not as an attempt count.
  const updating = showsPlannedRestart(server);
  const reconnecting =
    !updating && recovery && recovery.phase !== "online" && recovery.phase !== "suspended" && !server.hostOffline;
  const title = updating
    ? t("mobile.server.update.status.installing", { name: server.name })
    : reconnecting
      ? t("mobile.workspace.status.reconnecting")
      : serverStatusLabel(server, t);
  const detail = reconnecting
    ? t("mobile.workspace.status.attempt", { attempt: recoveryAttempt(recovery), limit: REMOTE_RETRY_LIMIT })
    : !updating && server.connectionMessage && sourceText(server.connectionMessage);
  const remainingSeconds = reconnecting ? recoveryCountdown(recovery) : null;
  // The chat keeps to the attempt and the countdown. The failure that caused a retry is in the support log.

  return (
    <View
      accessible
      accessibilityLabel={[
        title,
        detail,
        remainingSeconds !== null && remainingSeconds > 0
          ? t("mobile.workspace.status.retryIn", { seconds: remainingSeconds })
          : null,
        note,
      ]
        .filter(Boolean)
        .join(". ")}
      className="items-center px-5 pb-1 pt-1"
    >
      <View className="flex-row items-center justify-center">
        <Typography.Paragraph
          type="body-xs"
          className="shrink text-text-secondary"
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {reconnecting ? `${title} · ` : detail ? `${title} · ${detail}` : title}
        </Typography.Paragraph>
        {reconnecting ? (
          <>
            <AnimatedCounter value={String(recoveryAttempt(recovery))} />
            <Typography.Paragraph type="body-xs" className="text-text-secondary" maxFontSizeMultiplier={1.2}>
              /{REMOTE_RETRY_LIMIT}
            </Typography.Paragraph>
          </>
        ) : null}
        <ConnectionCountdown seconds={remainingSeconds} />
      </View>
      {note ? (
        <Typography.Paragraph
          type="body-xs"
          align="center"
          className="text-muted"
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {note}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

/** Under the reconnect status: what the chat waits for, such as its history. */
export function ConnectionStatus({
  server,
  note = null,
  usable = false,
}: {
  server: MobileServer | undefined;
  note?: string | null;
  usable?: boolean;
}) {
  const { t } = useText();
  const shown = showsConnectionStatus(server);
  return (
    <ConnectionStatusReveal value={shown ? server : null} collapseOnHide>
      {(displayed) =>
        usable && !showsPlannedRestart(displayed) && displayed.recoveryStatus?.phase !== "suspended" ? (
          <Typography.Paragraph type="body-xs" align="center" className="px-5 py-1 text-text-secondary">
            {t("mobile.workspace.status.reconnecting")}
          </Typography.Paragraph>
        ) : (
          <ConnectionStatusText server={displayed} note={note} />
        )
      }
    </ConnectionStatusReveal>
  );
}
