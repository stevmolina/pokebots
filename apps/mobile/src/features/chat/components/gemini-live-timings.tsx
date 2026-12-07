import type { MobileTextKey } from "@pokebots/i18n/mobile";
import {
  estimatedUsd,
  GEMINI_LIVE_HOP_KEYS,
  GEMINI_LIVE_PRICE,
  type GeminiLiveHops,
  type GeminiLiveMetrics,
} from "@pokebots/team-client/gemini-live-metrics";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { View } from "react-native";
import { useText } from "@/shared/lib/text";

const LABELS = {
  turnDetect: "mobile.chat.liveVoice.timings.turnDetect",
  firstAudio: "mobile.chat.liveVoice.timings.firstAudio",
  toolFired: "mobile.chat.liveVoice.timings.toolFired",
  agentFirstToken: "mobile.chat.liveVoice.timings.agentFirstToken",
  agentDone: "mobile.chat.liveVoice.timings.agentDone",
  finalAudio: "mobile.chat.liveVoice.timings.finalAudio",
  bargeInStop: "mobile.chat.liveVoice.timings.bargeInStop",
} as const satisfies Record<keyof GeminiLiveHops, MobileTextKey>;

/**
 * Above the message box during a Gemini 4 Live call, when the user turned on Show call timings: the time of each
 * step of the latest turn after the caller stopped speaking, and the list price of the call so far. The same
 * steps as the panel under the voice pill on desktop and the web.
 */
export function GeminiLiveTimings({ metrics }: { metrics: GeminiLiveMetrics }) {
  const { t, format } = useText();
  const [surface, border] = useThemeColor(["surface-secondary", "border"]);
  const rows: { key: string; label: string; value: string }[] = GEMINI_LIVE_HOP_KEYS.map((key) => {
    const ms = metrics.hops[key];
    return {
      key,
      label: t(LABELS[key]),
      value:
        ms === null
          ? t("mobile.chat.liveVoice.timings.none")
          : t("mobile.chat.liveVoice.timings.ms", { ms: format.number(ms) }),
    };
  });
  rows.push({
    key: "cost",
    label: t("mobile.chat.liveVoice.timings.cost"),
    value: t("mobile.chat.liveVoice.timings.costValue", {
      estimated: format.currencyUsd(estimatedUsd(metrics.usage), { maximumFractionDigits: 4 }),
    }),
  });
  if (metrics.language)
    rows.push({ key: "language", label: t("mobile.chat.liveVoice.timings.language"), value: metrics.language });
  return (
    <View
      accessibilityLabel={t("mobile.chat.liveVoice.timings.title")}
      accessibilityHint={GEMINI_LIVE_PRICE.source}
      style={{
        marginHorizontal: 16,
        marginBottom: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 14,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: String(border),
        backgroundColor: String(surface),
        gap: 2,
      }}
    >
      {rows.map((row) => (
        <View key={row.key} style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <Typography.Paragraph type="body-xs" color="muted" numberOfLines={1}>
            {row.label}
          </Typography.Paragraph>
          <Typography.Paragraph type="body-xs" numberOfLines={1} style={{ fontVariant: ["tabular-nums"] }}>
            {row.value}
          </Typography.Paragraph>
        </View>
      ))}
    </View>
  );
}
