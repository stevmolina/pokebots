import { router } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { type ReactElement, useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentMachineRow } from "@/features/agents/components/agent-list-row";
import { ChatListDivider } from "@/features/agents/components/chat-list-divider";
import { ChatRow, ShowMoreSettled } from "@/features/agents/components/chat-row";
import { ChannelListRow } from "@/features/channels/components/channel-list";
import { CalmGroupLabel } from "@/features/design-preview/components/calm-home";
import { previewSize, previewType } from "@/features/design-preview/model/preview-tokens";
import { RoomInvitationRow } from "@/features/rooms-shared/components/room-invitation-row";
import { useAllMachineRooms } from "@/features/rooms-shared/model/use-shared-rooms";
import { ServerAvatar } from "@/features/servers/components/server-avatar";
import { AllMachinesMark } from "@/features/servers/components/server-mascot";
import { setAllMachines, useAllMachines } from "@/features/servers/model/all-machines";
import {
  type AllMachinesItem,
  allMachinesFolderKey,
  allMachinesItems,
} from "@/features/servers/model/all-machines-list";
import { snoozeKey, toggleChatGroup, useChatListView } from "@/features/settings/model/chat-list-view";
import { useAgentChats } from "@/features/workspace/components/use-agent-chats";
import {
  type MobileAgent,
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import type { AgentChat } from "@/features/workspace/model/chats";
import { showsHeaderConnectionStatus, showsOffline, showsOnline } from "@/features/workspace/model/server-status";
import { MOBILE_ACTIVITY_LABELS, SETTLED_OPEN } from "@/features/workspace/model/sidebar-layout";
import { useEffectiveSnoozes } from "@/features/workspace/model/thread-settlement";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import type { LargeTitleScroll } from "@/shared/components/large-title";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useMinuteClock } from "@/shared/lib/use-minute-clock";

const NO_AGENTS: ReadonlyMap<string, MobileAgent> = new Map();

/** Whether home shows All machines now: the switch is on and the phone has two servers or more. */
export function useAllMachinesShown(): boolean {
  const on = useAllMachines((state) => state.on);
  const count = useMobileWorkspaceSelector((current) => current.servers.length);
  return on && count > 1;
}

/** Opens one server, and leaves All machines. */
function useOpenServer() {
  const { selectServer } = useMobileWorkspaceActions();
  const activeServerId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  return useCallback(
    (serverId: string) => {
      setAllMachines(false);
      if (serverId !== activeServerId) selectServer(serverId);
    },
    [selectServer, activeServerId],
  );
}

/** The agents of every server, newest activity first, without the hidden ones. */
function useAllMachineAgents(): MobileAgent[] {
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const hidden = useMobileWorkspaceSelector((current) => current.hiddenAgentIdsByServer);
  return useMemo(() => {
    const joined = new Set(servers.map((server) => server.id));
    const time = (agent: MobileAgent) => (agent.updatedAt ? Date.parse(agent.updatedAt) || 0 : 0);
    return agents
      .filter((agent) => {
        if (!joined.has(agent.serverId)) return false;
        // A server whose preferences are not read yet shows no rows, as its own home does.
        const ids = hidden[agent.serverId];
        return ids !== undefined && !ids.includes(agent.id);
      })
      .sort((a, b) => time(b) - time(a));
  }, [agents, servers, hidden]);
}

/** A merged folder: its path and count. A tap opens or closes it, as on one server's home. */
function MachineFolderRow({
  item,
  onToggle,
}: {
  item: Extract<AllMachinesItem, { kind: "folder" }>;
  onToggle: (path: string) => void;
}) {
  const { t, format } = useText();
  const colors = useCalmColors();
  const Chevron = item.collapsed ? ChevronRight : ChevronDown;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !item.collapsed }}
      accessibilityLabel={t(item.collapsed ? "mobile.agent.section.expand" : "mobile.agent.section.collapse", {
        name: item.name,
      })}
      onPress={() => {
        void haptics.selection();
        onToggle(item.path);
      }}
      style={({ pressed }) => ({
        minHeight: previewSize.sectionPitch,
        paddingLeft: previewSize.sectionInset,
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        opacity: pressed ? 0.5 : 1,
      })}
    >
      <Typography numberOfLines={1} style={[previewType.section, { color: colors.section, flexShrink: 1 }]}>
        {item.title}
      </Typography>
      <Typography style={[previewType.section, { color: colors.sectionCount }]}>{format.number(item.count)}</Typography>
      <Chevron size={14} color={colors.sectionCount} />
      {item.unread > 0 ? (
        <Typography style={[previewType.section, { color: colors.accent }]}>{format.number(item.unread)}</Typography>
      ) : null}
    </Pressable>
  );
}

