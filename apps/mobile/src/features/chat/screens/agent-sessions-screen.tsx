import { createEntityShareUrl } from "@pokebots/contracts/entity-links";
import { providerDisplayName } from "@pokebots/contracts/ipc";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { CommonActions, StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Link2 from "lucide-react-native/icons/link-2";
import Pin from "lucide-react-native/icons/pin";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentChatSwitcher } from "@/features/chat/components/agent-sessions-section";
import { DelegatedWorkRow } from "@/features/chat/components/chat-delegated-work";
import { ChatListSearch, useChatListPages } from "@/features/chat/components/chat-list-groups";
import { MAIN_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { useMessagePinsEnabled } from "@/features/chat/components/use-message-pins";
import { usePendingLocalSessions } from "@/features/chat/context/outbox-context";
import { createLocalSessionId, isUnstartedSession } from "@/features/chat/model/local-session";
import { setMainSession } from "@/features/chat/model/main-session";
import { sessionSwitchAction } from "@/features/chat/model/session-switch";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { SettleUndoBar } from "@/features/workspace/components/settle-undo-bar";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";

/** The route names in the app stack, such as `app/(app)/task/[taskId].tsx`. */
const TASK_ROUTE = "task/[taskId]";
const PINS_ROUTE = "pinned-messages";
const WORK_ROUTE = "queued-messages";

/**
 * The chats of an agent, from its name in the chat header. A tap opens a session and makes it the
 * main session, which the agent shows when it opens. "New session" starts one, and it becomes the main
 * session with its first message.
 */
export function AgentSessionsScreen() {
  const { t } = useText();
  // The stack that presents this sheet. The sheet has its own stack inside.
  const sheetStack = useNavigation().getParent();
  const { serverId, agentId, activeId } = useLocalSearchParams<{
    serverId: string;
    agentId: string;
    activeId: string;
  }>();
  const { agents, canUseTasks, servers, knownServerChecks } = useMobileWorkspace();
  const host = servers.find((item) => item.id === serverId);
  const canStart =
    host && (host.state === "online" ? canUseTasks(serverId) : knownServerChecks(serverId)?.canUseTasks(serverId));
  const insets = useSafeAreaInsets();
  const agent = agents.find((item) => item.id === agentId && item.serverId === serverId);
  const current = activeId || MAIN_THREAD_ID;
  const taskId = current === MAIN_THREAD_ID ? undefined : current;
  // The agent's model is on top and the pinned messages are under the sessions.
  const pinsEnabled = useMessagePinsEnabled(serverId);
  const [copiedLink, setCopiedLink] = useState(false);
  const [search, setSearch] = useState("");
  const pages = useChatListPages();
  const searching = Boolean(search.trim());
  const pendingSessions = usePendingLocalSessions(serverId, agentId);

  const copySessionLink = () => {
    void haptics.notification("success");
    void Clipboard.setStringAsync(
      createEntityShareUrl({
        serverId,
        agentId,
        sessionId: current === MAIN_THREAD_ID || isUnstartedSession(current) ? null : current,
      }),
    );
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const open = (id: string) => {
    void haptics.selection();
    if (!isUnstartedSession(id)) setMainSession(serverId, agentId, id === MAIN_THREAD_ID ? null : id);
    if (id === current) {
      router.back();
      return;
    }
    if (id === MAIN_THREAD_ID) {
      // The agent's chat is under the thread, or a notification opened the thread with no chat under it.
      router.dismissTo({ pathname: "/chat/[agentId]", params: { agentId, serverId, mainChat: "1" } });
      return;
    }
    const stack = sheetStack?.getState();
    const action = stack ? sessionSwitchAction(stack.routes, stack.index) : { kind: "replace" as const };
    if (action.kind === "retarget" && stack) {
      // One step for the session under the list, then close the list. Setting the id after going
      // back writes it onto the list, which is already closing, so the chat never moves.
      sheetStack?.dispatch({
        ...CommonActions.setParams({ serverId, agentId, taskId: id, messageId: "", focusAt: "" }),
        source: action.taskKey,
        target: stack.key,
      });
      sheetStack?.dispatch({ ...StackActions.pop(1), source: action.sheetKey, target: stack.key });
      return;
    }
    sheetStack?.dispatch(StackActions.replace(TASK_ROUTE, { serverId, agentId, taskId: id }));
  };

  return (
    <View className="flex-1">
      {isIOS && agent ? (
        <Stack.SearchBar
          placeholder={t("common.chatActivity.search")}
          autoCapitalize="none"
          hideWhenScrolling={false}
          hideNavigationBar={false}
          onChangeText={(event) => setSearch(event.nativeEvent.text)}
          onCancelButtonPress={() => setSearch("")}
        />
      ) : null}
      <SettingsContent onScroll={pages.onScroll}>
        {!isIOS && agent ? <ChatListSearch value={search} onChange={setSearch} /> : null}
        {!searching && agent?.provider && !agent.foreignProvider ? (
          <SettingsSection>
            <SettingsRow
              leading={<ProviderMark provider={agent.provider} size={22} />}
              value={
                agent.pendingRuntime
                  ? `${agent.model ?? providerDisplayName(agent.provider)} → ${agent.pendingRuntime.model}`
                  : (agent.model ?? providerDisplayName(agent.provider))
              }
              onPress={() => {
                void haptics.impact("soft");
                // A full address: the profile opens under the model list, so Back goes to the profile.
                router.replace({
                  pathname: "/agent-info/[agentId]/models",
                  params: { agentId, serverId, ...(taskId ? { taskId, scope: "agent" } : {}) },
                });
              }}
            >
              <Typography.Paragraph>{t("mobile.agent.runtime.model")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
        {agent ? (
          <AgentChatSwitcher
            agent={agent}
            activeId={current}
            search={search}
            pages={pages}
            onOpen={open}
            pending={pendingSessions}
            onNew={canStart ? () => open(createLocalSessionId(Crypto.randomUUID)) : undefined}
          />
        ) : null}
        {!searching && agent && canUseTasks(serverId) && !isUnstartedSession(current) ? (
          <DelegatedWorkRow
            agentId={agentId}
            serverId={serverId}
            taskId={taskId}
            onOpen={() => {
              void haptics.impact("soft");
              sheetStack?.dispatch(
                StackActions.replace(WORK_ROUTE, {
                  chat: `${serverId}:${agentId}`,
                  agentId,
                  serverId,
                  ...(taskId ? { taskId } : {}),
                  all: "1",
                }),
              );
            }}
          />
        ) : null}
        {!searching && pinsEnabled ? (
          <SettingsSection>
            <SettingsRow
              leading={<RowIcon icon={Pin} />}
              onPress={() => {
                void haptics.impact("soft");
                sheetStack?.dispatch(StackActions.replace(PINS_ROUTE, { agentId, serverId }));
              }}
            >
              <Typography.Paragraph>{t("mobile.chat.pins.title")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
        {!searching && agent ? (
          <SettingsSection>
            <SettingsRow leading={<RowIcon icon={copiedLink ? Check : Link2} />} onPress={copySessionLink}>
              <Typography.Paragraph>
                {copiedLink ? t("common.copied") : t("mobile.server.members.copyLink")}
              </Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
      </SettingsContent>
      <SettleUndoBar bottom={insets.bottom + 16} />
    </View>
  );
}
