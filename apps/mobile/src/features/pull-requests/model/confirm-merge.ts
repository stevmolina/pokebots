import type { PullRequestMergeMethod } from "@pokebots/team-client/pull-request-types";
import { Alert } from "react-native";
import type { useText } from "@/shared/lib/text";

export const MERGE_LABELS = {
  squash: "pulls.squash",
  merge: "pulls.mergeAll",
  rebase: "pulls.rebase",
} as const satisfies Record<PullRequestMergeMethod, string>;

/** A merge cannot be taken back and a phone is easy to touch by accident, so each way to merge asks once. */
export function confirmMerge(
  t: ReturnType<typeof useText>["t"],
  title: string,
  method: PullRequestMergeMethod,
  onMerge: () => void,
) {
  Alert.alert(t("pulls.merge"), title, [
    { text: t("common.cancel"), style: "cancel" },
    { text: t(MERGE_LABELS[method]), onPress: onMerge },
  ]);
}