/**
 * Home in All machines: the invitations and shared rooms of the person's own servers, then the Working
 * chats of every server, one divider, the merged folders with every bot, then the settled chats. A row
 * opens the chat on its server. Private channels stay per server.
 */
export function AllMachinesList({
  header,
  contentTop,
  contentBottom,
  ownsInset,
  onScroll,
}: {
  header: ReactElement;
  contentTop: number;
  contentBottom: number;
  /** The list sets its own top inset (Android, the pane); else iOS insets it under the native bar. */
  ownsInset: boolean;
  onScroll: LargeTitleScroll["onScroll"];
}) {
  const { t } = useText();
  const colors = useCalmColors();
  const agents = useAllMachineAgents();
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const sidebars = useMobileWorkspaceSelector((current) => current.sidebarByServer);
  const collapsedGroups = useChatListView((state) => state.collapsedGroups);
  const chats = useAgentChats(agents);
  const [settledPages, setSettledPages] = useState(1);
  // On a host with `thread-settlement-v1`, the host's snoozes, the same on every device of the user.
  const snoozes = useEffectiveSnoozes(useChatListView((state) => state.snoozes));
  const now = useMinuteClock();
  const items = useMemo(
    () =>
      allMachinesItems(
        servers.map((server) => ({
          serverId: server.id,
          layout: sidebars[server.id]?.layout ?? null,
          agents: agents.filter((agent) => agent.serverId === server.id),
        })),
        {
          chats,
          settledPages,
          collapsed: new Set(collapsedGroups),
        },
        t,
      ),
    [servers, sidebars, agents, chats, settledPages, collapsedGroups, t],
  );
  const toggleFolder = useCallback((path: string) => toggleChatGroup(allMachinesFolderKey(path)), []);
  // Only a truly unreachable server names its state here. A reconnect in progress stays quiet;
  // the chat line carries it after a real drop. This is the same rule as the sidebar header.
  const offline = servers.filter((server) => showsHeaderConnectionStatus(server));
  const { selectServer } = useMobileWorkspaceActions();
  const activeServerId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  const openServerOf = useCallback(
    (agent: MobileAgent) => {
      if (agent.serverId !== activeServerId) selectServer(agent.serverId);
    },
    [selectServer, activeServerId],
  );
  const openServerOfChat = useCallback((chat: AgentChat) => openServerOf(chat.agent), [openServerOf]);
  const openServerOfRoom = useCallback(
    (serverId: string) => {
      if (serverId !== activeServerId) selectServer(serverId);
    },
    [selectServer, activeServerId],
  );
  const { invitations, rooms } = useAllMachineRooms();
  // The agents that each room draws its picture from: those of its own server.
  const agentsByServer = useMemo(() => {
    const byServer = new Map<string, Map<string, MobileAgent>>();
    for (const agent of agents) {
      const ofServer = byServer.get(agent.serverId) ?? new Map<string, MobileAgent>();
      byServer.set(agent.serverId, ofServer.set(agent.id, agent));
    }
    return byServer;
  }, [agents]);
  return (
    <Animated.FlatList
      data={items}
      keyExtractor={(item) => item.key}
      contentInsetAdjustmentBehavior={ownsInset ? "never" : "always"}
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingTop: contentTop, paddingBottom: contentBottom }}
      scrollEventThrottle={16}
      onScroll={onScroll}
      ListHeaderComponent={
        <View>
          {header}
          {offline.map((server) => (
            <Typography
              key={server.id}
              style={[previewType.groupCaption, { color: colors.groupCaption, paddingHorizontal: 20, paddingTop: 6 }]}
            >
              {t("mobile.agent.machines.offline", { name: server.name })}
            </Typography>
          ))}
          {invitations.map((invitation) => (
            <RoomInvitationRow key={invitation.id} invitation={invitation} />
          ))}
          {rooms.map(({ serverId, channel }) => (
            <ChannelListRow
              key={`${serverId}:${channel.id}`}
              channel={channel}
              serverId={serverId}
              agents={agentsByServer.get(serverId) ?? NO_AGENTS}
              onOpen={openServerOfRoom}
            />
          ))}
        </View>
      }
      ListEmptyComponent={
        invitations.length + rooms.length > 0 ? undefined : (
          <Typography style={[previewType.help, { color: colors.groupCaption, padding: 20, textAlign: "center" }]}>
            {t("mobile.agent.machines.empty")}
          </Typography>
        )
      }
      renderItem={({ item }) => {
        if (item.kind === "chats") {
          const row = item.item;
          if (row.kind === "chat") return <ChatRow chat={row.chat} onOpen={openServerOfChat} />;
          if (row.kind === "settledMore")
            return <ShowMoreSettled count={row.count} onPress={() => setSettledPages((pages) => pages + 1)} />;
          return (
            <CalmGroupLabel
              title={t(row.kind === "activity" ? MOBILE_ACTIVITY_LABELS[row.id] : "mobile.agent.list.settled.title")}
              count={row.count}
              collapsed={row.collapsed}
              onToggle={
                row.kind === "activity" && row.id === "working"
                  ? undefined
                  : () => {
                      if (row.kind === "settled") setSettledPages(1);
                      toggleChatGroup(row.kind === "settled" ? SETTLED_OPEN : row.id);
                    }
              }
            />
          );
        }
        if (item.kind === "divider") return <ChatListDivider />;
        if (item.kind === "folder") return <MachineFolderRow item={item} onToggle={toggleFolder} />;
        const until = snoozes[snoozeKey(item.agent.serverId, item.agent.id)] ?? 0;
        return (
          <AgentMachineRow
            agent={item.agent}
            onOpen={openServerOf}
            {...(until > now ? { snoozedUntil: until, now } : null)}
          />
        );
      }}
    />
  );
}

