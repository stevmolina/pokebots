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
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { ActivityIndicator, type LayoutChangeEvent, StyleSheet, View } from "react-native";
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
import { AgentLiveThreads } from "@/features/agents/components/agent-live-threads";
import { AgentPinAvatar } from "@/features/agents/components/agent-pin-avatar";
import { AgentPinSwipeRow } from "@/features/agents/components/agent-pin-swipe-row";
import { useAgentPinTransition } from "@/features/agents/components/agent-pin-transition";
import { AgentSettleButton, useSettle } from "@/features/agents/components/agent-settle";
import { AgentUnreadBadge } from "@/features/agents/components/agent-unread-badge";
import { AGENT_WAIT_STATE, AgentWaitBadge, AgentWaitChip } from "@/features/agents/components/agent-wait-badge";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { AgentDragPreview, useChatDrag, useHoldMenu } from "@/features/agents/components/chat-drag";
import { ChatLinkPressable } from "@/features/agents/components/chat-link-pressable";
import { useChatRowBackground, useChatRowSelected } from "@/features/agents/components/chat-list-pane-context";
import { useDoneConversation } from "@/features/agents/components/use-done-conversation";
import { useListRowChrome } from "@/features/agents/components/use-list-row-chrome";
import { rowTitleLayout } from "@/features/agents/model/row-title-layout";
import { useWaitingChannel } from "@/features/channels/components/use-waiting-channel";
import { UnreadDot, usePreviewColors } from "@/features/design-preview/components/preview-parts";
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
import type { MobileLane } from "@/features/workspace/model/sidebar-layout";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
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
  /**
   * Set on a row of a lane above the folders: "working" shows a spinner, "snoozed" is faint. A lane
   * row takes no drag, as the agent's folder row does.
   */
  lane?: MobileLane | undefined;
  /** The folder of a lane row, quiet after the name. */
  folderName?: string | undefined;
  /** The end of the snooze of a snoozed row, in ms since epoch. */
  snoozedUntil?: number | undefined;
  /** The minute clock of the list, for the time a turn has run or a snooze has left. */
  now?: number | undefined;
  /** Shows the agent's live side threads under the row, as the desktop chat list does. */
  liveThreads?: boolean;
}

type DoneConversation = ReturnType<typeof useDoneConversation>;

type ListTranslate = ReturnType<typeof useText>["t"];
type ListFormat = ReturnType<typeof useText>["format"];

