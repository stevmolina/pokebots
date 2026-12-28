import { isIndefiniteSnooze } from "@pokebots/contracts/ipc";
import { markdownPreviewText } from "@pokebots/contracts/markdown-preview-text";
import MaskedView from "@react-native-masked-view/masked-view";
import { BlurView } from "expo-blur";
import { Link } from "expo-router";
import { Typography } from "heroui-native";
import {
  type ComponentProps,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useAgentChatPreview } from "@/features/agents/components/agent-chat-preview";
import { AgentAndroidMenu, AgentContextMenuLink } from "@/features/agents/components/agent-context-menu";
import { AgentPinAvatar } from "@/features/agents/components/agent-pin-avatar";
import { AgentPinSwipeRow } from "@/features/agents/components/agent-pin-swipe-row";
import { useAgentPinTransition } from "@/features/agents/components/agent-pin-transition";
import { AgentUnreadBadge } from "@/features/agents/components/agent-unread-badge";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { AgentDragPreview, useChatDrag, useHoldMenu } from "@/features/agents/components/chat-drag";
import { ChatLinkPressable } from "@/features/agents/components/chat-link-pressable";
import { useChatRowBackground, useChatRowSelected } from "@/features/agents/components/chat-list-pane-context";
import { useListRowChrome } from "@/features/agents/components/use-list-row-chrome";
import { elapsedText } from "@/features/agents/model/elapsed-text";
import { useWaitingChannel } from "@/features/channels/components/use-waiting-channel";
import { useCalmRows } from "@/features/design-preview/model/calm-look";
import { previewSize, previewType } from "@/features/design-preview/model/preview-tokens";
import {
  agentListWaitReason,
  useAgentListActivity,
  useAgentListUnreadCount,
  useAgentListUnreadThreads,
} from "@/features/workspace/components/use-agent-activity";
import { type MobileAgent, useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood } from "@/features/workspace/model/agent-activity";
import { canToggleChatPin } from "@/features/workspace/model/agent-pins";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { isAndroid, longPressDelay } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { END_X, lineDirectionStyle } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

function AgentRowTextReveal({ active, children }: PropsWithChildren<{ active: boolean }>) {
  const gradientId = `agent-row-reveal-${useId().replaceAll(":", "")}`;
  const width = useSharedValue(0);
  const progress = useSharedValue(active ? 0 : 1);

  useEffect(() => {
    progress.set(
      active ? withDelay(45, withTiming(1, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System })) : 1,
    );
  }, [active, progress]);

  const contentStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.35, 1], [0, 0.78, 1]),
  }));
  const blurStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.35, 0.8, 1], [0.72, 0.58, 0.1, 0]),
  }));
  // The text shows from its start: from the right in a right-to-left layout. The mask counts from the left.
  const maskProps = useAnimatedProps(() => ({
    x: END_X === 1 ? 0 : width.get() * (1 - progress.get()),
    width: width.get() * progress.get(),
  }));

  if (!active) return children;

  return (
    <Animated.View
      className="min-w-0 flex-1"
      onLayout={(event) => width.set(event.nativeEvent.layout.width)}
      style={contentStyle}
    >
      <MaskedView
        style={{ width: "100%" }}
        maskElement={
          <Svg height="100%" width="100%">
            <Defs>
              <LinearGradient id={gradientId} x1={END_X === 1 ? "0" : "1"} x2={END_X === 1 ? "1" : "0"} y1="0" y2="0">
                <Stop offset="0" stopColor="#000" stopOpacity="1" />
                <Stop offset="0.82" stopColor="#000" stopOpacity="1" />
                <Stop offset="1" stopColor="#000" stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <AnimatedRect animatedProps={maskProps} fill={`url(#${gradientId})`} height="100%" y="0" />
          </Svg>
        }
      >
        {children}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, blurStyle]}>
          <BlurView intensity={16} style={StyleSheet.absoluteFill} tint="systemUltraThinMaterial" />
        </Animated.View>
      </MaskedView>
    </Animated.View>
  );
}

