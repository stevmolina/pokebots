import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import type { PullRequestStatus } from "@pokebots/team-client/pull-request-types";
import { Typography } from "heroui-native";
import { Pressable } from "react-native";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

/** Why the host has no answer, or no new one. Only a lost connection is worth another try at once. */
export function HostStatus({
  status,
  onRetry,
}: {
  status: Exclude<PullRequestStatus, null> | "unsupported";
  onRetry: () => void;
}) {
  const { t } = useText();
  return (
    <Pressable
      accessibilityRole={status === "offline" ? "button" : "text"}
      accessibilityLiveRegion="polite"
      disabled={status !== "offline"}
      className="min-h-11 items-center justify-center px-5"
      onPress={onRetry}
    >
      <Typography.Paragraph className="text-center text-muted" style={typeScale.preview}>
        {t(pullLabels[status])}
        {status === "offline" ? (
          <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
            {`  ${t("common.retry")}`}
          </Typography.Paragraph>
        ) : null}
      </Typography.Paragraph>
    </Pressable>
  );
}