/** A short span of time, as the desktop list writes it: now, minutes, hours, or days. */
function shortSpan(ms: number, t: ListTranslate, format: ListFormat): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t("mobile.agent.list.elapsed.now");
  if (minutes < 60) return t("mobile.agent.list.elapsed.minutes", { value: format.number(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("mobile.agent.list.elapsed.hours", { value: format.number(hours) });
  return t("mobile.agent.list.elapsed.days", { value: format.number(Math.floor(hours / 24)) });
}

/** What a lane row shows in place of the time: how long a turn has run, or how long a snooze has left. */
function laneNote(
  props: Pick<AgentListRowProps, "agent" | "lane" | "snoozedUntil" | "now">,
  t: ListTranslate,
  format: ListFormat,
): string | null {
  const now = props.now ?? Date.now();
  if (props.lane === "snoozed" && props.snoozedUntil) {
    // A snooze counts up to the next minute, so it never shows "now" while it lasts.
    return shortSpan(Math.max(60_000, Math.ceil((props.snoozedUntil - now) / 60_000) * 60_000), t, format);
  }
  if (props.lane === "working") {
    const since = props.agent.updatedAt ? Date.parse(props.agent.updatedAt) : Number.NaN;
    return Number.isNaN(since) ? "" : shortSpan(Math.max(0, now - since), t, format);
  }
  return null;
}

/**
 * The title line of a lane row with a folder: the name keeps its full width, the folder label
 * takes what is left, and the time never shrinks. Measures the line, the full name (in a hidden
 * copy with the same style) and the time, then caps the name and the label from that. Until the
 * measures arrive, the label shows with a high shrink so it still gives way first.
 */
function useRowTitleLayout(
  folderName: string | undefined,
  gaps: { gap: number; gapsWithLabel: number; gapsWithoutLabel: number },
  resetKey: string,
) {
  const [widths, setWidths] = useState<{ row: number | null; name: number | null; trailing: number | null }>({
    row: null,
    name: null,
    trailing: null,
  });
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setWidths({ row: null, name: null, trailing: null });
  }
  const onLayout = useCallback(
    (field: "row" | "name" | "trailing") => (event: LayoutChangeEvent) => {
      const value = event.nativeEvent.layout.width;
      setWidths((prev) => (prev[field] === value ? prev : { ...prev, [field]: value }));
    },
    [],
  );
  const onRowLayout = useMemo(() => onLayout("row"), [onLayout]);
  const onNameLayout = useMemo(() => onLayout("name"), [onLayout]);
  const onTrailingLayout = useMemo(() => onLayout("trailing"), [onLayout]);
  const layout =
    folderName !== undefined && widths.row !== null && widths.name !== null && widths.trailing !== null
      ? rowTitleLayout({ row: widths.row, name: widths.name, trailing: widths.trailing }, gaps)
      : null;
  return {
    showLabel: layout?.showLabel ?? true,
    nameMaxWidth: layout?.nameMaxWidth ?? null,
    labelMaxWidth: layout?.labelMaxWidth ?? null,
    onRowLayout,
    onNameLayout,
    onTrailingLayout,
  };
}

/**
 * A chat of All machines: the row of the home list with the same long-press menu. A tap makes the
 * agent's server the open one, so the server-scoped screens of the chat read the right server, and
 * then opens the chat. All machines stays on, so back returns to the merged list.
 */
export const AgentMachineRow = memo(function AgentMachineRow({
  onOpen,
  ...props
}: Pick<AgentListRowProps, "agent" | "lane" | "folderName" | "snoozedUntil" | "now"> & {
  /** Runs before the chat opens. */
  onOpen: (agent: MobileAgent) => void;
}) {
  const { agent } = props;
  const [menuKey, setMenuKey] = useState(0);
  const conversation = useDoneConversation(agent, props.lane === "done");
  const href = conversation?.href ?? { pathname: "/chat/[agentId]", params: { agentId: agent.id } };
  const preview = useAgentChatPreview(agent, conversation?.reply?.text);
  const row = (
    <AgentRowBody
      {...props}
      conversation={conversation}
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
export const AgentListRow = memo(function AgentListRow({
  scrolling = false,
  index = 0,
  liveThreads = false,
  ...props
}: AgentListRowProps) {
  const chrome = useListRowChrome(true, scrolling, index);
  const row = chrome ? <InteractiveAgentListRow {...props} /> : <PlainAgentListRow {...props} />;
  return liveThreads ? (
    <View>
      {row}
      <AgentRowLiveThreads agent={props.agent} leftInset={props.leftInset ?? 20} rightInset={props.rightInset ?? 20} />
    </View>
  ) : (
    row
  );
});

/** The live side threads under a row, lined up with the agent's name in either row look. */
function AgentRowLiveThreads({
  agent,
  leftInset,
  rightInset,
}: {
  agent: MobileAgent;
  leftInset: number;
  rightInset: number;
}) {
  const calm = useCalmRows();
  const calmColors = usePreviewColors();
  const background = useChatRowBackground(agent.id);
  return (
    <AgentLiveThreads
      agent={agent}
      indent={calm ? previewSize.rowAvatarInset + previewSize.rowAvatar + previewSize.rowTextGap : leftInset + 54 + 12}
      trailingInset={calm ? previewSize.rowTrailingInset : rightInset}
      background={calm ? calmColors.background : background}
    />
  );
}

function PlainAgentListRow({ agent, leftInset = 20, rightInset = 20, ...lane }: AgentListRowProps) {
  const conversation = useDoneConversation(agent, lane.lane === "done");
  const href = conversation?.href ?? { pathname: "/chat/[agentId]", params: { agentId: agent.id } };
  return (
    <Link href={href} asChild>
      <Link.Trigger>
        <AgentRowBody
          agent={agent}
          leftInset={leftInset}
          rightInset={rightInset}
          {...lane}
          conversation={conversation}
        />
      </Link.Trigger>
    </Link>
  );
}

function InteractiveAgentListRow({ agent, leftInset = 20, rightInset = 20, ...lane }: AgentListRowProps) {
  const from = lane.lane ? "lane" : undefined;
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
  const conversation = useDoneConversation(agent, lane.lane === "done");
  const href = conversation?.href ?? { pathname: "/chat/[agentId]", params: { agentId: agent.id } };
  const agentChatPreview = useAgentChatPreview(agent, conversation?.reply?.text);
  const row = (
    <AgentRowBody
      agent={agent}
      leftInset={leftInset}
      rightInset={rightInset}
      {...lane}
      conversation={conversation}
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
      onPin={(withHaptic) => toggleAgentPinAnimated(agent.id, { haptic: withHaptic, from })}
      // Two rows of one agent would share one drag frame, so only the folder row drags.
      drag={lane.lane ? undefined : drag}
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
  conversation,
  lane,
  folderName,
  snoozedUntil,
  now,
}: AgentListRowProps & {
  onPress?: ComponentProps<typeof ChatLinkPressable>["onPress"];
  onPressIn?: () => void;
  onLongPress?: () => void;
  onPressOut?: () => void;
  measurer?: ReactNode;
  beforeOpen?: () => void;
  conversation: DoneConversation;
}) {
  const { t, format } = useText();
  const background = useChatRowBackground(agent.id);
  const selected = useChatRowSelected(agent.id);
  const { toggleAgentPinAnimated, transition } = useAgentPinTransition();
  const settle = useSettle();
  // The row reads the activity once and gives it to the avatar, the badge and the channel line.
  const activity = useAgentListActivity(agent.id, agent.serverId);
  // An agent that waits in a channel says so, as its last message in its own chat is not the wait.
  const waitingChannel = useWaitingChannel(activity, agent.serverId);
  const previewText = conversation?.reply?.text ?? agent.preview;
  const lastMessage = useMemo(() => markdownPreviewText(previewText), [previewText]);
  const updatedLabel = conversation?.reply ? formatUpdatedAt(conversation.reply.createdAt, format) : agent.updatedLabel;
  const previewLine = waitingChannel
    ? t("mobile.chat.channelWork.waiting", { channel: waitingChannel.name })
    : lastMessage;
  const unreadCount = useAgentListUnreadCount(agent.id);
  const unreadThreads = useAgentListUnreadThreads(agent.id, agent.serverId);
  const waitReason = agentListWaitReason(activity);
  const isUnpinTarget = transition?.chatId === agent.id && transition.target === "row";
  // The calm look of Settings > Appearance > New design: the row of the design preview.
  const calm = useCalmRows();
  const calmColors = usePreviewColors();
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
  // As on the desktop, a wait outranks the unread count in the corner of the avatar.
  // The calm row shows unread as a dot at the end of the preview, as the design preview does.
  const waitBadge = waitReason ? (
    <AgentWaitBadge reason={waitReason} />
  ) : !calm && (unreadCount > 0 || unreadThreads) ? (
    <AgentUnreadBadge count={unreadCount} avatarSize={54} ringColor={background} />
  ) : null;
  const avatar = (
    <AgentPinAvatar agentId={agent.id} location={lane ? "lane" : "row"} size={avatarSize}>
      {bloub}
      {waitBadge}
    </AgentPinAvatar>
  );
  const note = laneNote({ agent, lane, snoozedUntil, now }, t, format);
  const working = lane === "working";
  const snoozed = lane === "snoozed" && note !== null;
  const baseLabel = agent.title.trim()
    ? t("mobile.agent.list.openWithTitle", { name: agent.name, title: agent.title.trim() })
    : t("mobile.agent.list.open", { name: agent.name });
  const contextLabel = conversation?.title ?? folderName;
  const folderLabel = contextLabel
    ? t("mobile.agent.list.withState", { label: baseLabel, state: contextLabel })
    : baseLabel;
  const openLabel = snoozed
    ? t("mobile.agent.list.withState", { label: folderLabel, state: t("mobile.agent.list.snoozedFor", { time: note }) })
    : folderLabel;
  const folderNote = (maxWidth: number | null) =>
    folderName ? (
      <Typography
        numberOfLines={1}
        style={[
          previewType.rowTime,
          { flexShrink: 100, lineHeight: previewType.rowTitle.lineHeight, color: calmColors.section },
          maxWidth === null ? null : { maxWidth },
        ]}
      >
        {folderName}
      </Typography>
    ) : null;
  const titleResetKey = `${agent.id}:${agent.name}:${folderName ?? ""}`;
  const calmTitle = useRowTitleLayout(
    folderName,
    { gap: previewSize.rowTrailingGap, gapsWithLabel: 3, gapsWithoutLabel: 2 },
    titleResetKey,
  );
  // The classic line uses gap-2 (8 pt) and adds its spacer with the label.
  const classicTitle = useRowTitleLayout(folderName, { gap: 8, gapsWithLabel: 3, gapsWithoutLabel: 1 }, titleResetKey);
  const showCalmFolder = folderName !== undefined && calmTitle.showLabel;
  const showClassicFolder = folderName !== undefined && classicTitle.showLabel;
  const trailing = waitReason ? (
    <AgentWaitChip reason={waitReason} />
  ) : working ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <ActivityIndicator size="small" color={calmColors.accent} />
      {note ? <Typography style={[previewType.rowTime, { color: calmColors.preview }]}>{note}</Typography> : null}
    </View>
  ) : (
    <Typography style={[previewType.rowTime, { color: calmColors.time }]}>{note ?? updatedLabel}</Typography>
  );

  return (
    <ChatLinkPressable
      chatId={conversation?.title === undefined ? agent.id : undefined}
      accessibilityLabel={
        waitReason
          ? t("mobile.agent.list.withState", { label: openLabel, state: t(AGENT_WAIT_STATE[waitReason]) })
          : unreadCount > 0 || unreadThreads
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
      accessibilityActions={[
        { name: "pin", label: t("mobile.agent.pin.pinNamed", { name: agent.name }) },
        // The settle button sits inside the row, so a screen reader reaches it as an action of the row.
        ...(lane === "done"
          ? [{ name: "settle", label: t("mobile.agent.list.settleNamed", { name: agent.name }) }]
          : []),
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "settle") settle([agent]);
        if (event.nativeEvent.actionName === "pin")
          toggleAgentPinAnimated(agent.id, { from: lane ? "lane" : undefined });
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
              opacity: pressed ? 0.58 : snoozed ? 0.55 : 1,
              paddingLeft: previewSize.rowAvatarInset,
              paddingRight: previewSize.rowTrailingInset,
            }}
          >
            {avatar}
            <View style={{ flex: 1, minWidth: 0, marginLeft: previewSize.rowTextGap }}>
              <View
                style={{ flexDirection: "row", alignItems: "flex-start", gap: previewSize.rowTrailingGap }}
                onLayout={folderName ? calmTitle.onRowLayout : undefined}
              >
                <Typography
                  numberOfLines={1}
                  style={[
                    previewType.rowTitle,
                    { flexShrink: 1, color: calmColors.title },
                    calmTitle.nameMaxWidth === null ? null : { maxWidth: calmTitle.nameMaxWidth },
                  ]}
                >
                  {agent.name}
                </Typography>
                {showCalmFolder ? folderNote(calmTitle.labelMaxWidth) : null}
                <View style={{ flex: 1 }} />
                <View onLayout={folderName ? calmTitle.onTrailingLayout : undefined} style={{ flexShrink: 0 }}>
                  {trailing}
                </View>
                {folderName ? (
                  <View
                    style={{ position: "absolute", opacity: 0 }}
                    pointerEvents="none"
                    accessible={false}
                    aria-hidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    <Typography onLayout={calmTitle.onNameLayout} style={previewType.rowTitle}>
                      {agent.name}
                    </Typography>
                  </View>
                ) : null}
              </View>
              {conversation?.title ? (
                <Typography numberOfLines={1} style={[previewType.rowPreview, { color: calmColors.section }]}>
                  {conversation.title}
                </Typography>
              ) : null}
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
                <UnreadDot shown={lane !== "done" && (unreadCount > 0 || unreadThreads)} />
              </View>
            </View>
            {lane === "done" ? <AgentSettleButton agent={agent} /> : null}
            {measurer}
          </View>
        ) : (
          <View
            className="min-h-20 w-full flex-row items-center gap-3 py-1"
            style={{
              backgroundColor: background,
              opacity: pressed ? 0.58 : snoozed ? 0.55 : 1,
              paddingLeft: leftInset,
              paddingRight: rightInset,
            }}
          >
            {avatar}
            <AgentRowTextReveal active={isUnpinTarget}>
              <View className="min-w-0 flex-1 gap-0.5">
                <View
                  className="flex-row items-center gap-2"
                  onLayout={folderName ? classicTitle.onRowLayout : undefined}
                >
                  <Typography.Paragraph
                    className={showClassicFolder ? "font-semibold min-w-0 shrink" : "font-semibold min-w-0 flex-1"}
                    numberOfLines={1}
                    style={[
                      typeScale.rowTitle,
                      classicTitle.nameMaxWidth === null ? null : { maxWidth: classicTitle.nameMaxWidth },
                    ]}
                  >
                    {agent.name}
                  </Typography.Paragraph>
                  {showClassicFolder ? (
                    <>
                      {folderNote(classicTitle.labelMaxWidth)}
                      <View className="flex-1" />
                    </>
                  ) : null}
                  <View onLayout={folderName ? classicTitle.onTrailingLayout : undefined} style={{ flexShrink: 0 }}>
                    {waitReason ? (
                      <AgentWaitChip reason={waitReason} />
                    ) : (
                      <Typography.Paragraph className="text-muted" style={typeScale.caption}>
                        {note ?? updatedLabel}
                      </Typography.Paragraph>
                    )}
                  </View>
                  {folderName ? (
                    <View
                      style={{ position: "absolute", opacity: 0 }}
                      pointerEvents="none"
                      accessible={false}
                      aria-hidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      <Typography.Paragraph
                        className="font-semibold"
                        style={typeScale.rowTitle}
                        onLayout={classicTitle.onNameLayout}
                      >
                        {agent.name}
                      </Typography.Paragraph>
                    </View>
                  ) : null}
                </View>
                {(conversation?.title ?? agent.title.trim()) ? (
                  <Typography.Paragraph className="text-muted" numberOfLines={1} style={typeScale.caption}>
                    {conversation?.title ?? agent.title.trim()}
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
            {lane === "done" ? <AgentSettleButton agent={agent} /> : null}
            {measurer}
          </View>
        )
      }
    </ChatLinkPressable>
  );
}
