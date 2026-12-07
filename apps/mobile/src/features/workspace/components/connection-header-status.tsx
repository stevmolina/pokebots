import { Typography } from "heroui-native";
import { View } from "react-native";

import { ConnectionStatusReveal } from "@/features/workspace/components/connection-status-reveal";
import { serverStatusLabel, showsHeaderConnectionStatus } from "@/features/workspace/model/server-status";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { ErrorReference } from "@/shared/components/error-reference";
import { useText } from "@/shared/lib/text";

function StatusText({ server }: { server: MobileServer }) {
  const { t, sourceText } = useText();
  // The header never shows the attempt count or the countdown: a reconnect in progress stays quiet
  // here, and the chat line carries it after a real drop. Only a truly unreachable server shows.
  const title = serverStatusLabel(server, t);
  const detail = server.connectionMessage && sourceText(server.connectionMessage);
  const reference = server.connectionFailure?.reference ?? null;

  return (
    <View
      accessible
      accessibilityLabel={[title, detail, reference ? t("error.reference.label", { code: reference }) : null]
        .filter(Boolean)
        .join(". ")}
    >
      <Typography.Paragraph weight="semibold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {title}
      </Typography.Paragraph>
      <View className="flex-row items-center">
        {reference ? (
          // The slot has room for one short line, and the message is cut there. The code is short.
          <ErrorReference reference={reference} numberOfLines={1} />
        ) : detail ? (
          <Typography.Paragraph
            type="body-xs"
            className="shrink text-text-secondary"
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {detail}
          </Typography.Paragraph>
        ) : null}
      </View>
    </View>
  );
}

export function ConnectionHeaderStatus({
  server,
  fill = false,
}: {
  server: MobileServer | undefined;
  /** Takes the room that its row leaves, as in the narrow bar of the chat list pane, in place of a fixed slot. */
  fill?: boolean;
}) {
  return (
    // Keep this native toolbar slot mounted: removing it would cut off the exit animation.
    <View className="justify-center" style={fill ? { flex: 1, minWidth: 0, height: 44 } : { width: 164, height: 44 }}>
      <ConnectionStatusReveal value={showsHeaderConnectionStatus(server) ? server : null}>
        {(displayed) => <StatusText server={displayed} />}
      </ConnectionStatusReveal>
    </View>
  );
}
