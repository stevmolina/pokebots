import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import { checkParts, pullRequestVerdict } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import GitMerge from "lucide-react-native/icons/git-merge";
import GitPullRequest from "lucide-react-native/icons/git-pull-request";
import { View } from "react-native";
import { type MobileText, useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

/** Every state that is present, with its count. A skipped check stays visible. */
export function checksLine(pull: PullRequest, t: MobileText["t"]): string {
  const parts = checkParts(pull);
  if (!parts.length) return t(pullLabels.passed);
  return parts.map((part) => `${t(pullLabels[part.state])} · ${part.count}`).join("  /  ");
}

/** The one phrase about a pull request. */
export function statusLine(pull: PullRequest, t: MobileText["t"]): string {
  const { title } = pullRequestVerdict(pull);
  if (title === "merged" || title === "conflicts") return t(pullLabels[title], { base: pull.base });
  if (title === "running" || title === "failed") return checksLine(pull, t);
  return t(pullLabels[title]);
}

/** The grey mark and number say what it is, the words say how it is. Only trouble has a colour. */
export function PullRequestStatusLine({ pull, plain = false }: { pull: PullRequest; plain?: boolean }) {
  const { t } = useText();
  const muted = String(useThemeColor("muted"));
  const Mark = pull.state === "merged" ? GitMerge : GitPullRequest;
  const trouble = pullRequestVerdict(pull).tone === "trouble";
  if (plain)
    return (
      <Typography.Paragraph
        className={trouble ? "shrink text-danger-text" : "shrink text-muted"}
        numberOfLines={1}
        style={typeScale.preview}
      >
        {statusLine(pull, t)}
      </Typography.Paragraph>
    );
  return (
    <View className="min-w-0 flex-row items-center gap-2">
      <View className="shrink-0 flex-row items-center gap-1">
        <Mark size={14} color={muted} strokeWidth={2} />
        <Typography.Paragraph className="text-muted tabular-nums" style={typeScale.preview}>
          {pull.number}
        </Typography.Paragraph>
      </View>
      <Typography.Paragraph
        className={trouble ? "min-w-0 shrink text-danger-text" : "min-w-0 shrink text-muted"}
        numberOfLines={1}
        style={typeScale.preview}
      >
        {statusLine(pull, t)}
      </Typography.Paragraph>
    </View>
  );
}

/** Lines added and removed. The signs carry the meaning, so a file list can leave out the colour. */
export function LineCount({
  additions,
  deletions,
  quiet = false,
}: {
  additions: number;
  deletions: number;
  quiet?: boolean;
}) {
  const { format } = useText();
  return (
    <View className="shrink-0 flex-row gap-1.5">
      {additions > 0 ? (
        <Typography.Paragraph
          className={quiet ? "text-text-dim tabular-nums" : "text-success-text tabular-nums"}
          style={typeScale.caption}
        >
          +{format.number(additions)}
        </Typography.Paragraph>
      ) : null}
      {deletions > 0 ? (
        <Typography.Paragraph
          className={quiet ? "text-text-dim tabular-nums" : "text-danger-text tabular-nums"}
          style={typeScale.caption}
        >
          −{format.number(deletions)}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}
