import { router, useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useEffect, useRef } from "react";
import { requestComposerFocus, requestComposerText } from "@/features/chat/model/composer-requests";
import { haptics } from "@/shared/lib/haptics";

export interface PullRequestChat {
  serverId: string;
  agentId: string;
  /** Set when the pull request was opened from a side thread. */
  taskId?: string | undefined;
}

/**
 * Puts a request in the message field of the chat that the pull request came from, and goes back to that
 * chat. The person reads it and sends it: nothing is sent from here.
 */
export function useAskInChat({ serverId, agentId, taskId }: PullRequestChat): (text: string) => void {
  const navigation = useNavigation();
  const asked = useRef(false);
  // The chat can keep the keyboard only after this page has gone.
  useEffect(
    () => () => {
      if (asked.current) requestComposerFocus({ serverId, agentId, taskId });
    },
    [serverId, agentId, taskId],
  );
  return (text) => {
    void haptics.impact("light");
    requestComposerText({ serverId, agentId, taskId, text });
    asked.current = true;
    const state = navigation.getState();
    const routes = state?.routes.slice(0, (state.index ?? 0) + 1) ?? [];
    const chat = routes.findLastIndex((route) => !route.name.startsWith("pull-request"));
    if (chat >= 0) navigation.dispatch(StackActions.pop(routes.length - 1 - chat));
    else if (taskId) router.replace({ pathname: "/task/[taskId]", params: { serverId, agentId, taskId } });
    else router.replace({ pathname: "/chat/[agentId]", params: { serverId, agentId } });
  };
}
