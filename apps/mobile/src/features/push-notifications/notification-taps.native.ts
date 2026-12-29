import { isString } from "@pokebots/contracts/runtime-values";
import * as Notifications from "expo-notifications";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { type NotificationTarget, SOUND_PREVIEW_KEY } from "./push-notifications-native.types";

/**
 * expo-notifications 58 shows a notification that arrives in the foreground when no handler is set.
 * `null` keeps the earlier behavior until `useNotificationTaps` sets its handler: at launch and on the
 * sign-in screens, the app does not show it.
 */
export function installNotificationHandler(): void {
  Notifications.setNotificationHandler(null);
}

/** Remove the old account's delivered notifications and any pending tap. */
export function resetAccountNotifications(): void {
  try {
    Notifications.clearLastNotificationResponse();
    void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
  } catch {
    // An older native runtime may not expose notification cleanup.
  }
}

/** The response that opened a chat last. A remount must not open it again. */
let handled: string | null = null;

/**
 * Opens the conversation of a notification that the user taps, also when the tap starts the app. The
 * Notification Service Extension on iOS, and `OpenBotMessagingService.kt` on Android, put the agent
 * and the thread into the notification data when they open the seal.
 * While the app is on screen, a notification of the conversation that shows is not shown again:
 * `onScreen` says whether the screen shows the chat or the thread of a target.
 */
export function useNotificationTaps(
  open: (target: NotificationTarget) => void,
  onScreen: (target: NotificationTarget) => boolean,
  /** A key of the chat or the thread on the screen, or null. A change closes its delivered notifications. */
  shownKey: string | null = null,
): void {
  const response = Notifications.useLastNotificationResponse();
  const openRef = useRef(open);
  openRef.current = open;
  const onScreenRef = useRef(onScreen);
  onScreenRef.current = onScreen;

  useEffect(() => {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        // A sound preview from Settings only plays its sound.
        if (notification.request.content.data?.[SOUND_PREVIEW_KEY] === true) {
          return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: true, shouldSetBadge: false };
        }
        const target = notificationTarget(notification);
        const shown = target !== null && onScreenRef.current(target);
        return { shouldShowBanner: !shown, shouldShowList: !shown, shouldPlaySound: !shown, shouldSetBadge: false };
      },
    });
    return () => Notifications.setNotificationHandler(null);
  }, []);

  // As on desktop, a chat that the person reads closes its notifications in Notification Center. The
  // chat on the screen is read, also when the app comes back to the front on it.
  useEffect(() => {
    if (!shownKey) return;
    const close = () => void closeShownNotifications((target) => onScreenRef.current(target));
    close();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") close();
    });
    return () => subscription.remove();
  }, [shownKey]);

  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const identifier = response.notification.request.identifier;
    if (handled === identifier) return;
    handled = identifier;
    const target = notificationTarget(response.notification);
    if (target) openRef.current(target);
  }, [response]);
}

/** Closes the delivered notifications of the chat or the thread on the screen. A failure keeps them. */
async function closeShownNotifications(onScreen: (target: NotificationTarget) => boolean): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented.flatMap((notification) => {
        const target = notificationTarget(notification);
        return target && onScreen(target)
          ? [Notifications.dismissNotificationAsync(notification.request.identifier)]
          : [];
      }),
    );
  } catch {
    // The list stays as iOS or Android keeps it.
  }
}

function notificationTarget(notification: Notifications.Notification): NotificationTarget | null {
  // A notification that the extension could not open has no data.
  const data = notification.request.content.data;
  const agentId = data?.agentId;
  if (!isString(agentId) || !agentId) return null;
  const serverId = data?.serverId;
  const threadId = data?.threadId;
  const channelId = data?.channelId;
  return {
    agentId,
    serverId: isString(serverId) && serverId ? serverId : null,
    ...(isString(channelId) && channelId ? { channelId } : {}),
    threadId: isString(threadId) && threadId ? threadId : null,
  };
}
