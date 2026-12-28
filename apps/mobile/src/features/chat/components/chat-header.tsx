import { GlassView } from "expo-glass-effect";
import { router, Stack } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import Globe from "lucide-react-native/icons/globe";
import Trash from "lucide-react-native/icons/trash";
import { memo, useMemo } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useUniwind } from "uniwind";
import { AgentPinAvatar } from "@/features/agents/components/agent-pin-avatar";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { useBrowserFeature } from "@/features/browser/components/use-browser-feature";
import { BridgedServerStack } from "@/features/channels/components/bridged-server-mark";
import { ChannelAvatar, hasOwnPicture } from "@/features/channels/components/channel-avatar";
import { ChatGlassIconButton } from "@/features/chat/components/chat-glass-icon-button";
import type { ChatThreadMenu } from "@/features/chat/components/chat-thread-menu";
import { useMessagePinsEnabled } from "@/features/chat/components/use-message-pins";
import { useSplitDetailRoot } from "@/features/chat/components/use-split-detail-root";
import { RoomSummaryLine } from "@/features/rooms-shared/components/room-summary-line";
import { useSharedRoomServers } from "@/features/rooms-shared/model/use-shared-rooms";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOffline, showsOnline } from "@/features/workspace/model/server-status";
import { useColumnWidth, useSplitLayout } from "@/shared/components/adaptive-split";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { SheetScrollEdgeEffect } from "@/shared/components/sheet-scroll-edge-effect";
import { toolbarMenuItems } from "@/shared/components/toolbar-menu-items";
import { haptics } from "@/shared/lib/haptics";
import { BAR_BUTTON_SIZE, NATIVE_BAR_BUTTON_TOP, NATIVE_BAR_HEIGHT, useBarTop } from "@/shared/lib/native-bar";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import { useVerticalBarShown } from "@/shared/lib/vertical-bar";
import type { ChatTarget } from "../model/chat-target";

interface ChatHeaderProps {
  target: ChatTarget;
  fallbackBackground: ViewStyle["backgroundColor"];
  foreground: ViewStyle["backgroundColor"];
  liquidGlassAvailable: boolean;
  topInset: number;
  onBack: () => void;
  /** A channel task needs the user: the More menu has the channel actions, and its button a warning dot. */
  needsAction?: boolean;
  /**
   * The member whose browser the browser button of a channel opens, the tab of its request, and the
   * members whose browser the browser screen can switch to. Null hides the button.
   */
  channelBrowser?: { agentId: string; agentIds: readonly string[]; tabId?: string } | null;
  /** Something covers the header, such as the voice mode, so screen readers skip it. */
  accessibilityHidden?: boolean;
  /** Shown next to the avatar in place of the agent's name, such as a task title. */
  title?: string;
  /** Shown before the title with a dot between them, such as "Task". */
  kicker?: string;
  /**
   * A menu in place of the More menu, such as the actions of a task. Its actions go to the native bar
   * menu when iOS shows the vertical bar. Null keeps the place empty, as for a task that has not loaded.
   */
  actionsMenu?: { label: string; actions: MenuAction[]; onPressAction: (id: string) => void } | null;
  /** The agent's threads. The agent's name then opens this menu, and the menu has the agent's info. */
  threadMenu?: ChatThreadMenu;
  /** A delete button in place of the More menu, such as on a side question. */
  deleteAction?: { label: string; disabled: boolean; onPress: () => void };
}

