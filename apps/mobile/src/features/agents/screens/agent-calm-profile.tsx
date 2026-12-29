import { createEntityShareUrl } from "@pokebots/contracts/entity-links";
import { canAdministerServer, providerDisplayName } from "@pokebots/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { router, Stack, useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import EllipsisVertical from "lucide-react-native/icons/ellipsis-vertical";
import LibraryBig from "lucide-react-native/icons/library-big";
import Pencil from "lucide-react-native/icons/pencil";
import Puzzle from "lucide-react-native/icons/puzzle";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { AgentNotificationLevelRow } from "@/features/agents/components/agent-chat-settings";
import { useAgentDelete } from "@/features/agents/components/agent-delete-section";
import { BloubAvatarPreview } from "@/features/agents/components/bloub-avatar";
import { UsageSegments } from "@/features/agents/components/usage-segments";
import { agentSkillsQuery } from "@/features/agents/model/agent-skills-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { AgentChatSwitcher } from "@/features/chat/components/agent-sessions-section";
import { useChatListPages } from "@/features/chat/components/chat-list-groups";
import { MAIN_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { usePendingLocalSessions } from "@/features/chat/context/outbox-context";
import { createLocalSessionId, isUnstartedSession } from "@/features/chat/model/local-session";
import { setMainSession, useMainSession } from "@/features/chat/model/main-session";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import {
  type MobileAgent,
  useMobileWorkspace,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { serverRowState } from "@/features/workspace/model/server-row-state";
import { showsOnline } from "@/features/workspace/model/server-status";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";

type ProfilePage =
  | "/agent-info/[agentId]/edit"
  | "/agent-info/[agentId]/library"
  | "/agent-info/[agentId]/routines"
  | "/agent-info/[agentId]/models"
  | "/agent-info/[agentId]/skills";

/** The route names in the app stack: `app/(app)/task/[taskId].tsx` and `app/(app)/server-tasks.tsx`. */
const TASK_ROUTE = "task/[taskId]";
const TASKS_ROUTE = "server-tasks";
type ProfileTab = "chats" | "routines" | "library" | "settings";

export function AgentCalmProfile({ agent }: { agent: MobileAgent }) {
  const { t, format } = useText();
  const workspace = useMobileWorkspace();
  const queryScope = useQueryScope();
  const serverId = agent.serverId;
  const host = workspace.servers.find((server) => server.id === serverId);
  const available = showsOnline(host);
  const computer = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canControlComputer(serverId)),
  );
  const manageSkills = useMobileWorkspaceSelector((current) => current.canManageAgentSkills(serverId));
  const { deleting, ask } = useAgentDelete(agent);
  const [tab, setTab] = useState<ProfileTab>("chats");
  const pages = useChatListPages();
  // The stack that presents this sheet. The sheet has its own stack inside.
  const sheetStack = useNavigation().getParent();
  // While the server reconnects after a reload, its capabilities are not known yet. A task list that
  // the phone kept for this agent shows the host has threads, so the Sessions card stays.
  const hostHasTasks = useMobileWorkspaceSelector((current) => current.canUseTasks(serverId));
  const canStart = useMobileWorkspaceSelector(
    (current) =>
      host &&
      (host.state === "online"
        ? current.canUseTasks(serverId)
        : current.knownServerChecks(serverId)?.canUseTasks(serverId)),
  );
  const keptTasks = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agent.id),
    enabled: false,
    retry: false,
    queryFn: () => workspace.loadAgentTasks(agent.id, serverId),
    select: () => true,
  }).data;
  const tasksSupported = hostHasTasks || canStart === true || keptTasks === true;
  const mainId = useMainSession(serverId, agent.id) ?? MAIN_THREAD_ID;
  const pendingSessions = usePendingLocalSessions(serverId, agent.id);
  // The same reads as the Model, Routines and Skills pages, so each row shows what its page shows.
  const models = useQuery({
    queryKey: queryKeys.agentModels(queryScope, serverId),
    queryFn: () => workspace.loadAgentModels(serverId),
    enabled: available && Boolean(agent.provider),
    retry: false,
  });
  const routines = useQuery({
    queryKey: queryKeys.agentRecord(queryScope, serverId, agent.id, "routines"),
    queryFn: () => workspace.loadAgentRoutines(agent.id, serverId),
    enabled: available,
    retry: false,
  });
  const skills = useQuery({
    ...agentSkillsQuery(queryScope, serverId, agent.id, manageSkills, workspace.loadAgentSkills),
    enabled: available,
    retry: false,
  });
  const modelName = agent.model ? models.data?.find((option) => option.id === agent.model)?.name : undefined;
  const pendingModelName = agent.pendingRuntime
    ? (models.data?.find((option) => option.id === agent.pendingRuntime?.model)?.name ?? agent.pendingRuntime.model)
    : undefined;
  const activeRoutines = routines.data?.filter((routine) => routine.active).length;
  const skillCount = skills.data?.length;
  const canDelete = Boolean(host && canAdministerServer(host.role));
  const params = { agentId: agent.id, serverId };
  const push = (pathname: ProfilePage) => {
    void haptics.impact("soft");
    router.push({ pathname, params });
  };
  /** Opens a session over the chat and makes it the main session, as the profile of today's look does. */
  const openSession = (id: string) => {
    void haptics.selection();
    if (id === MAIN_THREAD_ID) {
      setMainSession(serverId, agent.id, null);
      router.dismissTo({ pathname: "/chat/[agentId]", params: { agentId: agent.id, serverId, mainChat: "1" } });
      return;
    }
    if (!isUnstartedSession(id)) setMainSession(serverId, agent.id, id);
    sheetStack?.dispatch(StackActions.replace(TASK_ROUTE, { serverId, agentId: agent.id, taskId: id }));
  };
  // The model of the quiet meta line under the name, as the Model row showed it.
  const currentModelLabel =
    agent.provider && !agent.foreignProvider ? (modelName ?? agent.model ?? providerDisplayName(agent.provider)) : null;
  const modelMeta =
    currentModelLabel && pendingModelName ? `${currentModelLabel} → ${pendingModelName}` : currentModelLabel;
  /** Copies the agent's shareable link, as the old profile row and the sessions sheet do. */
  const copyLink = () => {
    void haptics.notification("success");
    void Clipboard.setStringAsync(createEntityShareUrl({ serverId, agentId: agent.id }));
  };
  const copyId = () => {
    void Clipboard.setStringAsync(agent.id).then(() => void haptics.notification());
  };
  // The bar menu of the profile. iOS shows the native toolbar menu; Android's header has one right
  // slot, so the same actions open from an ellipsis button there, as the settings profile does.
  const { theme } = useUniwind();
  const foreground = String(useThemeColor("foreground"));
  const menuCallbacks = useRef({ copyLink, copyId, ask });
  useLayoutEffect(() => {
    menuCallbacks.current = { copyLink, copyId, ask };
  });
  const moreLabel = t("mobile.chat.header.more");
  const copyLinkLabel = t("mobile.server.members.copyLink");
  const copyIdLabel = t("mobile.agent.menu.copyId");
  const deleteLabel = t("common.delete");
  const androidOptions = useMemo(() => {
    const actions: MenuAction[] = [
      { id: "copy-link", title: copyLinkLabel, image: "link" },
      { id: "copy-id", title: copyIdLabel, image: "doc.on.doc" },
    ];
    if (canDelete) {
      actions.push({
        id: "delete",
        title: deleteLabel,
        image: "trash",
        attributes: { destructive: true, disabled: deleting || !available },
      });
    }
    return {
      headerRight: () => (
        <MenuView
          colorScheme={theme === "dark" ? "dark" : "light"}
          actions={actions}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "copy-link") menuCallbacks.current.copyLink();
            if (nativeEvent.event === "copy-id") menuCallbacks.current.copyId();
            if (nativeEvent.event === "delete") menuCallbacks.current.ask();
          }}
        >
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={moreLabel}
            className="size-12 items-center justify-center rounded-full"
          >
            <EllipsisVertical color={foreground} size={22} strokeWidth={2} />
          </View>
        </MenuView>
      ),
    };
  }, [available, canDelete, copyIdLabel, copyLinkLabel, deleteLabel, deleting, foreground, moreLabel, theme]);
  // The dot of the computer in the meta line: green while the host serves the control.
  const [success, groupedSecondary] = useCSSVariable(["--pokebots-success", "--pokebots-text-grouped-secondary"]);
  return (
    <SettingsContent onScroll={tab === "chats" ? pages.onScroll : undefined}>
      {isIOS ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={moreLabel}>
            <Stack.Toolbar.MenuAction icon="link" onPress={copyLink}>
              {copyLinkLabel}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="doc.on.doc" onPress={copyId}>
              {copyIdLabel}
            </Stack.Toolbar.MenuAction>
            {canDelete ? (
              <Stack.Toolbar.MenuAction icon="trash" destructive disabled={deleting || !available} onPress={ask}>
                {deleteLabel}
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : isAndroid ? (
        <Stack.Screen options={androidOptions} />
      ) : null}
      <View className="items-center gap-2">
        <BloubAvatarPreview
          agentId={agent.id}
          serverId={serverId}
          seed={agent.avatarSeed}
          hue={agent.avatarHue}
          color={agent.avatarColor}
          size={64}
        />
        <Typography.Heading type="h3" align="center" numberOfLines={1}>
          {agent.name}
        </Typography.Heading>
        {modelMeta || computer !== "hidden" ? (
          <View className="flex-row flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 px-2">
            {modelMeta && agent.provider ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("mobile.agent.list.withState", {
                  label: t("mobile.agent.runtime.model"),
                  state: modelMeta,
                })}
                onPress={() => push("/agent-info/[agentId]/models")}
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
              >
                <View className="flex-row items-center gap-1.5">
                  <ProviderMark provider={agent.provider} size={14} />
                  <Typography.Paragraph type="body-sm" className="text-grouped-secondary" numberOfLines={1}>
                    {modelMeta}
                  </Typography.Paragraph>
                </View>
              </Pressable>
            ) : null}
            {modelMeta && computer !== "hidden" ? (
              <Typography.Paragraph type="body-sm" className="text-grouped-secondary">
                ·
              </Typography.Paragraph>
            ) : null}
            {computer === "hidden" ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("mobile.agent.profile.computer")}
                accessibilityState={{ disabled: computer === "disabled" }}
                disabled={computer === "disabled"}
                onPress={() => {
                  void haptics.impact("soft");
                  router.push({ pathname: "/remote-desktop/[serverId]", params: { serverId } });
                }}
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : computer === "disabled" ? 0.6 : 1 })}
              >
                <View className="flex-row items-center gap-1.5">
                  <View
                    className="size-[7px] rounded-full"
                    style={{
                      backgroundColor: computer === "enabled" ? String(success) : String(groupedSecondary),
                      opacity: computer === "enabled" ? 1 : 0.55,
                    }}
                  />
                  <Typography.Paragraph type="body-sm" className="text-grouped-secondary">
                    {t("mobile.agent.profile.computer")}
                  </Typography.Paragraph>
                </View>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>
      <UsageSegments
        compact
        options={[
          { value: "chats", label: t("mobile.chat.sessions.title") },
          { value: "routines", label: t("mobile.agent.info.routines.title") },
          { value: "library", label: t("mobile.agent.profile.library") },
          { value: "settings", label: t("mobile.agent.profile.tab.settings") },
        ]}
        value={tab}
        accessibilityLabel={t("mobile.agent.profile.tab.label")}
        onChange={setTab}
      />
      {tab === "chats" ? (
        <AgentChatSwitcher
          agent={agent}
          activeId={mainId}
          pages={pages}
          pending={pendingSessions}
          onOpen={openSession}
          onNew={canStart ? () => openSession(createLocalSessionId(Crypto.randomUUID)) : undefined}
          onAll={
            tasksSupported
              ? () => {
                  void haptics.impact("soft");
                  sheetStack?.dispatch(StackActions.replace(TASKS_ROUTE, { serverId, agentId: agent.id }));
                }
              : undefined
          }
        />
      ) : null}
      {tab === "routines" ? (
        // Keep the native routines page and its edit actions in this sheet.
        <View>
          <View className="h-px bg-grouped-border" />
          <Pressable
            accessibilityRole="button"
            onPress={() => push("/agent-info/[agentId]/routines")}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <View className="min-h-12 flex-row items-center gap-2 px-4 py-2">
              <Typography.Paragraph className="min-w-0 flex-1">
                {t("mobile.agent.info.routines.title")}
              </Typography.Paragraph>
              {activeRoutines === undefined ? null : (
                <Typography.Paragraph type="body-sm" className="text-grouped-secondary">
                  {t("mobile.workspace.preview.routinesActive", { count: activeRoutines })}
                </Typography.Paragraph>
              )}
              <ChevronRight color={String(groupedSecondary)} size={16} strokeWidth={1.8} style={MIRROR_IN_RTL} />
            </View>
          </Pressable>
        </View>
      ) : null}
      {tab === "library" ? (
        <SettingsSection>
          <SettingsRow leading={<RowIcon icon={LibraryBig} />} onPress={() => push("/agent-info/[agentId]/library")}>
            <Typography.Paragraph>{t("mobile.agent.profile.files")}</Typography.Paragraph>
          </SettingsRow>
          <SettingsRow
            leading={<RowIcon icon={Puzzle} />}
            value={skillCount === undefined ? undefined : format.number(skillCount)}
            onPress={() => push("/agent-info/[agentId]/skills")}
          >
            <Typography.Paragraph>{t("mobile.agent.info.skills.title")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {tab === "settings" ? (
        <SettingsSection>
          <SettingsRow leading={<RowIcon icon={Pencil} />} onPress={() => push("/agent-info/[agentId]/edit")}>
            <Typography.Paragraph>{t("mobile.agent.profile.editProfile")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {tab === "settings" && agent.notifications !== undefined && workspace.canSetAgentNotificationLevel(serverId) ? (
        <SettingsSection footer={t("mobile.agent.profile.notificationsFooter")}>
          <AgentNotificationLevelRow agent={agent} />
        </SettingsSection>
      ) : null}
    </SettingsContent>
  );
}