interface AgentListRowProps {
  agent: MobileAgent;
  leftInset?: number;
  rightInset?: number;
  /** The list is moving. A row that mounts then waits to add its swipe and its menu. */
  scrolling?: boolean;
  /** The row's place in the list. Rows that mount together add their menus a few at a time. */
  index?: number;
  /** The end of the snooze of a snoozed agent, in ms since epoch. Its row is faint. */
  snoozedUntil?: number | undefined;
  /** The minute clock of the list, for the time that a snooze has left. */
  now?: number | undefined;
}

/**
 * A chat of All machines: the row of the home list with the same long-press menu. A tap makes the
 * agent's server the open one, so the server-scoped screens of the chat read the right server, and
 * then opens the chat. All machines stays on, so back returns to the merged list.
 */
export const AgentMachineRow = memo(function AgentMachineRow({
  onOpen,
  ...props
}: Pick<AgentListRowProps, "agent" | "snoozedUntil" | "now"> & {
  /** Runs before the chat opens. */
  onOpen: (agent: MobileAgent) => void;
}) {
  const { agent } = props;
  const [menuKey, setMenuKey] = useState(0);
  const href = { pathname: "/chat/[agentId]", params: { agentId: agent.id } } as const;
  const preview = useAgentChatPreview(agent);
  const row = (
    <AgentRowBody
      {...props}
      leftInset={20}
      rightInset={20}
      beforeOpen={() => onOpen(agent)}
      onPressIn={preview.onPressIn}
      onLongPress={isAndroid ? () => setMenuKey((key) => key + 1) : undefined}
      measurer={preview.measurer}
    />
  );
  return isAndroid ? (
    <View>
      <Link href={href} asChild>
        <Link.Trigger>{row}</Link.Trigger>
      </Link>
      {menuKey > 0 ? <AgentAndroidMenu key={menuKey} agent={agent} onClose={() => setMenuKey(0)} /> : null}
    </View>
  ) : (
    <AgentContextMenuLink agent={agent} href={href} preview={preview.preview}>
      {row}
    </AgentContextMenuLink>
  );
});

/**
 * A chat of the home list. It renders again only when its agent, its own live state or a pin
 * transition changes, so a long list stays quiet while other agents work.
 *
 * A row that appears while the list is moving draws its picture and its text first. The swipe and
 * the menu mount when the list stops. Building both for every chat a fast scroll passed left the
 * screen empty until that work finished.
 */
export const AgentListRow = memo(function AgentListRow({ scrolling = false, index = 0, ...props }: AgentListRowProps) {
  const chrome = useListRowChrome(true, scrolling, index);
  return chrome ? <InteractiveAgentListRow {...props} /> : <PlainAgentListRow {...props} />;
});

function PlainAgentListRow({ agent, leftInset = 20, rightInset = 20, ...snooze }: AgentListRowProps) {
  return (
    <Link href={{ pathname: "/chat/[agentId]", params: { agentId: agent.id } }} asChild>
      <Link.Trigger>
        <AgentRowBody agent={agent} leftInset={leftInset} rightInset={rightInset} {...snooze} />
      </Link.Trigger>
    </Link>
  );
}

function InteractiveAgentListRow({ agent, leftInset = 20, rightInset = 20, ...snooze }: AgentListRowProps) {
  const pinBlocked = useMobileWorkspaceSelector(
    ({ pinnedAgentIds, pinnedChannelIds }) => !canToggleChatPin(pinnedAgentIds, pinnedChannelIds, agent.id),
  );
  const { toggleAgentPinAnimated } = useAgentPinTransition();
  // Each long press mounts the Android menu again, so it opens even if an earlier one did not close.
  const [menuKey, setMenuKey] = useState(0);
  const drag = useChatDrag("row", () => ({
    chat: { kind: "agent", id: agent.id },
    pinned: false,
    name: agent.name,
    preview: <AgentDragPreview agent={agent} />,
  }));
  const holdMenu = useHoldMenu(drag, () => setMenuKey((key) => key + 1));
  const href = { pathname: "/chat/[agentId]", params: { agentId: agent.id } } as const;
  const agentChatPreview = useAgentChatPreview(agent);
  const row = (
    <AgentRowBody
      agent={agent}
      leftInset={leftInset}
      rightInset={rightInset}
      {...snooze}
      onPressIn={agentChatPreview.onPressIn}
      onLongPress={holdMenu.onLongPress}
      onPressOut={holdMenu.onPressOut}
      measurer={agentChatPreview.measurer}
    />
  );
  const linked = isAndroid ? (
    <View>
      <Link href={href} asChild>
        <Link.Trigger>{row}</Link.Trigger>
      </Link>
      {menuKey > 0 ? <AgentAndroidMenu key={menuKey} agent={agent} onClose={() => setMenuKey(0)} /> : null}
    </View>
  ) : (
    <AgentContextMenuLink agent={agent} href={href} preview={agentChatPreview.preview}>
      {row}
    </AgentContextMenuLink>
  );
  return (
    <AgentPinSwipeRow
      agentName={agent.name}
      pinBlocked={pinBlocked}
      onPin={(withHaptic) => toggleAgentPinAnimated(agent.id, { haptic: withHaptic })}
      drag={drag}
    >
      {linked}
    </AgentPinSwipeRow>
  );
}

