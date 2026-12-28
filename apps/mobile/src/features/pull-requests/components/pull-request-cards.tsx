import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { memo } from "react";
import { Pressable, View } from "react-native";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { usePullRequest, useWatchedPullRequests } from "../model/pull-request-stores";
import type { PullRequestChat } from "../model/use-ask-in-chat";
import { PullRequestFace } from "./pull-request-face";
import { PullRequestStatusLine, statusLine } from "./pull-request-status";

/** A live card under a message for each pull request that the message links and the host knows. */
export const PullRequestCards = memo(function PullRequestCards({
  store,
  keys,
  chat,
  agent,
}: {
  store: PullRequestStore;
  keys: readonly string[];
  chat: PullRequestChat;
  agent: MobileAgent | undefined;
}) {
  useWatchedPullRequests(store, keys, { card: true });
  return keys.map((key) => <PullRequestCard key={key} store={store} id={key} chat={chat} agent={agent} />);
});

function PullRequestCard({
  store,
  id,
  chat,
  agent,
}: {
  store: PullRequestStore;
  id: string;
  chat: PullRequestChat;
  agent: MobileAgent | undefined;
}) {
  const { t } = useText();
  const pull = usePullRequest(store, id);
  if (!pull) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${pull.title}, ${pull.number}, ${statusLine(pull, t)}`}
      className="mt-1 max-w-[92%] flex-row items-center gap-3 self-start rounded-[20px] bg-control/60 py-2.5 pr-4 pl-3 active:bg-control-active"
      onPress={() => {
        void haptics.impact("soft");
        router.push({ pathname: "/pull-request", params: { ...chat, pull: id } });
      }}
    >
      <PullRequestFace pull={pull} agent={agent} size={40} />
      <View className="min-w-0 shrink gap-0.5">
        <Typography.Paragraph className="font-medium" numberOfLines={2} style={typeScale.body}>
          {pull.title}
        </Typography.Paragraph>
        <PullRequestStatusLine pull={pull} />
      </View>
    </Pressable>
  );
}