/** One tile of the Machines grid. */
function MachineTile({
  label,
  detail,
  mark,
  active,
  onPress,
}: {
  label: string;
  detail: string;
  mark: ReactElement;
  active: boolean;
  onPress: () => void;
}) {
  const colors = useCalmColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label}, ${detail}`}
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
      style={({ pressed }) => ({
        flexBasis: "47%",
        flexGrow: 1,
        minHeight: 112,
        padding: 14,
        gap: 8,
        borderRadius: 18,
        borderCurve: "continuous",
        backgroundColor: colors.groupBackground,
        borderWidth: active ? 2 : 0,
        borderColor: colors.accent,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
        {mark}
        {active ? <Check size={18} color={colors.accent} /> : null}
      </View>
      <Typography numberOfLines={1} style={[previewType.rowTitle, { color: colors.title }]}>
        {label}
      </Typography>
      <Typography numberOfLines={1} style={[previewType.groupCaption, { color: colors.rowValue }]}>
        {detail}
      </Typography>
    </Pressable>
  );
}

/** The Machines grid: All machines and each server in two columns. A tile opens it on home. */
export function MachinesGridScreen() {
  const { t } = useText();
  const colors = useCalmColors();
  const insets = useSafeAreaInsets();
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const hidden = useMobileWorkspaceSelector((current) => current.hiddenAgentIdsByServer);
  const activeServerId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  const allShown = useAllMachinesShown();
  const openServer = useOpenServer();
  const counts = useMemo(() => {
    const byServer = new Map<string, number>();
    for (const agent of agents) {
      if (hidden[agent.serverId]?.includes(agent.id)) continue;
      byServer.set(agent.serverId, (byServer.get(agent.serverId) ?? 0) + 1);
    }
    return byServer;
  }, [agents, hidden]);
  const total = servers.reduce((sum, server) => sum + (counts.get(server.id) ?? 0), 0);
  const state = (server: MobileServer) =>
    t(
      showsOnline(server)
        ? "mobile.agent.machines.online"
        : showsOffline(server)
          ? "mobile.agent.machines.offlineShort"
          : "mobile.agent.machines.reconnectingShort",
    );
  const close = (then: () => void) => {
    then();
    router.back();
  };
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.sheetBackground }}
      contentContainerStyle={{ padding: 16, paddingTop: 24, paddingBottom: insets.bottom + 24, gap: 16 }}
    >
      <Typography
        accessibilityRole="header"
        style={[previewType.pageTitle, { color: colors.title, textAlign: "center" }]}
      >
        {t("mobile.agent.machines.title")}
      </Typography>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {servers.length > 1 ? (
          <MachineTile
            label={t("mobile.agent.machines.all")}
            detail={t("mobile.agent.machines.agentCount", { count: total })}
            mark={<AllMachinesMark size={40} />}
            active={allShown}
            onPress={() => close(() => setAllMachines(true))}
          />
        ) : null}
        {servers.map((server) => (
          <MachineTile
            key={server.id}
            label={server.name}
            detail={`${state(server)} · ${t("mobile.agent.machines.agentCount", { count: counts.get(server.id) ?? 0 })}`}
            mark={<ServerAvatar server={server} size={40} />}
            active={!allShown && server.id === activeServerId}
            onPress={() => close(() => openServer(server.id))}
          />
        ))}
      </View>
    </ScrollView>
  );
}