function AgentRowBody({
  agent,
  leftInset,
  rightInset,
  onPress,
  onPressIn,
  onLongPress,
  onPressOut,
  measurer,
  beforeOpen,
  snoozedUntil,
  now,
}: AgentListRowProps & {
  onPress?: ComponentProps<typeof ChatLinkPressable>["onPress"];
  onPressIn?: () => void;
  onLongPress?: () => void;
  onPressOut?: () => void;
  measurer?: ReactNode;
  beforeOpen?: () => void;
}) {
  const { t, format } = useText();
  const background = useChatRowBackground(agent.id);
  const selected = useChatRowSelected(agent.id);
  const { toggleAgentPinAnimated, transition } = useAgentPinTransition();
  // The face shows the mood of the activity. The work and the waits are rows of the Working section.
  const activity = useAgentListActivity(agent.id, agent.serverId);
  // An agent that waits in a channel says so, as its last message in its own chat is not the wait.
  const waitingChannel = useWaitingChannel(activity, agent.serverId);
  const lastMessage = useMemo(() => markdownPreviewText(agent.preview), [agent.preview]);
  const previewLine = waitingChannel
    ? t("mobile.chat.channelWork.waiting", { channel: waitingChannel.name })
    : lastMessage;
  const unreadCount = useAgentListUnreadCount(agent.id, agent.serverId);
  const unreadThreads = useAgentListUnreadThreads(agent.id, agent.serverId);
  const waitReason = agentListWaitReason(activity);
  const isUnpinTarget = transition?.chatId === agent.id && transition.target === "row";
  // The calm look of Settings > Appearance > New design: the row of the design preview.
  const calm = useCalmRows();
  const calmColors = useCalmColors();
  const avatarSize = calm ? previewSize.rowAvatar : 54;
  const bloub = (
    <BloubAvatar
      agentId={agent.id}
      serverId={agent.serverId}
      hue={agent.avatarHue}
      color={agent.avatarColor}
      seed={agent.avatarSeed}
      avatarUrl={agent.avatarUrl}
      size={avatarSize}
      animateIdle={false}
      rings
      activityMood={agentActivityMood(activity)}
    />
  );
  // An unread agent shows its name in semibold. The other look also has a count on the avatar.
  const unread = unreadCount > 0 || unreadThreads;
  const unreadBadge =
    !calm && unread ? <AgentUnreadBadge count={unreadCount} avatarSize={54} ringColor={background} /> : null;
  const avatar = (
    <AgentPinAvatar agentId={agent.id} location="row" size={avatarSize}>
      {bloub}
      {unreadBadge}
    </AgentPinAvatar>
  );
  // A snooze counts up to the next minute, so it never shows "now" while it lasts. Indefinite snoozes show ∞.
  const snoozeIndefinite = snoozedUntil !== undefined && isIndefiniteSnooze(snoozedUntil);
  const snoozeLeft = snoozedUntil
    ? snoozeIndefinite
      ? "∞"
      : elapsedText(Math.max(60_000, Math.ceil((snoozedUntil - (now ?? Date.now())) / 60_000) * 60_000), t, format)
    : null;
  const baseLabel = agent.title.trim()
    ? t("mobile.agent.list.openWithTitle", { name: agent.name, title: agent.title.trim() })
    : t("mobile.agent.list.open", { name: agent.name });
  const openLabel = snoozeLeft
    ? t("mobile.agent.list.withState", {
        label: baseLabel,
        state: snoozeIndefinite
          ? t("mobile.agent.list.snoozedIndefinite")
          : t("mobile.agent.list.snoozedFor", { time: snoozeLeft }),
      })
    : baseLabel;
  const timeLabel = snoozeLeft ?? agent.updatedLabel;

  return (
    <ChatLinkPressable
      chatId={agent.id}
      accessibilityLabel={
        waitReason
          ? t("mobile.agent.list.withState", { label: openLabel, state: t(AGENT_WAIT_STATE[waitReason]) })
          : unread
            ? t("mobile.agent.list.withState", {
                label: openLabel,
                state:
                  unreadCount > 0
                    ? t("mobile.agent.list.unread", { count: unreadCount })
                    : t("mobile.agent.list.unreadThreads"),
              })
            : openLabel
      }
      accessibilityRole="button"
      accessibilityActions={[{ name: "pin", label: t("mobile.agent.pin.pinNamed", { name: agent.name }) }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "pin") toggleAgentPinAnimated(agent.id);
      }}
      className="w-full"
      // Link injects navigation into this component. Every row look must pass it to the pressable:
      // the pane of a wide window draws the current rows, and they open the chat the same way.
      onPress={(event) => {
        beforeOpen?.();
        onPress?.(event);
      }}
      onPressIn={onPressIn}
      delayLongPress={longPressDelay}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
    >
      {({ pressed }) =>
        calm ? (
          <View
            style={{
              minHeight: previewSize.rowHeight,
              width: "100%",
              flexDirection: "row",
              alignItems: "center",
              // The chat open beside the list keeps its highlight.
              backgroundColor: selected ? background : calmColors.background,
              opacity: pressed ? 0.58 : snoozeLeft ? 0.55 : 1,
              paddingLeft: previewSize.rowAvatarInset,
              paddingRight: previewSize.rowTrailingInset,
            }}
          >
            {avatar}
            <View style={{ flex: 1, minWidth: 0, marginLeft: previewSize.rowTextGap }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: previewSize.rowTrailingGap }}>
                <Typography
                  numberOfLines={1}
                  style={[
                    previewType.rowTitle,
                    { flex: 1, color: calmColors.title, fontWeight: unread ? "600" : "400" },
                  ]}
                >
                  {agent.name}
                </Typography>
                <Typography style={[previewType.rowTime, { color: calmColors.time }]}>{timeLabel}</Typography>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: previewSize.rowTrailingGap }}>
                <Typography
                  numberOfLines={1}
                  style={[
                    previewType.rowPreview,
                    { flex: 1, color: calmColors.preview },
                    lineDirectionStyle(previewLine),
                  ]}
                >
                  {previewLine}
                </Typography>
              </View>
            </View>
            {measurer}
          </View>
        ) : (
          <View
            className="min-h-20 w-full flex-row items-center gap-3 py-1"
            style={{
              backgroundColor: background,
              opacity: pressed ? 0.58 : snoozeLeft ? 0.55 : 1,
              paddingLeft: leftInset,
              paddingRight: rightInset,
            }}
          >
            {avatar}
            <AgentRowTextReveal active={isUnpinTarget}>
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-2">
                  <Typography.Paragraph
                    className={unread ? "min-w-0 flex-1 font-semibold" : "min-w-0 flex-1"}
                    numberOfLines={1}
                    style={typeScale.rowTitle}
                  >
                    {agent.name}
                  </Typography.Paragraph>
                  <Typography.Paragraph className="text-muted" style={typeScale.caption}>
                    {timeLabel}
                  </Typography.Paragraph>
                </View>
                {agent.title.trim() ? (
                  <Typography.Paragraph className="text-muted" numberOfLines={1} style={typeScale.caption}>
                    {agent.title.trim()}
                  </Typography.Paragraph>
                ) : null}
                <Typography.Paragraph
                  className="text-text-secondary"
                  numberOfLines={1}
                  style={[typeScale.preview, lineDirectionStyle(previewLine)]}
                >
                  {previewLine}
                </Typography.Paragraph>
              </View>
            </AgentRowTextReveal>
            {measurer}
          </View>
        )
      }
    </ChatLinkPressable>
  );
}
