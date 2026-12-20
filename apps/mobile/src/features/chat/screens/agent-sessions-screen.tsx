import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import { createEntityShareUrl } from "@pokebots/contracts/entity-links";
import { providerDisplayName } from "@pokebots/contracts/ipc";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { CommonActions, StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Info from "lucide-react-native/icons/info";
import Link2 from "lucide-react-native/icons/link-2";
import Pin from "lucide-react-native/icons/pin";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentChatSwitcher } from "@/features/chat/components/agent-sessions-section";
import { DRAFT_THREAD_ID, MAIN_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { useMessagePinsEnabled } from "@/features/chat/components/use-message-pins";
import { setMainSession } from "@/features/chat/model/main-session";
import { sessionSwitchAction } from "@/features/chat/model/session-switch";
import { useCalmLook } from "@/features/design-preview/model/calm-look";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { SettleUndoBar } from "@/features/workspace/components/settle-undo-bar";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The route names in the app stack, such as `app/(app)/task/[taskId].tsx`. */
const TASK_ROUTE = "task/[taskId]";
const AGENT_INFO_ROUTE = "agent-info/[agentId]";
const PINS_ROUTE = "pinned-messages";

/**
 * The chats of an agent by day, from its name in the chat header. A tap opens a session and makes it the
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
  const { agents } = useMobileWorkspace();
  const insets = useSafeAreaInsets();
  const agent = agents.find((item) => item.id === agentId && item.serverId === serverId);
  const current = activeId || MAIN_THREAD_ID;
  // The new design puts the agent's model on top and the pinned messages under the sessions, as the
  // design preview does.
  const calm = useCalmLook();
  const pinsEnabled = useMessagePinsEnabled(serverId);
  const [copiedLink, setCopiedLink] = useState(false);

  const copySessionLink = () => {
    void haptics.notification("success");
    void Clipboard.setStringAsync(
      createEntityShareUrl({
        serverId,
        agentId,
        sessionId: current === MAIN_THREAD_ID || current === DRAFT_THREAD_ID ? null : current,
      }),
    );
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const open = (id: string) => {
    void haptics.selection();
    if (id !== DRAFT_THREAD_ID) setMainSession(serverId, agentId, id === MAIN_THREAD_ID ? null : id);
    if (id === current) {
      router.back();
      return;
    }
    if (id === MAIN_THREAD_ID) {
      // The agent's chat is under the thread, or a notification opened the thread with no chat under it.
      router.dismissTo({ pathname: "/chat/[agentId]", params: { agentId } });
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
      <SettingsContent>
        {calm && agent?.provider && !agent.foreignProvider ? (
          <SettingsSection>
            <SettingsRow
              leading={<ProviderMark provider={agent.provider} size={22} />}
              value={agent.model ?? providerDisplayName(agent.provider)}
              onPress={() => {
                void haptics.impact("soft");
                // A full address: the profile opens under the model list, so Back goes to the profile.
                router.replace({ pathname: "/agent-info/[agentId]/models", params: { agentId, serverId } });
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
            color={avatarHeadColor(agent.avatarSeed, agent.avatarHue, agent.avatarColor)}
            onOpen={open}
            onNew={() => open(DRAFT_THREAD_ID)}
          />
        ) : null}
        {calm ? (
          pinsEnabled ? (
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
          ) : null
        ) : (
          <SettingsSection>
            <SettingsRow
              leading={<RowIcon icon={Info} />}
              onPress={() => {
                void haptics.impact("soft");
                sheetStack?.dispatch(StackActions.replace(AGENT_INFO_ROUTE, { agentId, serverId }));
              }}
            >
              <Typography.Paragraph>{t("mobile.chat.threads.agentInfo")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        )}
        {agent ? (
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
