import { router, useNavigation, useRoute } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useCallback } from "react";
import { KeyboardController } from "react-native-keyboard-controller";

import { chatExitAction } from "@/features/chat/model/chat-exit";

/** A chat opened from a notification or a link can be first in its stack: a parent stack or home is under it. */
function leaveFirstChat() {
  if (router.canGoBack()) router.back();
  else router.replace("/connected");
}

/**
 * Leaves the chat, a channel or a thread. Back closes this route, any route above it (such as a
 * sheet still closing), and any other conversation routes stacked directly underneath it so Back
 * returns to the bots home view instead of another chat. Pass `skipStackedChats: false` for a
 * sub-chat such as a side question that should return to the chat underneath it.
 */
export function useLeaveChat(options?: { readonly skipStackedChats?: boolean }): () => void {
  const skipStackedChats = options?.skipStackedChats ?? true;
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  return useCallback(() => {
    void KeyboardController.dismiss();
    const stack = navigation.getState();
    if (!stack) return;
    const action = chatExitAction(stack.routes, stack.index, routeKey, { skipStackedChats });
    if (action.kind === "noop") return;
    if (action.kind === "first") {
      leaveFirstChat();
      return;
    }
    // With the stack as `target`, the pop starts at `source` and removes `count` routes.
    // When `source` is already gone, the pop is a no-op in this stack and does not go to a parent.
    navigation.dispatch({ ...StackActions.pop(action.count), source: action.sourceKey, target: stack.key });
  }, [navigation, routeKey, skipStackedChats]);
}
