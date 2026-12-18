import { type ChannelSummary, canAdministerServer, type SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { GlassView } from "expo-glass-effect";
import { type Href, router, Stack, useIsFocused } from "expo-router";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import EllipsisVertical from "lucide-react-native/icons/ellipsis-vertical";
import Layers3 from "lucide-react-native/icons/layers";
import MessagesSquare from "lucide-react-native/icons/messages-square";
import PanelLeft from "lucide-react-native/icons/panel-left";
import WifiOff from "lucide-react-native/icons/wifi-off";
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type FlatList, Pressable, StyleSheet, View, type ViewInstance, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { CROWD_TOP } from "@/features/agents/components/agent-crowd";
import {
  type AgentListRevealState,
  AgentListRowReveal,
  useAgentListReveal,
} from "@/features/agents/components/agent-list-reveal";
import { AgentListRow } from "@/features/agents/components/agent-list-row";
import { useAgentPinTransition } from "@/features/agents/components/agent-pin-transition";
import { useSettle } from "@/features/agents/components/agent-settle";
import { AgentUnreadGroupHeader } from "@/features/agents/components/agent-wait-badge";
import {
  ChatDragProvider,
  type ChatDragScreen,
  sectionDragKey,
  useChatDropTarget,
} from "@/features/agents/components/chat-drag";
import { ChatListDivider } from "@/features/agents/components/chat-list-divider";
import { ChatListRail } from "@/features/agents/components/chat-list-rail";
import { EmptyAgentsScene, type WelcomeHandOff } from "@/features/agents/components/empty-agents-scene";
import {
  HOME_CARD_RADIUS,
  HomeCardBackdrop,
  HomeCardRow,
  HomeCardTop,
  useHomeCard,
} from "@/features/agents/components/home-backdrop-card";
import { PinnedAgentsGrid } from "@/features/agents/components/pinned-agents-grid";
import { SidebarSectionHeader } from "@/features/agents/components/sidebar-section-header";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import {
  AppUpdateBlock,
  AppUpdateSpacer,
  useAppUpdateHeader,
} from "@/features/app-update/components/app-update-header";
import { useAppUpdate } from "@/features/app-update/model/app-update";
import { mobileUserName } from "@/features/auth/api/mobile-user-name";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { ChannelListRow } from "@/features/channels/components/channel-list";
import { useChannels } from "@/features/channels/components/use-channels";
import {
  CalmGroupLabel,
  CalmHiddenLink,
  CalmUnreadPill,
  useCalmUnread,
} from "@/features/design-preview/components/calm-home";
import { usePreviewColors } from "@/features/design-preview/components/preview-parts";
import { CalmRowsContext, useCalmLook, useCalmLookStore } from "@/features/design-preview/model/calm-look";
import { previewSize } from "@/features/design-preview/model/preview-tokens";
import { OnboardingFlow } from "@/features/onboarding/components/onboarding-flow";
import { useHomeOnboarding } from "@/features/onboarding/context/home-onboarding-context";
import { useRatingAskGate } from "@/features/rating-ask/model/use-rating-ask-gate";
import {
  HOME_SEARCH_HEIGHT,
  HomeSearchBar,
  HomeSearchList,
  HomeSearchResults,
  useHomeSearch,
} from "@/features/search/components/home-search";
import { setHomeSearchUnavailable } from "@/features/search/model/home-search-request";
import { AllMachinesList, useAllMachinesShown } from "@/features/servers/components/all-machines";
import { useAppDrawer } from "@/features/servers/components/app-drawer-context";
import { PlanLimitsHeaderButton } from "@/features/servers/components/plan-limits-header-button";
import { loadAllMachines, useAllMachines } from "@/features/servers/model/all-machines";
import { usePlanLimits } from "@/features/servers/model/plan-limits";
import { snoozeKey, toggleChatGroup, useChatListView } from "@/features/settings/model/chat-list-view";
import { saveChatOrderPreference, useChatOrderPreference } from "@/features/settings/model/chat-order";
import { ConnectionHeaderStatus } from "@/features/workspace/components/connection-header-status";
import { useWaitingAgentIds, useWorkingAgentIds } from "@/features/workspace/components/use-agent-activity";
import { useHomeThreadState } from "@/features/workspace/components/use-home-thread-state";
import { useUnreadAgentIds, useUnreadCounts } from "@/features/workspace/components/use-live-workspace";
import {
  type MobileAgent,
  type MobileWorkspaceActions,
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { canAddChatPin } from "@/features/workspace/model/agent-pins";
import type { DropChange } from "@/features/workspace/model/chat-drag";
import { showsOnline } from "@/features/workspace/model/server-status";
import {
  isMobileGroupHeading,
  MOBILE_CHAT_ORDERS,
  type MobileChatOrder,
  type MobileLane,
  type MobileSidebarItem,
  mobileChatOrderSortsSections,
  mobileLaneItems,
  mobileSidebarItemKey,
  mobileSidebarItems,
  mobileUnreadItems,
  mobileWaitingItems,
} from "@/features/workspace/model/sidebar-layout";
import { useEffectiveSnoozes, useSettledMainChats } from "@/features/workspace/model/thread-settlement";
import { SplitPaneLayers, useSplitLayout } from "@/shared/components/adaptive-split";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { useAppLoadingOverlay, useScreenLoadingLabel } from "@/shared/components/app-loading-overlay";
import { LargeTitle, LargeTitleBar, useLargeTitleScroll } from "@/shared/components/large-title";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { useChromeGlass } from "@/shared/lib/chrome-glass";
import { haptics } from "@/shared/lib/haptics";
import { BAR_BUTTON_SIZE, NATIVE_BAR_HEIGHT, useBarTop } from "@/shared/lib/native-bar";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { currentText, useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";
import { useMinuteClock } from "@/shared/lib/use-minute-clock";

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const ONBOARDING_EXIT = FadeOut.duration(220).easing(EASE_OUT);
const ROW_ENTER = FadeIn.duration(180).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
const LIST_REFLOW = LinearTransition.duration(240).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
/** The move of the card top to the header of a new server. */
const CARD_MOVE = { duration: 240, easing: EASE_OUT, reduceMotion: ReduceMotion.Never };
// A row is about 80 pt high. The list keeps a few screens of rows mounted instead of the default 21,
// so a server with many agents does not keep a swipe handler and a menu for each one. While the
// finger moves, a new row is only a picture and text, and the list fills about two screens per batch.
const LIST_WINDOW_SIZE = 7;
const LIST_BATCH = 10;
const LIST_SCROLL_BATCH = 24;
const LIST_SCROLL_IDLE = 180;

/** A chat row: an agent, or a channel with its server and the agents of that server. */
interface ChatRowTarget {
  agent?: MobileAgent;
  channel?: ChannelSummary;
  serverId?: string;
  channelAgents?: ReadonlyMap<string, MobileAgent>;
}

/**
 * A list row that a closed folder folds to no height. The list keeps the cell, and the height changes
 * on the UI thread.
 */
const LANE_TITLES = {
  waiting: "mobile.agent.list.waiting.title",
  working: "mobile.agent.list.working.title",
  snoozed: "mobile.agent.list.snoozed.title",
  done: "mobile.agent.list.done.title",
} as const;

function CollapsingRow({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const [initiallyExpanded] = useState(!collapsed);
  const [contentMounted, setContentMounted] = useState(!collapsed);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  // An expanded row at rest lays out in the flow with no animated height. A later render then
  // cannot put back a first-render height of 0 when the animated value has not reached React.
  const [settled, setSettled] = useState(!collapsed);
  const height = useSharedValue(0);
  useLayoutEffect(() => {
    if (!collapsed) setContentMounted(true);
    else setSettled(false);
    if (measuredHeight === null) return;
    let active = true;
    const releaseContent = () => {
      if (active) setContentMounted(false);
    };
    const settle = () => {
      if (active) setSettled(true);
    };
    height.set(
      withTiming(
        collapsed ? 0 : measuredHeight,
        {
          duration: 240,
          easing: EASE_OUT,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (!finished) return;
          scheduleOnRN(collapsed ? releaseContent : settle);
        },
      ),
    );
    return () => {
      active = false;
      cancelAnimation(height);
    };
  }, [collapsed, height, measuredHeight]);
  const bodyStyle = useAnimatedStyle(() => ({
    height: measuredHeight === null && initiallyExpanded ? undefined : height.get(),
    overflow: "hidden",
  }));
  // Derive the fade from the same height, so a reversed toggle cannot leave
  // opacity and the accordion at different points in their transitions.
  const contentStyle = useAnimatedStyle(() => ({
    opacity:
      measuredHeight !== null && measuredHeight > 0
        ? Math.min(1, Math.max(0, height.get() / measuredHeight))
        : initiallyExpanded
          ? 1
          : 0,
  }));

  const resting = !collapsed && (settled || (measuredHeight === null && initiallyExpanded));

  return (
    <Animated.View
      style={resting ? undefined : bodyStyle}
      pointerEvents={collapsed ? "none" : "auto"}
      accessibilityElementsHidden={collapsed}
      importantForAccessibility={collapsed ? "no-hide-descendants" : "auto"}
    >
      {contentMounted ? (
        <Animated.View
          style={resting ? undefined : [{ position: "absolute", top: 0, left: 0, right: 0 }, contentStyle]}
          onLayout={({ nativeEvent }) => {
            const nextHeight = nativeEvent.layout.height;
            // At rest the row takes its own height, so a collapse starts from the height it has now.
            if (resting) height.set(nextHeight);
            setMeasuredHeight(nextHeight);
          }}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const TransitioningChatRow = memo(function TransitioningChatRow({
  agent,
  channel,
  serverId,
  channelAgents,
  index,
  reveal,
  collapsed,
  scrolling,
  holdOpen,
  lane,
  folderName,
  snoozedUntil,
  now,
}: ChatRowTarget & {
  /** The lane of an agent row above the folders. Unset for a folder row. */
  lane?: MobileLane | undefined;
  /** The folder of a lane row. */
  folderName?: string | undefined;
  snoozedUntil?: number | undefined;
  /** The minute clock, for the time a card has worked or a snooze has left. */
  now?: number | undefined;
  index: number;
  reveal: AgentListRevealState;
  collapsed: boolean;
  scrolling: boolean;
  /** The opening fade stays off after the first scroll, so a stop does not hide the rows again. */
  holdOpen: boolean;
}) {
  const { transition } = useAgentPinTransition();
  const chatId = agent?.id ?? channel?.id;
  const isTarget = transition !== null && transition.chatId === chatId && transition.target === "row";
  return (
    <CollapsingRow collapsed={collapsed}>
      <Animated.View collapsable={false} entering={isTarget ? ROW_ENTER : undefined}>
        <AgentListRowReveal index={index} reveal={reveal} skip={isTarget || holdOpen}>
          {agent ? (
            <AgentListRow
              agent={agent}
              leftInset={15}
              rightInset={24}
              scrolling={scrolling}
              index={index}
              lane={lane}
              folderName={folderName}
              snoozedUntil={snoozedUntil}
              now={now}
              liveThreads
            />
          ) : channel && serverId && channelAgents ? (
            <ChannelListRow
              channel={channel}
              serverId={serverId}
              agents={channelAgents}
              leftInset={15}
              rightInset={24}
              scrolling={scrolling}
              index={index}
            />
          ) : null}
        </AgentListRowReveal>
      </Animated.View>
    </CollapsingRow>
  );
});

/** A section header, which takes a dropped chat into its section. */
function SectionDropTarget({ sectionId, children }: { sectionId: string; children: ReactNode }) {
  const ref = useChatDropTarget(sectionDragKey(sectionId));
  return (
    <View ref={ref} collapsable={false}>
      {children}
    </View>
  );
}

/** Saves a drop: the new pins at once, then the move in the layout of the host. */
function applyChatDrop(workspace: MobileWorkspaceActions, serverId: string, change: DropChange) {
  if (change.pins && !workspace.setChatPins(serverId, change.pins)) return;
  if (!change.move) return;
  workspace.moveSidebarChat(serverId, change.move).catch((error: unknown) => {
    void haptics.notification("error");
    const text = currentText();
    showFailureAlert(
      error,
      "turn",
      text.t("mobile.agent.section.moveFailed"),
      text.errorMessage(error, text.t("mobile.agent.section.tryAgain")),
    );
  });
}

/** The name of each chat order in the chat options menu. */
const CHAT_ORDER_LABEL = {
  manual: "mobile.agent.home.sort.manual",
  recent: "mobile.agent.home.sort.recent",
  "unread-group": "mobile.agent.home.sort.unreadGroup",
  "unread-first": "mobile.agent.home.sort.unreadFirst",
} as const satisfies Record<MobileChatOrder, MobileTextKey>;

/** Saves the order on this phone. A failed write keeps the order until the app restarts. */
function changeChatOrder(order: MobileChatOrder): void {
  if (order === useChatOrderPreference.getState().order) return;
  void haptics.selection();
  void saveChatOrderPreference(order).catch(() => undefined);
}

const NO_CHAT_IDS: ReadonlySet<string> = new Set();

const HEADER_RIPPLE = { borderless: true, radius: 20 } as const;
/**
 * The bar that the chat list pane draws has the height of the native bar of the screens beside it, so
 * the buttons of the two columns line up. Its iOS buttons have the 48 pt glass of the chat header.
 */
const PANE_BAR_HEIGHT = NATIVE_BAR_HEIGHT;

/**
 * The glass behind a header button that the screen draws. Android has the plain fill of the search field.
 * On iOS, the chat list pane draws its own bar, so its buttons take Liquid Glass as the native bar does.
 */
function HeaderGlass({
  glass,
  capsule = false,
  children,
}: {
  glass: ViewStyle;
  capsule?: boolean;
  children: ReactNode;
}) {
  const liquidGlass = useLiquidGlass();
  if (isAndroid) {
    return (
      <View className="size-10 items-center justify-center overflow-hidden rounded-full" style={glass}>
        {children}
      </View>
    );
  }
  return (
    <GlassView
      glassEffectStyle={liquidGlass ? "regular" : "none"}
      style={{
        alignItems: "center",
        backgroundColor: liquidGlass ? "transparent" : glass.backgroundColor,
        borderCurve: "continuous",
        borderRadius: BAR_BUTTON_SIZE / 2,
        height: BAR_BUTTON_SIZE,
        justifyContent: "center",
        minWidth: BAR_BUTTON_SIZE,
        overflow: "hidden",
        paddingHorizontal: capsule ? 4 : 0,
      }}
    >
      {children}
    </GlassView>
  );
}

function HeaderIconButton({
  accessibilityLabel,
  glass,
  children,
  onPress,
}: {
  accessibilityLabel: string;
  glass: ViewStyle;
  children: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      // A Material tonal icon button: a 40 dp filled circle and ripple in a 48 dp target.
      android_ripple={HEADER_RIPPLE}
      className="size-12 items-center justify-center rounded-full"
      style={({ pressed }) => (isIOS && pressed ? { opacity: 0.6 } : undefined)}
      onPress={onPress}
    >
      <HeaderGlass glass={glass}>{children}</HeaderGlass>
    </Pressable>
  );
}

function openFromMenu(href: Href): void {
  void haptics.impact("soft");
  router.push(href);
}

/**
 * Home: the chat list of the selected server. On a narrow window it is the first screen of the stack,
 * under the native bar. On a wide window it is the pane beside the detail column and draws its own
 * bar, since the native bar belongs to the screens of the stack.
 */
export function ConnectedScreen({ variant = "screen" }: { variant?: "screen" | "pane" }) {
  const pane = variant === "pane";
  const { t, sourceText } = useText();
  // The calm look is the only look, also in the pane of a wide window.
  const calm = useCalmLook();
  const calmReady = useCalmLookStore((state) => state.ready);
  // All machines: one list of the agents of every server, as on the desktop.
  const allMachines = useAllMachinesShown();
  const allMachinesReady = useAllMachines((state) => state.ready);
  useEffect(() => {
    void loadAllMachines();
  }, []);
  const calmColors = usePreviewColors();
  // The calm look shows the user's photo, or initials, in the profile button.
  const { session } = useMobileSession();
  const profileName = session ? mobileUserName(session.user) : "";
  const profilePhoto = session?.user.avatarUrl ? new URL(session.user.avatarUrl, session.apiUrl).toString() : null;
  const { isLoaderPresent } = useAppLoadingOverlay();
  const { openDrawer } = useAppDrawer();
  const workspace = useMobileWorkspaceReader();
  const sidebarByServer = useMobileWorkspaceSelector((current) => current.sidebarByServer);
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const activeAgents = useMobileWorkspaceSelector((current) => current.activeAgents);
  const activeServer = useMobileWorkspaceSelector((current) => current.activeServer);
  const hiddenAgents = useMobileWorkspaceSelector((current) => current.hiddenAgents);
  const markAllRead = useMobileWorkspaceSelector((current) => current.markAllRead);
  const pinnedAgentIds = useMobileWorkspaceSelector((current) => current.pinnedAgentIds);
  const pinnedChannelIds = useMobileWorkspaceSelector((current) => current.pinnedChannelIds);
  const hiddenChannelIds = useMobileWorkspaceSelector((current) => current.hiddenChannelIds);
  const serverDirectoryError = useMobileWorkspaceSelector((current) => current.serverDirectoryError);
  const serverDirectoryState = useMobileWorkspaceSelector((current) => current.serverDirectoryState);
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const collapsedSectionIds = useMobileWorkspaceSelector((current) => current.collapsedSectionIds);
  const channels = useChannels(activeServer.id);
  // "Join a shared channel": a server of this person, owner or admin, that links channels to rooms.
  const canJoinShared = useMobileWorkspaceSelector((current) =>
    current.servers.some((server) => canAdministerServer(server.role) && current.canBridgeChannels(server.id)),
  );
  const channelAgents = useMemo(
    () => new Map(agents.filter((agent) => agent.serverId === activeServer.id).map((agent) => [agent.id, agent])),
    [agents, activeServer.id],
  );
  const [foreground, muted] = useThemeColor(["foreground", "muted"]);
  // The Android header buttons have the glass of the search field.
  const buttonGlass = useChromeGlass({ shadow: isIOS });
  const barBlurTarget = useRef<ViewInstance>(null);
  const iconColor = String(foreground);
  const mutedColor = String(muted);
  const hasSelectedServer = servers.some((server) => server.id === activeServer.id);
  const planLimits = usePlanLimits(activeServer.id);
  const showsPlanLimits = hasSelectedServer && planLimits.rows.length > 0;
  // A server that the phone shows from its cache has its list at once, while it connects.
  const showLoader =
    (serverDirectoryState === "loading" && servers.length === 0) ||
    (hasSelectedServer && activeServer.initialConnectionPending && channelAgents.size === 0);
  // The list comes in as the loader starts to roll up, so the two overlap instead of waiting in turn.
  // The list also waits for the saved chat order, so that it does not show in one order and then move.
  const chatOrderReady = useChatOrderPreference((state) => state.ready);
  const listReady = !showLoader && !isLoaderPresent && chatOrderReady && calmReady && allMachinesReady;
  // A new account gets the first-run flow in place of the empty home. The flow shows its own
  // connection state, so the loader does not cover it.
  const onboarding = useHomeOnboarding();
  const onboardingReady = onboarding.active && !isLoaderPresent;
  // Skipped on its welcome, the flow fades off the empty home, which has the welcome's layout. The
  // home reads where the welcome's main action stood when it comes in; later visits do not.
  const [welcomeHandOff, setWelcomeHandOff] = useState<WelcomeHandOff | null>(null);
  useEffect(() => {
    if (welcomeHandOff) setWelcomeHandOff(null);
  }, [welcomeHandOff]);
  // The header actions belong to the list. While the loader shows they have nothing to act on, so
  // they come in with the list. The header itself stays, so its height does not change.
  const headerActions = listReady && !onboarding.active;
  // Connecting to a server continues while the user reads a chat, so the label only
  // belongs to this screen while it is the route on top.
  useScreenLoadingLabel(
    "/connected",
    showLoader && !onboarding.active
      ? t(hasSelectedServer ? "mobile.agent.home.connecting" : "mobile.agent.home.loadingServers")
      : null,
  );
  const pinnedAgents = useMemo(() => {
    const byId = new Map(activeAgents.map((agent) => [agent.id, agent]));
    return pinnedAgentIds.flatMap((agentId) => byId.get(agentId) ?? []);
  }, [activeAgents, pinnedAgentIds]);
  // A deleted channel is archived on the host; the list and the pins leave it out.
  const openChannels = useMemo(
    () => channels.channels.filter((channel) => !channel.archived && !hiddenChannelIds.includes(channel.id)),
    [channels.channels, hiddenChannelIds],
  );
  // In the order of the pins, which a drag changes.
  const pinnedChannels = useMemo(() => {
    const byId = new Map(openChannels.map((channel) => [channel.id, channel]));
    return pinnedChannelIds.flatMap((channelId) => byId.get(channelId) ?? []);
  }, [openChannels, pinnedChannelIds]);
  const hasHiddenChats =
    hiddenAgents.length > 0 ||
    channels.channels.some((channel) => !channel.archived && hiddenChannelIds.includes(channel.id));
  const hasPins = pinnedAgents.length + pinnedChannels.length > 0;
  const hiddenChatCount =
    hiddenAgents.length +
    channels.channels.filter((channel) => !channel.archived && hiddenChannelIds.includes(channel.id)).length;
  // As Hidden chats, the menu offers Deleted channels only when the server has one to restore or read.
  const hasDeletedChannels = channels.supported && channels.channels.some((channel) => channel.archived);
  const unreadAgentIds = useUnreadAgentIds();
  const hasUnread = useMemo(() => {
    const unread = new Set(unreadAgentIds);
    return (
      channels.channels.some((channel) => channel.unreadCount > 0) ||
      agents.some((agent) => agent.serverId === activeServer.id && unread.has(agent.id))
    );
  }, [agents, activeServer.id, unreadAgentIds, channels.channels]);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const activeServerOnline = showsOnline(activeServer);
  const canMarkAllRead = hasUnread && !markingAllRead && activeServerOnline;
  const markAllChatsRead = () => {
    if (!canMarkAllRead) return;
    void haptics.impact("soft");
    setMarkingAllRead(true);
    void markAllRead()
      .catch((error: unknown) =>
        showFailureAlert(
          error,
          "settings",
          currentText().t("mobile.workspace.alert.markAllReadTitle"),
          currentText().t("mobile.workspace.alert.markAllReadBody"),
        ),
      )
      .finally(() => setMarkingAllRead(false));
  };
  // The calm look always has a main agent, the big face at the top of home: the first pinned agent, else
  // the agent named Pokebot, else the first agent. Pinning another agent first makes it the main one.
  const heroAgent = useMemo(() => {
    if (!calm) return null;
    return (
      pinnedAgents[0] ??
      activeAgents.find((agent) => agent.name.trim().toLowerCase() === "pokebot") ??
      activeAgents[0] ??
      null
    );
  }, [calm, pinnedAgents, activeAgents]);
  const unpinnedAgents = useMemo(() => {
    const pinned = new Set(pinnedAgentIds);
    // The main agent of the calm look is not repeated as a row.
    return activeAgents.filter((agent) => !pinned.has(agent.id) && agent.id !== heroAgent?.id);
  }, [activeAgents, pinnedAgentIds, heroAgent]);
  const sidebar = sidebarByServer[activeServer.id];
  // A waiting agent shows in "Needs you" and in its section. A pinned agent stays in its tile, which shows the same badge.
  const waitingAgentIds = useWaitingAgentIds();
  // As on the desktop, an agent at work also shows in "Working", and an agent that finished with a reply
  // the user did not read also shows in "Done".
  const workingAgentIds = useWorkingAgentIds();
  // Loads the read marks of the agents' side threads for their badges. As on the desktop, an unread
  // reply in a side thread also puts its agent in "Done", but adds no number to the count of a folder.
  const activeAgentIds = useMemo(() => activeAgents.map((agent) => agent.id), [activeAgents]);
  const threadUnread = useHomeThreadState(activeServer.id, activeAgentIds);
  const unreadAgentIdSet = useMemo(
    () => new Set([...unreadAgentIds, ...threadUnread.keys()]),
    [unreadAgentIds, threadUnread],
  );
  // This phone's own choice. "Recent activity" sorts each section by last activity with unread chats
  // on top. "Unread in a group" takes the unread channels out of their sections, under the lanes;
  // "Unread first in folders" puts them first in each section. None of them changes the layout.
  const chatOrder = useChatOrderPreference((state) => state.order);
  // The manual order does not read the unread state, so a read does not build the list again.
  const unreadChatIds = useMemo(
    () =>
      chatOrder === "manual"
        ? NO_CHAT_IDS
        : new Set<string>([
            ...unreadAgentIds,
            ...openChannels.filter((channel) => channel.unreadCount > 0).map((channel) => channel.id),
          ]),
    [chatOrder, unreadAgentIds, openChannels],
  );
  // The snoozed agents: this phone's own choice, as on the desktop.
  // On a host with `thread-settlement-v1`, the host's snoozes, the same on every device of the user.
  const snoozes = useEffectiveSnoozes(useChatListView((state) => state.snoozes));
  const settledMainChats = useSettledMainChats();
  const collapsedGroups = useChatListView((state) => state.collapsedGroups);
  const settle = useSettle();
  const snoozeNow = useMinuteClock();
  const [dragging, setDragging] = useState(false);
  // As on the desktop, an order other than manual holds still during a drag: a reply then does not move the rows
  // under the finger. The list takes the new order when the drag ends.
  const heldItems = useRef<MobileSidebarItem[] | null>(null);
  const allItems = useMemo(() => {
    if (dragging && chatOrder !== "manual" && heldItems.current) return heldItems.current;
    const layout = sidebar?.layout ?? null;
    // The lanes on top are a view of the agents by state. The folders below always hold every chat, so
    // they do not move when an agent starts, waits or finishes.
    const laneAgents = unpinnedAgents.filter((agent) => !waitingAgentIds.has(agent.id));
    const snoozeEnd = (agent: MobileAgent) => snoozes[snoozeKey(agent.serverId, agent.id)] ?? 0;
    const workingAgents = laneAgents.filter((agent) => workingAgentIds.has(agent.id));
    // As on the desktop, a working agent stays in "Working"; the snooze that ends first is first.
    const snoozedAgents = laneAgents
      .filter((agent) => !workingAgentIds.has(agent.id) && snoozeEnd(agent) > snoozeNow)
      .sort((a, b) => snoozeEnd(a) - snoozeEnd(b));
    const snoozedIds = new Set(snoozedAgents.map((agent) => agent.id));
    // A main chat that the host settled, on any device, leaves "Done"; an unread side thread keeps the agent there.
    const doneAgents = laneAgents.filter(
      (agent) =>
        !workingAgentIds.has(agent.id) &&
        !snoozedIds.has(agent.id) &&
        unreadAgentIdSet.has(agent.id) &&
        !(settledMainChats.has(snoozeKey(agent.serverId, agent.id)) && !threadUnread.has(agent.id)),
    );
    const listedChannels = openChannels.filter((channel) => !pinnedChannelIds.includes(channel.id));
    // Only channels go to "Unread": an unread agent is in a lane already.
    const groupedChannels =
      chatOrder === "unread-group" ? listedChannels.filter((channel) => unreadChatIds.has(channel.id)) : [];
    const groups = [
      ...mobileWaitingItems(
        layout,
        unpinnedAgents.filter((agent) => waitingAgentIds.has(agent.id)),
      ),
      ...mobileLaneItems("working", layout, workingAgents),
      ...mobileLaneItems("snoozed", layout, snoozedAgents),
      ...mobileLaneItems("done", layout, doneAgents),
      ...mobileUnreadItems(layout, groupedChannels),
    ];
    const folders = mobileSidebarItems(layout, unpinnedAgents, listedChannels, undefined, t, {
      recent: chatOrder === "recent",
      unreadFirst: chatOrder === "recent" || chatOrder === "unread-first" ? unreadChatIds : null,
      aside: new Set(groupedChannels.map((channel) => channel.id)),
    });
    const below: MobileSidebarItem[] = [
      // With no layout, no folder header separates the chats from the last group above them.
      ...(!layout && groups.length > 0 && folders.length > 0
        ? [{ kind: "chats" as const, id: "chats", count: folders.length }]
        : []),
      ...folders,
    ];
    const next: MobileSidebarItem[] = [
      ...groups,
      ...(groups.length > 0 && below.length > 0 ? [{ kind: "divider" as const, id: "lanes-folders" }] : []),
      ...below,
    ];
    heldItems.current = next;
    return next;
  }, [
    sidebar?.layout,
    unpinnedAgents,
    waitingAgentIds,
    workingAgentIds,
    unreadAgentIdSet,
    settledMainChats,
    threadUnread,
    openChannels,
    pinnedChannelIds,
    chatOrder,
    unreadChatIds,
    dragging,
    snoozes,
    snoozeNow,
    t,
  ]);
  // A closed group keeps its heading and its count, and gives up its rows.
  const items = useMemo(
    () => allItems.filter((item) => !(item.kind === "agent" && item.lane && collapsedGroups.includes(item.lane))),
    [allItems, collapsedGroups],
  );
  // The calm look shows the number of chats beside each folder name: the chats right under it.
  const sectionChatCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let current: string | null = null;
    for (const item of items) {
      if (item.kind === "section") current = item.id;
      else if (isMobileGroupHeading(item)) current = null;
      else if (item.kind !== "divider" && current) counts.set(current, (counts.get(current) ?? 0) + 1);
    }
    return counts;
  }, [items]);
  const visibleSectionIds = useMemo(
    () => items.filter((item) => item.kind === "section").map((item) => item.id),
    [items],
  );
  const insets = useSafeAreaInsets();
  const barTop = useBarTop();
  const focused = useIsFocused();
  // With a backdrop, the list is a card under the pinned agents.
  const homeCard = useHomeCard();
  const cardBackground = String(useThemeColor("background"));
  /** The height of the band at rest: the list header (the title, the pinned agents and the card top). */
  const [stageHeight, setStageHeight] = useState(0);
  // The backdrop draws the card top at `cardEdge`. After a change of server it moves there from the
  // header of the last server. Until it arrives, the card top and the rows of the list are clear, so
  // the moving card top shows through them; then they are opaque again for the scroll. Both values
  // change on the UI thread, so the list does not render again for them.
  const cardEdge = useSharedValue(-1);
  /** The server whose card is in place. Its rows and card top are opaque. */
  const cardServer = useSharedValue("");
  const scroll = useLargeTitleScroll(pane ? { headerHeight: barTop + PANE_BAR_HEIGHT } : undefined);
  const { headerHeight } = scroll;
  const search = useHomeSearch();
  // Search has no bar: the list and the results move up by the bar's height as it opens.
  const searchBarOffset = Math.max(0, headerHeight - insets.top);
  // A new server shows a new list at its top, which sends no scroll event.
  const listServerId = activeServer.id;
  useEffect(() => {
    if (listServerId) scroll.scrolled.set(0);
  }, [listServerId, scroll.scrolled]);
  // With nothing in the list, the scene replaces it. In a list, the native header and safe-area
  // insets add to a content container that already fills the screen, so iOS would scroll it.
  // Pins and a sidebar error still need the list header, so they keep the scene in the list.
  const showAgentsScene =
    !allMachines &&
    hasSelectedServer &&
    activeServerOnline &&
    activeAgents.length === 0 &&
    items.length === 0 &&
    !hasPins &&
    !sidebar?.error;
  const addAgent = () => {
    void haptics.impact("soft");
    router.push("/add-agent");
  };
  const sceneShows = listReady && showAgentsScene;
  // The same condition as the connection state in the bar.
  const statusShows = hasSelectedServer && !activeServer.initialConnectionPending && !activeServerOnline;
  // The empty scene has its own main action where the field would be.
  const searchShows = listReady && hasSelectedServer && !onboarding.active && !sceneShows;
  // An app update drops the lilac block to a header above the list, where the search field shows.
  const appUpdate = useAppUpdate();
  const updateHeader = useAppUpdateHeader(searchShows ? appUpdate : null);
  // The rating ask waits for a home with nothing over its list.
  // A pane stays focused while a chat or a sheet is open beside it, so only the home screen asks.
  // Open search also keeps the ask away, so it never covers the field and the keyboard.
  useRatingAskGate(!pane && searchShows && !search.open && !updateHeader.shown);
  const { open: searchOpen, closeSearch } = search;
  useEffect(() => {
    if (!searchShows && searchOpen) closeSearch();
  }, [searchShows, searchOpen, closeSearch]);
  // A quick action waits while the list loads. A ready home without the field drops it, also while
  // What's new hides the field. When home leaves, a request waits again for the next home.
  const updateExpanded = updateHeader.expanded;
  useEffect(() => {
    setHomeSearchUnavailable(listReady && (!searchShows || updateExpanded));
    return () => setHomeSearchUnavailable(false);
  }, [listReady, searchShows, updateExpanded]);
  const finishGate = onboarding.finish;
  const finishOnboarding = useCallback(
    (welcome?: WelcomeHandOff) => {
      setWelcomeHandOff(welcome ?? null);
      finishGate();
    },
    [finishGate],
  );
  const listReveal = useAgentListReveal(listReady, activeServer.id);
  const cardMotionOff = listReveal.reducedMotion;
  const layoutStage = useCallback(
    (height: number) => {
      const edge = height - HOME_CARD_RADIUS;
      const serverId = activeServer.id;
      if (cardServer.get() === serverId || cardEdge.get() < 0 || cardMotionOff) {
        cancelAnimation(cardEdge);
        cardEdge.set(edge);
        cardServer.set(serverId);
        setStageHeight(height);
        return;
      }
      // The band keeps the taller of the two heights while the card top moves.
      setStageHeight((current) => Math.max(current, height));
      cardEdge.set(
        withTiming(edge, CARD_MOVE, (finished) => {
          if (!finished) return;
          cardServer.set(serverId);
          scheduleOnRN(setStageHeight, height);
        }),
      );
    },
    [activeServer.id, cardEdge, cardMotionOff, cardServer],
  );
  // Collapse keeps stable list cells and changes their heights on the UI thread.
  // Enable cell reflow again when a host layout update moves agents or sections.
  const [collapseLayout, setCollapseLayout] = useState<SidebarLayoutSnapshot | null>(null);
  // The keys of the rows that a closed folder hides: its chats, and the folders in it with their chats.
  // A lane row of the same agent has another key, so it stays.
  const collapsedRowIds = useMemo(() => {
    const ids = new Set<string>();
    let sectionCollapsed = false;
    for (const item of items) {
      if (isMobileGroupHeading(item)) sectionCollapsed = false;
      else if (item.kind === "section") {
        const hidden = item.ancestorIds.some((ancestorId) => collapsedSectionIds.has(ancestorId));
        if (hidden) ids.add(mobileSidebarItemKey(item));
        sectionCollapsed = hidden || collapsedSectionIds.has(item.id);
      } else if (sectionCollapsed) ids.add(mobileSidebarItemKey(item));
    }
    return ids;
  }, [items, collapsedSectionIds]);
  // As on the desktop, a closed folder counts the unread messages in it and in the folders in it.
  // The read state changes on each message, so the counts become a string first: the map, and with it
  // `renderItem`, change only when the count of a closed folder changes.
  const unreadCounts = useUnreadCounts();
  const folderUnreadKey = useMemo(() => {
    if (!collapsedSectionIds.size) return "[]";
    const unread = new Set(unreadAgentIds);
    const counts = new Map<string, number>();
    let folderIds: readonly string[] = [];
    for (const item of items) {
      if (isMobileGroupHeading(item)) folderIds = [];
      else if (item.kind === "section")
        folderIds = [...item.ancestorIds, item.id].filter((id) => collapsedSectionIds.has(id));
      else {
        const count =
          item.kind === "channel"
            ? item.channel.unreadCount
            : unread.has(item.id)
              ? Math.max(1, unreadCounts[item.id] ?? 1)
              : 0;
        if (count > 0) for (const folderId of folderIds) counts.set(folderId, (counts.get(folderId) ?? 0) + count);
      }
    }
    return JSON.stringify([...counts]);
  }, [items, collapsedSectionIds, unreadAgentIds, unreadCounts]);
  const folderUnread = useMemo(() => new Map<string, number>(JSON.parse(folderUnreadKey)), [folderUnreadKey]);
  const sidebarLayout = sidebar?.layout ?? null;
  const serverId = activeServer.id;
  const toggleSection = useCallback(
    (sectionId: string) => {
      setCollapseLayout(sidebarLayout);
      workspace().toggleSectionCollapsed(serverId, sectionId, sidebarLayout?.order ?? []);
    },
    [serverId, sidebarLayout, workspace],
  );
  // Rows are memoized, so a new message for one agent renders only that agent's row.
  // In the reveal, the title is first, then each pinned tile, then the rows.
  const rowOffset = hasPins ? 1 + pinnedAgents.length + pinnedChannels.length : 0;
  // A moving list draws plain rows. The flag stays on through the coast after the finger lifts, then
  // drops so those rows can add their swipe and their menu. After the first scroll, the opening fade
  // stays off: turning it back on would hide rows that the scroll already showed.
  const [scrolling, setScrolling] = useState(false);
  const [openedByScroll, setOpenedByScroll] = useState(false);
  const scrollingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setListMoving = useCallback((moving: boolean) => {
    if (scrollingTimer.current) {
      clearTimeout(scrollingTimer.current);
      scrollingTimer.current = null;
    }
    if (moving) {
      setScrolling(true);
      setOpenedByScroll(true);
      return;
    }
    scrollingTimer.current = setTimeout(() => {
      scrollingTimer.current = null;
      setScrolling(false);
    }, LIST_SCROLL_IDLE);
  }, []);
  useEffect(
    () => () => {
      if (scrollingTimer.current) clearTimeout(scrollingTimer.current);
    },
    [],
  );
  const holdOpen = scrolling || openedByScroll;
  const renderRow = useCallback(
    ({ item, index }: { item: MobileSidebarItem; index: number }) =>
      item.kind === "waiting" || item.kind === "working" || item.kind === "done" || item.kind === "snoozed" ? (
        <AgentListRowReveal index={index + rowOffset} reveal={listReveal} skip={holdOpen}>
          <CalmGroupLabel
            title={t(LANE_TITLES[item.kind])}
            count={item.count}
            collapsed={collapsedGroups.includes(item.kind)}
            onToggle={() => toggleChatGroup(item.kind)}
            action={
              item.kind === "done"
                ? {
                    label: t("mobile.agent.list.settleAll"),
                    // The rows of a closed group are not in `items`, so this reads all of them.
                    onPress: () =>
                      settle(
                        allItems.flatMap((row) => (row.kind === "agent" && row.lane === "done" ? [row.agent] : [])),
                      ),
                  }
                : undefined
            }
          />
        </AgentListRowReveal>
      ) : item.kind === "chats" ? (
        <AgentListRowReveal index={index + rowOffset} reveal={listReveal} skip={holdOpen}>
          <CalmGroupLabel title={t("mobile.workspace.section.agents")} count={item.count} />
        </AgentListRowReveal>
      ) : item.kind === "unread" ? (
        <AgentListRowReveal index={index + rowOffset} reveal={listReveal} skip={holdOpen}>
          {calm ? (
            <CalmGroupLabel title={t("mobile.agent.list.unreadGroup.title")} count={item.count} />
          ) : (
            <AgentUnreadGroupHeader count={item.count} />
          )}
        </AgentListRowReveal>
      ) : item.kind === "divider" ? (
        <AgentListRowReveal index={index + rowOffset} reveal={listReveal} skip={holdOpen}>
          <ChatListDivider />
        </AgentListRowReveal>
      ) : item.kind === "section" ? (
        <CollapsingRow collapsed={collapsedRowIds.has(mobileSidebarItemKey(item))}>
          <AgentListRowReveal index={index + rowOffset} reveal={listReveal} skip={holdOpen}>
            <SectionDropTarget sectionId={item.id}>
              <SidebarSectionHeader
                key={`${activeServer.id}:${item.id}`}
                id={item.id}
                name={item.name}
                title={item.title}
                parentName={item.parentName}
                custom={item.custom}
                empty={item.empty}
                unread={folderUnread.get(item.id) ?? 0}
                visibleSectionIds={visibleSectionIds}
                collapsed={collapsedSectionIds.has(item.id)}
                onToggle={toggleSection}
                count={sectionChatCounts.get(item.id) ?? 0}
              />
            </SectionDropTarget>
          </AgentListRowReveal>
        </CollapsingRow>
      ) : item.kind === "channel" ? (
        <TransitioningChatRow
          channel={item.channel}
          serverId={activeServer.id}
          channelAgents={channelAgents}
          index={index + rowOffset}
          reveal={listReveal}
          collapsed={collapsedRowIds.has(mobileSidebarItemKey(item))}
          scrolling={scrolling}
          holdOpen={holdOpen}
        />
      ) : (
        <TransitioningChatRow
          agent={item.agent}
          lane={item.lane}
          folderName={item.folder}
          snoozedUntil={item.lane === "snoozed" ? snoozes[snoozeKey(item.agent.serverId, item.agent.id)] : undefined}
          now={item.lane === "working" || item.lane === "snoozed" ? snoozeNow : undefined}
          index={index + rowOffset}
          reveal={listReveal}
          collapsed={collapsedRowIds.has(mobileSidebarItemKey(item))}
          scrolling={scrolling}
          holdOpen={holdOpen}
        />
      ),
    [
      allItems,
      collapsedGroups,
      settle,
      activeServer.id,
      calm,
      channelAgents,
      collapsedRowIds,
      collapsedSectionIds,
      folderUnread,
      holdOpen,
      listReveal,
      rowOffset,
      scrolling,
      sectionChatCounts,
      snoozeNow,
      snoozes,
      t,
      toggleSection,
      visibleSectionIds,
    ],
  );
  // In card mode each row is opaque, so the fixed backdrop under the clear list does not show through.
  const renderItem = useCallback(
    (info: { item: MobileSidebarItem; index: number }) => (
      <HomeCardRow
        card={homeCard}
        background={cardBackground}
        serverId={serverId}
        cardServer={cardServer}
        settled={listReveal.finished}
      >
        {renderRow(info)}
      </HomeCardRow>
    ),
    [renderRow, homeCard, cardBackground, serverId, cardServer, listReveal.finished],
  );
  const listRef = useRef<FlatList>(null);
  // The floating "N unread" pill of the calm look, which jumps to the next unread chat out of view.
  const calmUnread = useCalmUnread({ items, collapsedRowIds, unreadAgentIds, listRef });
  /** The scroll of the list while a drag scrolls it. The user cannot scroll during a drag. */
  const dragScroll = useRef({ offset: 0, content: 0, viewport: 0 });
  // iOS insets the content under its native header, so the content rests at minus its height.
  const scrollRest = scroll.ownsInset ? 0 : -headerHeight;
  const pinCount = pinnedAgentIds.length + pinnedChannelIds.length;
  const dragScreen = useMemo<ChatDragScreen>(
    () => ({
      items,
      pins: [
        ...pinnedAgents.map((agent) => ({ kind: "agent" as const, id: agent.id })),
        ...pinnedChannels.map((channel) => ({ kind: "channel" as const, id: channel.id })),
      ],
      collapsedSectionIds,
      // The recent and unread-first orders are not manual, so a drag in the list does not reorder them.
      // Pins still work.
      sections: sidebarLayout !== null && !mobileChatOrderSortsSections(chatOrder),
      canPin: canAddChatPin(pinCount),
      scrollInsets: { top: headerHeight, bottom: insets.bottom + HOME_SEARCH_HEIGHT },
      beginScroll: () => {
        dragScroll.current.offset = scroll.scrolled.get() + scrollRest;
      },
      scrollBy: (delta) => {
        const state = dragScroll.current;
        // The content size has the padding of the list. iOS adds its bottom inset when it insets the list.
        const end = Math.max(scrollRest, state.content - state.viewport + (scroll.ownsInset ? 0 : insets.bottom));
        const offset = Math.min(end, Math.max(scrollRest, state.offset + delta));
        if (Math.abs(offset - state.offset) < 0.5) return false;
        state.offset = offset;
        listRef.current?.scrollToOffset({ offset, animated: false });
        return true;
      },
      onDraggingChange: setDragging,
      onDrop: (_dragged, _target, change) => applyChatDrop(workspace(), serverId, change),
      readPins: () => workspace().readChatPins(serverId),
      // Without manual sections, a drop in the list only unpins: it does not move the chat in the layout.
      layout: () => (mobileChatOrderSortsSections(chatOrder) ? null : sidebarLayout),
    }),
    [
      items,
      pinnedAgents,
      pinnedChannels,
      collapsedSectionIds,
      sidebarLayout,
      chatOrder,
      pinCount,
      headerHeight,
      insets.bottom,
      scroll.scrolled,
      scroll.ownsInset,
      scrollRest,
      serverId,
      workspace,
    ],
  );
  // Add actions come first, then a divider and the actions on existing chats.
  const optionsActions = useMemo<MenuAction[]>(() => {
    const chatActions: MenuAction[] = [
      ...(hasSelectedServer
        ? [
            {
              id: "sort",
              title: t("mobile.agent.home.sort.title"),
              subactions: MOBILE_CHAT_ORDERS.map(
                (order): MenuAction => ({
                  id: `sort:${order}`,
                  title: t(CHAT_ORDER_LABEL[order]),
                  state: order === chatOrder ? "on" : "off",
                }),
              ),
            } satisfies MenuAction,
            {
              id: "mark-all-read",
              title: t("mobile.agent.home.markAllRead"),
              attributes: { disabled: !canMarkAllRead },
            },
          ]
        : []),
      ...(hasHiddenChats ? [{ id: "hidden-chats", title: t("mobile.agent.hidden.title") }] : []),
      ...(hasDeletedChannels ? [{ id: "deleted-chats", title: t("mobile.app.route.deletedChannels") }] : []),
    ];
    return [
      {
        id: "add",
        title: "",
        displayInline: true,
        subactions: [
          { id: "add-agent", title: t("mobile.agent.home.addAgent") },
          ...(sidebar?.layout ? [{ id: "add-section", title: t("mobile.agent.sectionForm.newTitle") }] : []),
          ...(channels.supported ? [{ id: "add-channel", title: t("mobile.agent.home.newChannel") }] : []),
          ...(canJoinShared ? [{ id: "join-shared-channel", title: t("mobile.channel.bridge.joinAction") }] : []),
        ],
      },
      ...(chatActions.length > 0 ? [{ id: "chats", title: "", displayInline: true, subactions: chatActions }] : []),
    ];
  }, [
    hasHiddenChats,
    hasDeletedChannels,
    hasSelectedServer,
    canMarkAllRead,
    channels.supported,
    canJoinShared,
    sidebar?.layout,
    chatOrder,
    t,
  ]);

  const onPressOption = (event: string) => {
    if (event === "add-section") router.push({ pathname: "/section-form", params: { serverId: activeServer.id } });
    if (event === "add-agent") router.push("/add-agent");
    if (event === "add-channel") router.push({ pathname: "/add-channel", params: { serverId: activeServer.id } });
    if (event === "join-shared-channel") router.push("/join-shared-channel");
    if (event === "hidden-chats") router.push("/hidden-chats");
    if (event === "deleted-chats") router.push({ pathname: "/deleted-chats", params: { serverId: activeServer.id } });
    if (event === "mark-all-read") markAllChatsRead();
    const order = MOBILE_CHAT_ORDERS.find((candidate) => event === `sort:${candidate}`);
    if (order) changeChatOrder(order);
  };
  // The bar buttons that the screen draws: the Android header of the screen, and the bar of the pane.
  // In the pane, the status takes the room that the buttons leave: the pane can be 320 pt wide.
  const headerLeading = (
    <View className={pane ? "min-w-0 flex-1 flex-row items-center gap-2" : "flex-row items-center gap-2"}>
      <HeaderIconButton
        accessibilityLabel={t("mobile.agent.home.openServers")}
        glass={buttonGlass}
        onPress={openDrawer}
      >
        <PanelLeft color={iconColor} size={22} strokeWidth={2} style={MIRROR_IN_RTL} />
      </HeaderIconButton>
      <ConnectionHeaderStatus server={hasSelectedServer ? activeServer : undefined} fill={pane} />
    </View>
  );
  const headerTrailing = (
    <View className="shrink-0 flex-row items-center gap-1">
      {showsPlanLimits ? (
        isAndroid ? (
          <PlanLimitsHeaderButton
            serverId={activeServer.id}
            rows={planLimits.rows}
            accounts={planLimits.accounts}
            disabled={!planLimits.online}
            androidGlass={buttonGlass}
          />
        ) : (
          <HeaderGlass glass={buttonGlass} capsule>
            <PlanLimitsHeaderButton
              serverId={activeServer.id}
              rows={planLimits.rows}
              accounts={planLimits.accounts}
              disabled={!planLimits.online}
              androidGlass={buttonGlass}
            />
          </HeaderGlass>
        )
      ) : null}
      <MenuView
        actions={optionsActions}
        onPressAction={(event) => onPressOption(event.nativeEvent.event)}
        style={{ height: 48, width: 48 }}
      >
        <View
          accessibilityLabel={t("mobile.agent.home.chatOptions")}
          accessibilityRole="button"
          accessible
          className="size-12 items-center justify-center"
        >
          <HeaderGlass glass={buttonGlass}>
            {isAndroid ? (
              <EllipsisVertical color={iconColor} size={22} strokeWidth={2} />
            ) : (
              <Ellipsis color={iconColor} size={22} strokeWidth={2} />
            )}
          </HeaderGlass>
        </View>
      </MenuView>
    </View>
  );

  // The pane also has its rail of avatars, which shows when the user drags the pane narrow.
  const railTree = pane ? (
    <ChatListRail
      header={
        <HeaderIconButton
          accessibilityLabel={t("mobile.agent.home.openServers")}
          glass={buttonGlass}
          onPress={openDrawer}
        >
          <PanelLeft color={iconColor} size={22} strokeWidth={2} style={MIRROR_IN_RTL} />
        </HeaderIconButton>
      }
      pinnedAgents={pinnedAgents}
      pinnedChannels={pinnedChannels}
      items={items}
      serverId={activeServer.id}
      channelAgents={channelAgents}
      headerHeight={PANE_BAR_HEIGHT}
    />
  ) : null;

  const listTree = (
    // The rows take the look from here, so the pane of a wide window keeps the current rows.
    <CalmRowsContext.Provider value={calm}>
      <View className="flex-1 bg-background" style={calm ? { backgroundColor: calmColors.background } : undefined}>
        {/* The bar blurs the home content. */}
        <AndroidBlurTarget target={barBlurTarget} surface="canvas">
          {/* The backdrop is fixed under the list, so the scroll moves nothing in it. It draws the card top
              and follows a pull past the top; see `HomeCardBackdrop` before you change it. */}
          {homeCard && !onboarding.active && !sceneShows ? (
            <HomeCardBackdrop
              height={headerHeight + stageHeight}
              top={headerHeight}
              edge={cardEdge}
              scrolled={scroll.scrolled}
              background={cardBackground}
              active={focused}
            />
          ) : null}
          <HomeSearchList search={search} barHeight={searchBarOffset}>
            {onboarding.active ? null : sceneShows ? (
              // The scene has the insets of the welcome, so the characters stand in the same places on
              // both. Its top leaves the transparent header and its blur clear.
              <EmptyAgentsScene
                onAddAgent={addAgent}
                style={{ paddingTop: insets.top + CROWD_TOP, paddingBottom: insets.bottom + 12 }}
                afterWelcome={welcomeHandOff}
              />
            ) : listReady && allMachines ? (
              <AllMachinesList
                header={
                  <View>
                    {calm ? (
                      <>
                        <AppUpdateSpacer header={updateHeader} headerHeight={headerHeight} />
                        <View style={{ height: 12 }} />
                      </>
                    ) : (
                      <LargeTitle
                        scroll={scroll}
                        title={t("mobile.agent.machines.all")}
                        above={<AppUpdateSpacer header={updateHeader} headerHeight={headerHeight} />}
                        accessibilityLabel={t("mobile.agent.machines.all")}
                        onPress={openDrawer}
                      />
                    )}
                  </View>
                }
                ownsInset={scroll.ownsInset}
                onScroll={scroll.onScroll}
                contentTop={scroll.ownsInset ? headerHeight : 0}
                contentBottom={insets.bottom + HOME_SEARCH_HEIGHT + 24}
              />
            ) : listReady ? (
              <ChatDragProvider screen={dragScreen}>
                <Animated.FlatList
                  key={calm ? `${activeServer.id}:calm` : activeServer.id}
                  ref={listRef}
                  scrollEnabled={!dragging}
                  onLayout={(event) => {
                    dragScroll.current.viewport = event.nativeEvent.layout.height;
                    listReveal.onLayout();
                  }}
                  onContentSizeChange={(_width, height) => {
                    dragScroll.current.content = height;
                  }}
                  itemLayoutAnimation={
                    listReveal.finished && sidebar?.layout !== collapseLayout ? LIST_REFLOW : undefined
                  }
                  skipEnteringExitingAnimations
                  removeClippedSubviews={false}
                  // Over a backdrop the list is clear, so the fixed backdrop shows above the card.
                  className={homeCard ? "flex-1" : "flex-1 bg-background"}
                  // The side insets (the iPhone Duo rail, the landscape cutout) go outside the list. With
                  // `always`, iOS would also inset the content by them.
                  style={{
                    marginLeft: insets.left,
                    marginRight: insets.right,
                    ...(calm && !homeCard ? { backgroundColor: calmColors.background } : null),
                  }}
                  alwaysBounceVertical={false}
                  contentContainerClassName={items.length > 0 ? undefined : "grow"}
                  // Without a content inset from iOS (Android, the pane, the vertical bar of iPhone Duo), the
                  // list starts below the bar. The end of the list scrolls clear of the search field.
                  contentContainerStyle={{
                    paddingTop: scroll.ownsInset ? headerHeight : 0,
                    paddingBottom: insets.bottom + HOME_SEARCH_HEIGHT + 24,
                  }}
                  scrollEventThrottle={16}
                  onScroll={scroll.onScroll}
                  // Keep the native header inset even when short content cannot scroll or bounce.
                  contentInsetAdjustmentBehavior={scroll.ownsInset ? "never" : "always"}
                  data={items}
                  keyExtractor={mobileSidebarItemKey}
                  renderItem={renderItem}
                  initialNumToRender={LIST_BATCH}
                  maxToRenderPerBatch={scrolling ? LIST_SCROLL_BATCH : LIST_BATCH}
                  updateCellsBatchingPeriod={scrolling ? 16 : 50}
                  // A drag scrolls the list, and the dragged row must stay mounted for its gesture to go on.
                  windowSize={dragging ? LIST_WINDOW_SIZE * 3 : LIST_WINDOW_SIZE}
                  onScrollBeginDrag={() => setListMoving(true)}
                  onMomentumScrollBegin={() => setListMoving(true)}
                  onScrollEndDrag={() => setListMoving(false)}
                  onMomentumScrollEnd={() => setListMoving(false)}
                  // Only the calm look follows the visible rows, for its unread pill. The list remounts when
                  // the look changes (its key), as FlatList cannot change this callback while mounted.
                  onViewableItemsChanged={calm ? calmUnread.onViewableItemsChanged : undefined}
                  viewabilityConfig={calm ? calmUnread.viewabilityConfig : undefined}
                  onScrollToIndexFailed={calm ? calmUnread.onScrollToIndexFailed : undefined}
                  ListFooterComponent={calm && hasHiddenChats ? <CalmHiddenLink count={hiddenChatCount} /> : undefined}
                  ListHeaderComponent={
                    // Its height places the bottom of the fixed backdrop at the top of the card.
                    <View onLayout={(event) => layoutStage(event.nativeEvent.layout.height)}>
                      <AgentListRowReveal index={0} reveal={listReveal}>
                        {calm ? (
                          // The calm look has no big title: the pinned agents, or the first folder, sit
                          // under the floating buttons, as in the design preview.
                          <>
                            <AppUpdateSpacer header={updateHeader} headerHeight={headerHeight} />
                            <View style={{ height: hasPins || heroAgent ? 30 : 12 }} />
                          </>
                        ) : hasSelectedServer ? (
                          <LargeTitle
                            scroll={scroll}
                            title={activeServer.name}
                            above={<AppUpdateSpacer header={updateHeader} headerHeight={headerHeight} />}
                            accessibilityLabel={t("mobile.agent.home.serverTitle", { name: activeServer.name })}
                            onPress={openDrawer}
                          />
                        ) : null}
                        {sidebar?.error ? (
                          <View className="gap-2 px-4">
                            <Typography.Paragraph className="text-danger-text">
                              {sourceText(sidebar.error)}
                            </Typography.Paragraph>
                            <Button
                              variant="secondary"
                              onPress={() =>
                                void workspace()
                                  .refreshServer(activeServer.id)
                                  .catch(() => undefined)
                              }
                            >
                              <Button.Label>{t("mobile.agent.home.retrySections")}</Button.Label>
                            </Button>
                          </View>
                        ) : null}
                      </AgentListRowReveal>
                      <PinnedAgentsGrid
                        agents={heroAgent ? pinnedAgents.filter((agent) => agent.id !== heroAgent.id) : pinnedAgents}
                        heroAgent={heroAgent}
                        animateLayout={!updateHeader.moving}
                        dropZone={dragging && !hasPins}
                        reveal={listReveal}
                        revealOffset={1}
                      >
                        {pinnedChannels.length > 0
                          ? pinnedChannels.map((channel) => (
                              <ChannelListRow
                                key={channel.id}
                                channel={channel}
                                serverId={activeServer.id}
                                agents={channelAgents}
                                pinned
                              />
                            ))
                          : null}
                      </PinnedAgentsGrid>
                      <HomeCardTop
                        card={homeCard}
                        background={cardBackground}
                        serverId={activeServer.id}
                        cardServer={cardServer}
                        settled={listReveal.finished}
                      />
                    </View>
                  }
                  ListEmptyComponent={
                    serverDirectoryState === "error" && servers.length === 0 ? (
                      <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
                        <View className="size-16 items-center justify-center rounded-3xl bg-control">
                          <WifiOff color={mutedColor} size={28} strokeWidth={1.6} />
                        </View>
                        <View className="items-center gap-1.5">
                          <Typography.Heading type="h4">{t("mobile.agent.home.serversFailed")}</Typography.Heading>
                          <Typography.Paragraph align="center" className="text-text-secondary">
                            {serverDirectoryError
                              ? sourceText(serverDirectoryError)
                              : t("mobile.agent.home.serversFailedBody")}
                          </Typography.Paragraph>
                        </View>
                        <Button
                          size="md"
                          variant="secondary"
                          onPress={() =>
                            void workspace()
                              .refreshServers()
                              .catch(() => undefined)
                          }
                        >
                          <Button.Label>{t("common.tryAgain")}</Button.Label>
                        </Button>
                      </View>
                    ) : servers.length === 0 ? (
                      <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
                        <View className="size-16 items-center justify-center rounded-3xl bg-control">
                          <Layers3 color={mutedColor} size={28} strokeWidth={1.6} />
                        </View>
                        <View className="items-center gap-1.5">
                          <Typography.Heading type="h4">{t("mobile.agent.home.noServers")}</Typography.Heading>
                          <Typography.Paragraph align="center" className="text-text-secondary">
                            {t("mobile.agent.home.noServersBody")}
                          </Typography.Paragraph>
                        </View>
                        {/* The drawer holds the ways to add a server. Without this, the next step is hidden. */}
                        <Button size="md" variant="secondary" onPress={openDrawer}>
                          <Button.Label>{t("mobile.agent.home.openServers")}</Button.Label>
                        </Button>
                      </View>
                    ) : !hasSelectedServer ? (
                      <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
                        <Typography.Heading type="h4">{t("mobile.agent.home.chooseServer")}</Typography.Heading>
                        <Button size="md" variant="secondary" onPress={openDrawer}>
                          <Button.Label>{t("mobile.agent.home.openServers")}</Button.Label>
                        </Button>
                      </View>
                    ) : activeAgents.length === 0 && !activeServerOnline ? (
                      <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
                        <WifiOff color={mutedColor} size={28} strokeWidth={1.6} />
                        <View className="items-center gap-1.5">
                          <Typography.Heading type="h4">{t("mobile.agent.home.waiting")}</Typography.Heading>
                          <Typography.Paragraph align="center" className="text-text-secondary">
                            {t("mobile.agent.home.waitingBody")}
                          </Typography.Paragraph>
                        </View>
                      </View>
                    ) : activeAgents.length === 0 ? (
                      <EmptyAgentsScene onAddAgent={addAgent} />
                    ) : undefined
                  }
                />
              </ChatDragProvider>
            ) : null}
          </HomeSearchList>
        </AndroidBlurTarget>

        {/* The list scrolls under the transparent header, which gets the blur of the chat header. iOS 27
          shows no native scroll edge effect here. The native top edge is hidden to avoid two effects. */}
        {onboarding.active ? null : (
          <LargeTitleBar
            scroll={scroll}
            title={allMachines ? t("mobile.agent.machines.all") : activeServer.name}
            blurTarget={barBlurTarget}
            // Over the backdrop the Android bar has no blur at rest: it fades in and out with the small title.
            androidSurfaceWithTitle={homeCard}
            // The connection state takes the place of the title in the bar.
            hidden={calm || !searchShows || statusShows || search.open}
          >
            <AppUpdateBlock header={updateHeader} scroll={scroll} hidden={search.open} />
          </LargeTitleBar>
        )}

        {/* The calm look names the open machine, or All machines, in the middle of the bar. */}
        {calm && isIOS && headerActions && !pane && !search.open && !statusShows ? (
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: insets.top, left: 72, right: 72, height: 54, justifyContent: "center" }}
          >
            <Typography
              numberOfLines={1}
              style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: iconColor, textAlign: "center" }}
            >
              {allMachines ? t("mobile.agent.machines.all") : activeServer.name}
            </Typography>
          </View>
        ) : null}

        {/* The results lie over the bar's edge, so its blur cannot soften them; they have their own. */}
        {searchShows ? <HomeSearchResults search={search} barHeight={searchBarOffset} /> : null}

        {/* What's new covers home with the update block, so the field leaves while it shows. */}
        {searchShows && !updateHeader.expanded ? (
          <HomeSearchBar
            search={search}
            sideInset={calm ? previewSize.bottomBarInset : undefined}
            shortPlaceholder={calm}
          />
        ) : null}
        {/* The pill follows the list of one server, which All machines does not draw. */}
        {calm && !allMachines && searchShows && !search.open && !updateHeader.expanded ? (
          <CalmUnreadPill unread={calmUnread} />
        ) : null}

        {onboardingReady ? (
          // The flow fades out over the home, which comes in under it with its own reveal.
          <Animated.View exiting={ONBOARDING_EXIT} style={StyleSheet.absoluteFill}>
            <OnboardingFlow onFinish={finishOnboarding} />
          </Animated.View>
        ) : null}

        {pane ? (
          // The bar of the pane, over the edge effect of `LargeTitleBar`. The search takes the pane, so
          // the bar buttons go while it is open.
          headerActions && !search.open ? (
            <View
              className="absolute flex-row items-center justify-between gap-2"
              pointerEvents="box-none"
              style={{
                top: barTop,
                left: insets.left + (isIOS ? 16 : 4),
                right: insets.right + (isIOS ? 16 : 4),
                height: PANE_BAR_HEIGHT,
              }}
            >
              {headerLeading}
              {headerTrailing}
            </View>
          ) : null
        ) : null}

        {pane ? null : (
          <Stack.Screen
            options={{
              // The first-run flow is a whole screen with its own back and skip actions.
              headerShown: !onboarding.active,
              headerLeft: isAndroid && headerActions && !search.open ? () => headerLeading : undefined,
              headerRight: isAndroid && headerActions && !search.open ? () => headerTrailing : undefined,
              headerTintColor: foreground,
              headerTransparent: true,
              scrollEdgeEffects: { top: "hidden" },
              title: "",
            }}
          />
        )}

        {isIOS && headerActions && !pane ? (
          <>
            <Stack.Toolbar placement="left">
              {/* The search takes the screen, so the bar buttons go while it is open. */}
              {/* The calm look shows the profile here and opens Settings, which lists the servers and
                  opens the drawer with the server tools. The drawer also opens with a swipe from the edge. */}
              {calm ? (
                <Stack.Toolbar.View key="calm-profile" hidden={search.open}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("mobile.agent.home.openProfile")}
                    hitSlop={6}
                    onPress={openDrawer}
                    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                  >
                    <ProfileAvatar neutral name={profileName} imageUrl={profilePhoto} size={34} />
                  </Pressable>
                </Stack.Toolbar.View>
              ) : (
                <Stack.Toolbar.Button icon="sidebar.leading" hidden={search.open} onPress={openDrawer} />
              )}
              <Stack.Toolbar.View hidesSharedBackground hidden={search.open}>
                <ConnectionHeaderStatus server={hasSelectedServer ? activeServer : undefined} />
              </Stack.Toolbar.View>
            </Stack.Toolbar>
            <Stack.Toolbar placement="right">
              {/* The calm look keeps two bar controls, profile and add: iOS folds a third one and the add
                  menu into an overflow button. Usage stays in the drawer. */}
              <Stack.Toolbar.View hidden={search.open || !showsPlanLimits || calm}>
                <PlanLimitsHeaderButton
                  serverId={activeServer.id}
                  rows={planLimits.rows}
                  accounts={planLimits.accounts}
                  disabled={!planLimits.online}
                  androidGlass={buttonGlass}
                />
              </Stack.Toolbar.View>
              <Stack.Toolbar.Menu
                // A new key when the look changes, so the bar draws the new icon at once.
                key={calm ? "calm-add" : "chat-options"}
                icon={calm ? "plus" : "ellipsis"}
                accessibilityLabel={t("mobile.agent.home.chatOptions")}
                separateBackground
                hidden={search.open}
              >
                {/* Add actions come first, then a divider and the actions on existing chats. */}
                <Stack.Toolbar.Menu inline>
                  <Stack.Toolbar.MenuAction icon="plus.circle" onPress={() => openFromMenu("/add-agent")}>
                    {t("mobile.agent.home.addAgent")}
                  </Stack.Toolbar.MenuAction>
                  {sidebar?.layout ? (
                    <Stack.Toolbar.MenuAction
                      icon="folder.badge.plus"
                      onPress={() => openFromMenu({ pathname: "/section-form", params: { serverId: activeServer.id } })}
                    >
                      {t("mobile.agent.sectionForm.newTitle")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                  {channels.supported ? (
                    <Stack.Toolbar.MenuAction
                      icon="number"
                      onPress={() => openFromMenu({ pathname: "/add-channel", params: { serverId: activeServer.id } })}
                    >
                      {t("mobile.agent.home.newChannel")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                  {canJoinShared ? (
                    <Stack.Toolbar.MenuAction icon="globe" onPress={() => openFromMenu("/join-shared-channel")}>
                      {t("mobile.channel.bridge.joinAction")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                </Stack.Toolbar.Menu>
                {hasSelectedServer || hasHiddenChats || hasDeletedChannels ? (
                  <Stack.Toolbar.Menu inline>
                    {hasSelectedServer ? (
                      <Stack.Toolbar.Menu icon="arrow.up.arrow.down" title={t("mobile.agent.home.sort.title")}>
                        {MOBILE_CHAT_ORDERS.map((order) => (
                          <Stack.Toolbar.MenuAction
                            key={order}
                            isOn={order === chatOrder}
                            onPress={() => changeChatOrder(order)}
                          >
                            {t(CHAT_ORDER_LABEL[order])}
                          </Stack.Toolbar.MenuAction>
                        ))}
                      </Stack.Toolbar.Menu>
                    ) : null}
                    {hasSelectedServer ? (
                      <Stack.Toolbar.MenuAction
                        icon="envelope.open"
                        disabled={!canMarkAllRead}
                        onPress={markAllChatsRead}
                      >
                        {t("mobile.agent.home.markAllRead")}
                      </Stack.Toolbar.MenuAction>
                    ) : null}
                    {hasHiddenChats ? (
                      <Stack.Toolbar.MenuAction icon="eye.slash" onPress={() => openFromMenu("/hidden-chats")}>
                        {t("mobile.agent.hidden.title")}
                      </Stack.Toolbar.MenuAction>
                    ) : null}
                    {hasDeletedChannels ? (
                      <Stack.Toolbar.MenuAction
                        icon="trash"
                        onPress={() =>
                          openFromMenu({ pathname: "/deleted-chats", params: { serverId: activeServer.id } })
                        }
                      >
                        {t("mobile.app.route.deletedChannels")}
                      </Stack.Toolbar.MenuAction>
                    ) : null}
                  </Stack.Toolbar.Menu>
                ) : null}
              </Stack.Toolbar.Menu>
            </Stack.Toolbar>
          </>
        ) : null}
      </View>
    </CalmRowsContext.Provider>
  );
  return pane ? <SplitPaneLayers list={listTree} rail={railTree} /> : listTree;
}

/** The detail column of a wide window before a chat opens: the list is in the pane beside it. */
function NoChatOpen() {
  const { t } = useText();
  const muted = useThemeColor("muted");
  return (
    <View className="flex-1 items-center justify-center gap-5 bg-background px-8">
      <Stack.Screen options={{ headerShown: false, title: "" }} />
      <View className="size-16 items-center justify-center rounded-3xl bg-control">
        <MessagesSquare color={String(muted)} size={28} strokeWidth={1.6} />
      </View>
      <View className="items-center gap-1.5">
        <Typography.Heading type="h4">{t("mobile.agent.home.noChatOpen")}</Typography.Heading>
        <Typography.Paragraph align="center" className="text-text-secondary">
          {t("mobile.agent.home.noChatOpenBody")}
        </Typography.Paragraph>
      </View>
    </View>
  );
}

/**
 * The first route of the stack. A wide window shows the chat list in the pane, so the route shows the
 * empty detail column there. The first-run flow keeps the whole window, so it has no pane.
 */
export function ConnectedRoute() {
  return useSplitLayout() ? <NoChatOpen /> : <ConnectedScreen />;
}
