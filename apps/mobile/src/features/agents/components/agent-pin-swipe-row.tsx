import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import type { LucideIcon } from "lucide-react-native";
import Pin from "lucide-react-native/icons/pin";
import PinOff from "lucide-react-native/icons/pin-off";
import type { PropsWithChildren } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { ChatDragArea, type useChatDrag } from "@/features/agents/components/chat-drag";
import { useAppDrawer } from "@/features/servers/components/app-drawer-context";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { END_X } from "@/shared/lib/text-direction";

import { PIN_COMMIT_DISTANCE, PIN_REVEAL_DISTANCE, useAgentPinSwipe } from "./use-agent-pin-swipe";

/** What the swipe of a row does: its icon, its short text, and its name for a screen reader. */
interface SwipeAction {
  icon: LucideIcon;
  /** The icon is a solid shape. */
  filled?: boolean;
  text: string;
  label: string;
  /** The action is not possible now, and why. The row shows it in the danger color. */
  blocked?: string | undefined;
}

function SwipeActionButton({
  action,
  revealed,
  translation,
  onPress,
}: {
  action: SwipeAction;
  revealed: boolean;
  translation: SharedValue<number>;
  onPress: () => void;
}) {
  const [accent, accentForeground, danger, dangerForeground] = useThemeColor([
    "accent",
    "accent-foreground",
    "danger",
    "danger-foreground",
  ]);
  const blocked = action.blocked !== undefined;
  const Icon = action.icon;
  const foreground = blocked ? dangerForeground : accentForeground;
  const reducedMotion = useReducedMotion();
  const circleStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: reducedMotion
          ? 1
          : 0.65 + Math.min(1, Math.max(0, (-translation.get() * END_X) / PIN_COMMIT_DISTANCE)) * 0.55,
      },
    ],
  }));

  const actionStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: END_X * Math.min(0, (translation.get() * END_X + PIN_REVEAL_DISTANCE) / 2) }],
  }));

  return (
    <Animated.View
      className="w-[88px] items-center justify-center"
      style={actionStyle}
      accessibilityElementsHidden={!revealed}
      importantForAccessibility={revealed ? "auto" : "no-hide-descendants"}
    >
      <Pressable
        accessibilityLabel={action.label}
        accessibilityRole="button"
        accessibilityHint={action.blocked}
        className="size-16 items-center justify-center"
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.72 : 1 })}
      >
        <Animated.View
          pointerEvents="none"
          className="absolute size-16 rounded-full"
          style={[{ backgroundColor: blocked ? danger : accent }, circleStyle]}
        />
        <Icon
          color={String(foreground)}
          fill={action.filled ? String(foreground) : "none"}
          size={22}
          strokeWidth={action.filled ? 1.8 : 2}
        />
        <Typography.Paragraph type="body-xs" weight="semibold" style={{ color: foreground }}>
          {action.text}
        </Typography.Paragraph>
      </Pressable>
    </Animated.View>
  );
}

/** The swipe that pins an agent or takes its pin away. */
export function AgentPinSwipeRow({
  agentName,
  pinned = false,
  pinBlocked,
  onPin,
  drag,
  children,
}: PropsWithChildren<{
  agentName: string;
  pinned?: boolean;
  pinBlocked: boolean;
  onPin: (withHaptic: boolean) => void;
  /** The hold-and-move drag of the row (`useChatDrag`). */
  drag?: ReturnType<typeof useChatDrag>;
}>) {
  const { t } = useText();
  return (
    <SwipeActionRow
      name={agentName}
      action={{
        icon: pinned ? PinOff : Pin,
        filled: !pinned,
        text: t(pinned ? "mobile.agent.pin.unpin" : "mobile.agent.pin.pin"),
        label: t(pinned ? "mobile.agent.pin.unpinNamed" : "mobile.agent.pin.pinNamed", { name: agentName }),
        blocked: pinBlocked ? t("mobile.agent.pin.limitReached") : undefined,
      }}
      onAction={onPin}
      drag={drag}
    >
      {children}
    </SwipeActionRow>
  );
}

/** A row with one action that a swipe toward its start reveals; a long swipe runs it at once. */
export function SwipeActionRow({
  name,
  action,
  onAction,
  drag,
  children,
}: PropsWithChildren<{
  /** The name of the chat, for the button that closes the swipe. */
  name: string;
  action: SwipeAction;
  onAction: (withHaptic: boolean) => void;
  drag?: ReturnType<typeof useChatDrag> | undefined;
}>) {
  const [background] = useThemeColor(["background"]);
  const { openingGesture } = useAppDrawer();
  const swipe = useAgentPinSwipe(openingGesture, onAction, action.blocked !== undefined, drag?.gesture);
  const { t } = useText();
  const renderAction = (_progress: SharedValue<number>, translation: SharedValue<number>) => (
    <SwipeActionButton
      action={action}
      revealed={swipe.revealed}
      translation={translation}
      onPress={() => swipe.pin()}
    />
  );

  return (
    <GestureDetector gesture={swipe.detectorGesture}>
      <ReanimatedSwipeable
        ref={swipe.swipeable}
        enabled={!swipe.pinPending}
        containerStyle={{ backgroundColor: background, overflow: "hidden" }}
        childrenContainerStyle={{ backgroundColor: background }}
        friction={1}
        // The action is at the end of the row. Swipeable places its actions on the screen's sides.
        overshootRight={END_X === 1}
        overshootLeft={END_X === -1}
        overshootFriction={1}
        rightThreshold={PIN_REVEAL_DISTANCE / 2}
        leftThreshold={PIN_REVEAL_DISTANCE / 2}
        enableTrackpadTwoFingerGesture
        simultaneousWith={swipe.gesture}
        requireToFail={swipe.swipeRequires}
        onSwipeableWillOpen={swipe.onWillOpen}
        onSwipeableWillClose={swipe.onWillClose}
        onSwipeableClose={swipe.onClose}
        renderRightActions={END_X === 1 ? renderAction : undefined}
        renderLeftActions={END_X === -1 ? renderAction : undefined}
      >
        <View
          pointerEvents={swipe.revealed ? "none" : "auto"}
          accessibilityElementsHidden={swipe.revealed}
          importantForAccessibility={swipe.revealed ? "no-hide-descendants" : "auto"}
        >
          {drag ? <ChatDragArea drag={drag}>{children}</ChatDragArea> : children}
        </View>
        {swipe.revealed ? (
          <Pressable
            className="absolute inset-0"
            accessibilityRole="button"
            accessibilityLabel={t("mobile.agent.pin.closeAction", { name })}
            onPress={swipe.close}
          />
        ) : null}
      </ReanimatedSwipeable>
    </GestureDetector>
  );
}