/** In `memo`: the chat renders again on each streamed chunk, and the header reads nothing of it. */
export const ChatHeader = memo(function ChatHeader({
  target,
  fallbackBackground,
  foreground,
  liquidGlassAvailable,
  topInset,
  onBack,
  needsAction = false,
  channelBrowser = null,
  accessibilityHidden = false,
  title,
  kicker,
  actionsMenu,
  threadMenu,
  deleteAction,
}: ChatHeaderProps) {
  const { t } = useText();
  const { theme } = useUniwind();
  const width = useColumnWidth();
  const insets = useSafeAreaInsets();
  const splitDetailRoot = useSplitDetailRoot();
  const verticalBar = useVerticalBarShown();
  const barTop = useBarTop();
  const splitShown = useSplitLayout() !== null;
  const warning = useThemeColor("warning");
  const mutedColor = String(useThemeColor("muted"));
  // Keep Sessions in More on the agent chat. A side thread has its own More actions.
  const sessionsInMore = actionsMenu === undefined;
  const sessionsMenu = sessionsInMore ? threadMenu : undefined;
  const pillMenu = threadMenu;
  const sessionsAttention = sessionsMenu?.attention ?? 0;
  const disconnected = useMobileWorkspaceSelector(
    (current) => !current.servers.some((server) => server.id === target.serverId && showsOnline(server)),
  );
  // A reconnect in progress keeps full color: only a truly unreachable server mutes the picture.
  const pictureMuted = useMobileWorkspaceSelector((current) =>
    showsOffline(current.servers.find((server) => server.id === target.serverId)),
  );
  const browserView = useMobileWorkspaceSelector((current) => current.browserViewSupport(target.serverId).view);
  const browserAllowed = useBrowserFeature();
  const inThread = target.kind === "channel" && target.threadRootId !== undefined;
  // A channel opens the browser of one member: the browser is the browser of an agent.
  const browserAgent =
    target.kind === "agent" ? { agentId: target.id, agentIds: [], tabId: undefined } : channelBrowser;
  // A screen with its own trailing action, such as a side question, has no More menu. A thread of a
  // shared room leaves it to the room.
  const plainChat = actionsMenu === undefined && deleteAction === undefined && !inThread;
  const browserShown = plainChat && browserAllowed && !disconnected && browserView && Boolean(browserAgent);
  // The pins of the agent's chats, on a host with `message-pins-v1`. A channel has no pins.
  const pinsEnabled = useMessagePinsEnabled(target.serverId);
  const pinsShown = plainChat && target.kind === "agent" && pinsEnabled;
  // The pull requests that the chats link, on a host with `chat-pulls-v1`.
  const pullsEnabled = useMobileWorkspaceSelector((current) => current.canViewPullRequests(target.serverId));
  const pullsShown = plainChat && target.kind === "agent" && pullsEnabled;
  const attention = plainChat && target.kind === "channel" && needsAction;
  // A question about the agent's chat that stays out of it, on a host with `side-question-v1`.
  const sideQuestionEnabled = useMobileWorkspaceSelector((current) => current.canAskSideQuestion(target.serverId));
  const sideQuestionShown = plainChat && target.kind === "agent" && sideQuestionEnabled;
  const members = useMemo(
    () => new Map(target.kind === "channel" ? target.members.map((member) => [member.id, member]) : []),
    [target],
  );
  const channelPicture = useMemo(
    () =>
      target.kind === "channel"
        ? {
            id: target.id,
            members: target.members.map((member) => ({ agentId: member.id })),
            icon: target.icon,
            imageUrl: target.imageUrl,
            ...(target.room ? { room: target.room } : {}),
          }
        : { members: [] },
    [target],
  );
  const iconColor = String(foreground);
  const room = target.kind === "channel" ? target.room : null;
  // "New shared room with <agent>": from the chat of an agent of a server that this person owns.
  const sharesRooms = useSharedRoomServers().some((server) => server.id === target.serverId);
  const identity = (
    <>
      {target.kind === "channel" ? (
        <ChannelAvatar
          channel={channelPicture}
          agents={members}
          size={28}
          serverId={target.serverId}
          disconnected={pictureMuted}
        />
      ) : (
        <AgentPinAvatar agentId={target.id} location="chat" size={28}>
          <BloubAvatar
            agentId={target.id}
            serverId={target.serverId}
            hue={target.avatarHue}
            color={target.avatarColor}
            seed={target.avatarSeed}
            size={28}
          />
        </AgentPinAvatar>
      )}
      {kicker ? (
        <>
          <Typography.Paragraph className="font-semibold" numberOfLines={1} style={typeScale.rowTitle}>
            {kicker}
          </Typography.Paragraph>
          <View className="size-1 rounded-full bg-muted" />
        </>
      ) : null}
      {room ? (
        <View className="min-w-0 shrink">
          <Typography.Paragraph className="font-semibold" numberOfLines={1} style={typeScale.rowTitle}>
            {inThread ? t("mobile.channel.room.thread") : (title ?? target.name)}
          </Typography.Paragraph>
          {inThread ? (
            <Typography.Paragraph className="min-w-0 shrink text-muted" numberOfLines={1} style={typeScale.small}>
              {target.name}
            </Typography.Paragraph>
          ) : (
            <RoomSummaryLine room={room} mark={target.kind === "channel" && hasOwnPicture(target)} />
          )}
        </View>
      ) : (
        <Typography.Paragraph className="font-semibold min-w-0 shrink" numberOfLines={1} style={typeScale.rowTitle}>
          {title ?? target.name}
        </Typography.Paragraph>
      )}
      {target.kind === "channel" && target.bridge ? (
        <View
          accessible
          accessibilityLabel={
            target.bridge.servers.length
              ? t("mobile.channel.bridge.sharedWith", { count: target.bridge.servers.length })
              : t("mobile.channel.bridge.sharedWaiting")
          }
        >
          {target.bridge.servers.length ? (
            <BridgedServerStack servers={target.bridge.servers} size={16} />
          ) : (
            <Globe size={14} color={mutedColor} />
          )}
        </View>
      ) : null}
    </>
  );

  const openBrowser = () => {
    if (!browserAgent) return;
    void haptics.impact("soft");
    router.push({
      pathname: "/browser/[agentId]",
      params: {
        agentId: browserAgent.agentId,
        serverId: target.serverId,
        ...(browserAgent.tabId ? { tabId: browserAgent.tabId } : {}),
        ...(browserAgent.agentIds.length > 1 ? { agentIds: browserAgent.agentIds.join(",") } : {}),
      },
    });
  };
  const openChannelActions = () => {
    void haptics.impact("soft");
    router.push({
      pathname: "/channel-actions/[channelId]",
      params: { channelId: target.id, serverId: target.serverId },
    });
  };
  const openSideQuestion = () => {
    void haptics.impact("soft");
    router.push({ pathname: "/side-question/[agentId]", params: { agentId: target.id, serverId: target.serverId } });
  };
  const openPins = () => {
    void haptics.impact("soft");
    router.push({ pathname: "/pinned-messages", params: { agentId: target.id, serverId: target.serverId } });
  };
  const openPulls = () => {
    void haptics.impact("soft");
    router.push({ pathname: "/pull-requests", params: { agentId: target.id, serverId: target.serverId } });
  };
  const goBack = () => {
    void haptics.impact("soft");
    onBack();
  };
  // The More menu in the top right corner: the agent's browser, the pinned messages, the side question
  // in its own section and, last in its own section, the channel actions when a task needs the user,
  // with a triangle in the warning color. The button has a warning dot then. The iOS system menu draws item titles in its own color: only
  // Android shows the title in the warning color.
  const browserAction: MenuAction = { id: "browser", title: t("mobile.browser.open"), image: "globe" };
  const pinsAction: MenuAction = { id: "pins", title: t("mobile.chat.pins.title"), image: "pin" };
  const pullsAction: MenuAction = { id: "pulls", title: t("pulls.name"), image: "arrow.triangle.pull" };
  const sideQuestionAction: MenuAction = {
    id: "side-question",
    title: t("mobile.chat.sideQuestion.title"),
    image: "questionmark.bubble",
  };
  const attentionAction: MenuAction = {
    id: "attention",
    title: t("mobile.chat.header.actionsNeeded"),
    titleColor: String(warning),
    image: "exclamationmark.triangle",
    imageColor: String(warning),
  };
  const sessionsAction: MenuAction = {
    id: "sessions",
    title: t("mobile.chat.sessions.title"),
    image: "bubble.left.and.bubble.right",
  };
  // The name opens the sessions, so the agent's profile is the first item of More.
  const profileShown = plainChat && target.kind === "agent" && Boolean(pillMenu);
  const profileAction: MenuAction = {
    id: "profile",
    title: t("mobile.chat.header.profile"),
    image: "person.crop.circle",
  };
  const newRoomShown = plainChat && target.kind === "agent" && sharesRooms;
  const newRoomAction: MenuAction = {
    id: "new-room",
    title: t("mobile.channel.room.newWith", { name: target.name }),
    image: "person.2",
  };
  const inviteShown = plainChat && room?.role === "owner" && room.connection === "ok";
  const inviteAction: MenuAction = {
    id: "invite",
    title: t("mobile.channel.room.invitePeople"),
    image: "person.badge.plus",
  };
  const moreActions: MenuAction[] = [
    ...(profileShown ? [profileAction] : []),
    ...(sessionsMenu ? [sessionsAction] : []),
    ...(browserShown ? [browserAction] : []),
    ...(newRoomShown ? [newRoomAction] : []),
    ...(inviteShown ? [inviteAction] : []),
    ...(pinsShown ? [pinsAction] : []),
    ...(pullsShown ? [pullsAction] : []),
    ...(sideQuestionShown
      ? [{ id: "side-question-section", title: "", displayInline: true, subactions: [sideQuestionAction] }]
      : []),
    ...(attention ? [{ id: "attention-section", title: "", displayInline: true, subactions: [attentionAction] }] : []),
  ];
  const onMoreAction = (id: string) => {
    if (id === "profile") {
      void haptics.impact("soft");
      router.push({ pathname: "/agent-info/[agentId]", params: { agentId: target.id, serverId: target.serverId } });
    } else if (id === "sessions") sessionsMenu?.open();
    else if (id === "attention") openChannelActions();
    else if (id === "new-room")
      router.push({ pathname: "/new-room", params: { serverId: target.serverId, agentId: target.id } });
    else if (id === "invite")
      router.push({
        pathname: "/channel-info/[channelId]/invite",
        params: { channelId: target.id, serverId: target.serverId },
      });
    else if (id === "browser") openBrowser();
    else if (id === "pins") openPins();
    else if (id === "pulls") openPulls();
    else if (id === "side-question") openSideQuestion();
  };
  const moreLabel = attention
    ? t("mobile.chat.header.moreAttention")
    : sessionsAttention > 0
      ? t("mobile.chat.header.moreSessions", { count: sessionsAttention })
      : t("mobile.chat.header.more");
  const moreHidden = moreActions.length === 0;
  // Not in a BlurReveal: glass stops rendering under an ancestor with zero opacity, so the button hides
  // itself, and its glass turns off with the native animation. A menu with no items, such as a channel
  // on a host that cannot stream a tab, shows no button. The button is drawn, not a native bar menu,
  // so that the menu can tint the warning dot of its item and the button can draw a small dot.
  const moreButton = (size: number) => (
    <MenuView
      colorScheme={theme === "dark" ? "dark" : "light"}
      actions={moreActions}
      onPressAction={({ nativeEvent }) => onMoreAction(nativeEvent.event)}
    >
      <GlassView
        accessible={!moreHidden}
        accessibilityRole="button"
        accessibilityLabel={moreLabel}
        glassEffectStyle={{
          style: liquidGlassAvailable && !moreHidden ? "regular" : "none",
          animate: true,
          animationDuration: 0.2,
        }}
        isInteractive={liquidGlassAvailable && !moreHidden}
        pointerEvents={moreHidden ? "none" : "auto"}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: liquidGlassAvailable || moreHidden ? "transparent" : fallbackBackground,
          opacity: moreHidden ? 0 : 1,
        }}
      >
        <Ellipsis color={iconColor} size={24} strokeWidth={2} />
        {attention ? (
          <View className="absolute top-2 right-2 size-2 rounded-full" style={{ backgroundColor: String(warning) }} />
        ) : sessionsMenu && sessionsAttention > 0 ? (
          <View
            className="absolute top-2 right-2 size-2 rounded-full"
            style={{ backgroundColor: sessionsMenu.color }}
          />
        ) : null}
      </GlassView>
    </MenuView>
  );

  // The row's side padding, and on the drawn header the gap after the pill and a 48 pt button with its
  // 8 pt gap for Back and for the trailing button. The vertical bar has these buttons in the native bar.
  const titleReserve = verticalBar ? 32 : 40 + (splitDetailRoot ? 0 : 56) + (actionsMenu === null ? 0 : 56);
  // In the native bar, the pill is as tall as the bar, as the bar buttons beside it are.
  const pillHeight = isIOS && !verticalBar ? NATIVE_BAR_HEIGHT : BAR_BUTTON_SIZE;
  // Keep top slop at 0 so the pill touch target does not reach up into the iOS status bar.
  const pillHitSlop = { top: 0, right: 8, bottom: 8, left: 8 };
  const titlePill = (
    <GlassView
      glassEffectStyle={liquidGlassAvailable ? "regular" : "none"}
      isInteractive={liquidGlassAvailable && !accessibilityHidden}
      style={{
        alignItems: "center",
        alignSelf: "stretch",
        backgroundColor: liquidGlassAvailable ? "transparent" : fallbackBackground,
        borderCurve: "continuous",
        borderRadius: pillHeight / 2,
        flexDirection: "row",
        // A kicker and a title need the width up to the trailing button.
        maxWidth: kicker ? undefined : 220,
        flexShrink: 1,
        overflow: "hidden",
      }}
    >
      {pillMenu ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            pillMenu.attention > 0
              ? t("mobile.chat.threads.menuAttention", { name: target.name, count: pillMenu.attention })
              : t("mobile.chat.threads.menu", { name: target.name })
          }
          className="min-w-0 flex-row items-center gap-2 pr-3 pl-2.5"
          hitSlop={pillHitSlop}
          style={{ height: pillHeight, maxWidth: kicker ? width - insets.left - insets.right - titleReserve : 220 }}
          onPress={pillMenu.open}
        >
          {identity}
          <ChevronDown color={iconColor} size={16} strokeWidth={2.5} />
          {pillMenu.attention > 0 ? (
            <View
              className="absolute top-1.5 right-2 size-2.5 rounded-full"
              style={{ backgroundColor: pillMenu.color }}
            />
          ) : null}
        </Pressable>
      ) : (
        <Pressable
          className="min-w-0 shrink flex-row items-center gap-2 self-stretch pr-4 pl-2.5"
          accessibilityRole="button"
          accessibilityLabel={t("mobile.chat.header.info", { name: target.name })}
          hitSlop={pillHitSlop}
          // A long title, such as a side thread's, stays clear of the button on the other side.
          style={{ maxWidth: kicker ? width - insets.left - insets.right - titleReserve : 220 }}
          onPress={() => {
            void haptics.impact("soft");
            if (target.kind === "channel")
              router.push({
                pathname: "/channel-info/[channelId]",
                params: { channelId: target.id, serverId: target.serverId },
              });
            else
              router.push({
                pathname: "/agent-info/[agentId]",
                params: { agentId: target.id, serverId: target.serverId },
              });
          }}
        >
          {identity}
        </Pressable>
      )}
    </GlassView>
  );

  const deleteButton = deleteAction ? (
    <ChatGlassIconButton
      accessibilityLabel={deleteAction.label}
      disabled={deleteAction.disabled}
      fallbackBackground={fallbackBackground}
      liquidGlassAvailable={liquidGlassAvailable}
      onPress={deleteAction.onPress}
    >
      <Trash color={iconColor} size={22} strokeWidth={2} />
    </ChatGlassIconButton>
  ) : null;
  const trailingButtons =
    actionsMenu === null ? null : actionsMenu ? (
      <MenuView
        colorScheme={theme === "dark" ? "dark" : "light"}
        actions={actionsMenu.actions}
        onPressAction={({ nativeEvent }) => actionsMenu.onPressAction(nativeEvent.event)}
      >
        <GlassView
          accessible
          accessibilityRole="button"
          accessibilityLabel={actionsMenu.label}
          glassEffectStyle={liquidGlassAvailable ? "regular" : "none"}
          isInteractive
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: liquidGlassAvailable ? "transparent" : fallbackBackground,
          }}
        >
          <Ellipsis color={iconColor} size={24} strokeWidth={2} />
        </GlassView>
      </MenuView>
    ) : (
      moreButton(BAR_BUTTON_SIZE)
    );

  // The name pill is centered between Back and More. The pill is
  // not the native title view, which took the touches of Back, and not a view drawn over the bar, which
  // the bar covers, so a tap on it did nothing. It is a left bar item as wide as the space to More.
  const centeredPillWidth = Math.max(120, width - insets.left - insets.right - 2 * (NATIVE_BAR_HEIGHT + 32));

  if (isIOS) {
    // The chat routes show the native bar on iOS, so its items morph into and out of the bar items of
    // the screen under the chat, as on the other screens. iOS moves native bar buttons into the
    // vertical bar of iPhone Duo, beside the status bar. iOS hides a custom view of the top bar there
    // while the content scrolls, so the title is not one then: it stays drawn at the top.
    return (
      <>
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="chevron.backward"
            accessibilityLabel={t("common.back")}
            hidden={splitDetailRoot || accessibilityHidden}
            onPress={goBack}
          />
          {verticalBar ? null : (
            <Stack.Toolbar.View hidesSharedBackground hidden={accessibilityHidden}>
              {/* The pill is a bar item, so the bar does not take its touches. Its slot spans from Back to
                  More, and the pill sits in the middle of that slot. */}
              <View
                className="flex-row items-center justify-center"
                pointerEvents="box-none"
                style={{ height: NATIVE_BAR_HEIGHT, width: centeredPillWidth }}
              >
                {titlePill}
              </View>
            </Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
        <Stack.Toolbar placement="right">
          {deleteAction ? (
            <Stack.Toolbar.Button
              icon="trash"
              accessibilityLabel={deleteAction.label}
              disabled={deleteAction.disabled}
              hidden={accessibilityHidden}
              onPress={deleteAction.onPress}
            />
          ) : actionsMenu ? null : !verticalBar ? (
            <Stack.Toolbar.View hidesSharedBackground hidden={accessibilityHidden || moreHidden}>
              <View style={{ width: NATIVE_BAR_HEIGHT, height: NATIVE_BAR_HEIGHT }}>
                {moreButton(NATIVE_BAR_HEIGHT)}
              </View>
            </Stack.Toolbar.View>
          ) : (
            // iOS hides a custom view of the vertical bar while the content scrolls, so the menu is a
            // native bar menu there. iOS 26 draws the badge with no text as a dot on the button.
            <Stack.Toolbar.Menu
              icon="ellipsis"
              accessibilityLabel={moreLabel}
              hidden={accessibilityHidden || moreHidden}
            >
              {attention ? (
                <Stack.Toolbar.Badge style={{ backgroundColor: String(warning) }} />
              ) : sessionsMenu && sessionsAttention > 0 ? (
                <Stack.Toolbar.Badge style={{ backgroundColor: sessionsMenu.color }} />
              ) : null}
              {toolbarMenuItems(moreActions, onMoreAction)}
            </Stack.Toolbar.Menu>
          )}
          {actionsMenu ? (
            <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={actionsMenu.label} hidden={accessibilityHidden}>
              {toolbarMenuItems(actionsMenu.actions, actionsMenu.onPressAction)}
            </Stack.Toolbar.Menu>
          ) : null}
        </Stack.Toolbar>
        <SheetScrollEdgeEffect
          surface="sheet"
          style={{ height: topInset + 82, left: 0, position: "absolute", right: 0, top: 0, zIndex: 10 }}
        />
        {verticalBar ? (
          <View
            className="absolute z-20 flex-row"
            pointerEvents={accessibilityHidden ? "none" : "box-none"}
            accessibilityElementsHidden={accessibilityHidden}
            importantForAccessibility={accessibilityHidden ? "no-hide-descendants" : "auto"}
            style={{
              top: barTop,
              left: insets.left + 16,
              right: insets.right + 16,
              height: BAR_BUTTON_SIZE,
              justifyContent: "center",
            }}
          >
            {titlePill}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <>
      <View
        className="absolute inset-x-0 z-20 flex-row items-center gap-2"
        pointerEvents="box-none"
        accessibilityElementsHidden={accessibilityHidden}
        importantForAccessibility={accessibilityHidden ? "no-hide-descendants" : "auto"}
        // The side insets keep the buttons clear of the iPhone Duo rail and of the landscape cutout.
        // Beside the chat list pane, the buttons line up with the native bar buttons of the screens
        // around it. A phone keeps them 8 pt under the status bar.
        style={{
          top: topInset + (splitShown ? NATIVE_BAR_BUTTON_TOP : 8),
          paddingLeft: insets.left + 16,
          paddingRight: insets.right + 16,
        }}
      >
        {splitDetailRoot ? null : (
          <ChatGlassIconButton
            accessibilityLabel={t("common.back")}
            fallbackBackground={fallbackBackground}
            liquidGlassAvailable={liquidGlassAvailable}
            onPress={goBack}
          >
            <ArrowLeft color={iconColor} size={24} strokeWidth={2} style={MIRROR_IN_RTL} />
          </ChatGlassIconButton>
        )}

        <View className="flex-1" />

        <View className="flex-1" />
        {deleteButton ?? trailingButtons}
        {/* The name is centered between Back and More. */}
        <View
          className="absolute inset-y-0 flex-row items-center justify-center"
          pointerEvents="box-none"
          style={{ left: insets.left + 16 + BAR_BUTTON_SIZE + 8, right: insets.right + 16 + BAR_BUTTON_SIZE + 8 }}
        >
          {titlePill}
        </View>
      </View>
      <SheetScrollEdgeEffect
        surface="sheet"
        style={{ height: topInset + 82, left: 0, position: "absolute", right: 0, top: 0, zIndex: 10 }}
      />
    </>
  );
});
