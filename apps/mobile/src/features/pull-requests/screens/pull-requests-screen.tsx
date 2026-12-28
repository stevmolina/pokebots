import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import { pullRequestGroups, pullRequestKey } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import { LargeTitleScrollView } from "@/shared/components/large-title";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { HostStatus } from "../components/host-status";
import { PullRequestStatusLine, statusLine } from "../components/pull-request-status";
import { usePullRequestState, usePullRequestStore, useWatchedPullRequests } from "../model/pull-request-stores";

const LIST = [""];

/** The pull requests of the chats, by who must act. The host sends at most 20, so the page is not virtualized. */
export function PullRequestsScreen() {
  const { t } = useText();
  const chat = useLocalSearchParams<{ serverId: string; agentId: string; taskId?: string }>();
  const store = usePullRequestStore(chat.serverId);
  useWatchedPullRequests(store, LIST);
  const items = usePullRequestState(store, (state) => state.items);
  const status = usePullRequestState(store, (state) => state.status);
  const groups = useMemo(() => pullRequestGroups([...items.values()]), [items]);
  const open = (pull: PullRequest) => {
    void haptics.impact("soft");
    router.push({ pathname: "/pull-request", params: { ...chat, pull: pullRequestKey(pull) } });
  };
  return (
    <LargeTitleScrollView title={t("pulls.name")} contentContainerClassName="gap-6 pt-2">
      {status && (status !== "loading" || items.size === 0) ? (
        <HostStatus status={status} onRetry={() => void store?.refresh("")} />
      ) : null}
      {groups.length === 0 && !status ? (
        <Typography.Paragraph className="px-5 py-2 text-muted" style={typeScale.preview}>
          {t(store ? "pulls.empty" : "pulls.unsupported")}
        </Typography.Paragraph>
      ) : null}
      {groups.map((group) => (
        <View key={group.id}>
          <Typography.Paragraph accessibilityRole="header" className="px-5 pb-1 text-muted" style={typeScale.caption}>
            {t(pullLabels[group.id])}
          </Typography.Paragraph>
          {group.items.map((pull) => {
            const when = group.id === "done" ? formatUpdatedAt(pull.mergedAt ?? pull.updatedAt) : null;
            return (
              <Pressable
                key={pullRequestKey(pull)}
                accessibilityRole="button"
                accessibilityLabel={`${pull.title}, ${pull.number}, ${statusLine(pull, t)}`}
                className="min-h-14 justify-center gap-0.5 px-5 py-2.5 active:bg-control"
                onPress={() => open(pull)}
              >
                {when === null ? (
                  <>
                    <Typography.Paragraph className="font-medium" numberOfLines={2} style={typeScale.body}>
                      {pull.title}
                    </Typography.Paragraph>
                    <PullRequestStatusLine pull={pull} />
                  </>
                ) : (
                  <View className="flex-row items-center gap-3">
                    <Typography.Paragraph
                      className="min-w-0 flex-1 text-muted"
                      numberOfLines={1}
                      style={typeScale.body}
                    >
                      {pull.title}
                    </Typography.Paragraph>
                    <Typography.Paragraph className="text-text-dim tabular-nums" style={typeScale.caption}>
                      {when}
                    </Typography.Paragraph>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </LargeTitleScrollView>
  );
}
