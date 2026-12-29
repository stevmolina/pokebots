import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import X from "lucide-react-native/icons/x";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { createLocalSessionId } from "@/features/chat/model/local-session";
import { matchNewThreadAgents } from "@/features/servers/model/thread-agent-picker";
import { useAllServerTasks, useServerTasks } from "@/features/servers/model/use-server-tasks";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";

const AVATAR_SIZE = 26;

/** The route name of a thread in the app stack, `app/(app)/task/[taskId].tsx`. */
const TASK_ROUTE = "task/[taskId]";

/**
 * Starts a thread: the agents the person can start one with, and a search. With a server in the
 * link, the list is that server. Without one, the list is every joined server. A tap opens the
 * normal chat of a new thread with that agent, with the full composer; its first message starts
 * the thread. Leaving without sending starts nothing.
 */
export function NewTaskScreen() {
  const { serverId } = useLocalSearchParams<{ serverId?: string }>();
  if (typeof serverId === "string" && serverId) return <OneServerNewTask serverId={serverId} />;
  return <AllServersNewTask />;
}

/** The agents of one server, for an old link that names that server. */
function OneServerNewTask({ serverId }: { serverId: string }) {
  const { agents, supported } = useServerTasks(serverId, { enabled: false });
  return <NewTaskPicker agents={agents} supported={supported} serverOf={() => serverId} />;
}

/** The agents of every online server that serves tasks, active server first. */
function AllServersNewTask() {
  const { agents, supported, servers } = useAllServerTasks({ enabled: false });
  const many = servers.length > 1;
  const names = useMemo(() => new Map(servers.map((server) => [server.id, server.name])), [servers]);
  return (
    <NewTaskPicker
      agents={agents}
      supported={supported}
      serverOf={(agent) => agent.serverId}
      serverName={many ? (agent) => names.get(agent.serverId) : undefined}
    />
  );
}

function NewTaskPicker({
  agents,
  supported,
  serverOf,
  serverName,
}: {
  agents: readonly MobileAgent[];
  supported: boolean;
  serverOf: (agent: MobileAgent) => string;
  /** Set when more than one server is in the list. */
  serverName?: (agent: MobileAgent) => string | undefined;
}) {
  const { t } = useText();
  const [search, setSearch] = useState("");
  const matches = useMemo(() => matchNewThreadAgents(agents, search), [agents, search]);
  // The stack that presents this sheet. The sheet has its own stack inside, so the new chat
  // replaces the sheet in the stack above it, as the Try of a marketplace listing does.
  const sheetStack = useNavigation().getParent();
  const openDraft = (agent: MobileAgent) => {
    if (!supported || !sheetStack) return;
    void haptics.selection();
    sheetStack.dispatch(
      StackActions.replace(TASK_ROUTE, {
        serverId: serverOf(agent),
        agentId: agent.id,
        taskId: createLocalSessionId(Crypto.randomUUID),
      }),
    );
  };
  const close = () => {
    void haptics.impact("soft");
    router.back();
  };

  return (
    <SettingsContent>
      <Stack.Screen options={{ title: t("mobile.server.threads.new") }} />
      {isAndroid ? (
        <AndroidHeaderButton placement="left" icon={X} accessibilityLabel={t("common.close")} onPress={close} />
      ) : (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel={t("common.close")} onPress={close}>
            {t("common.close")}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      {isIOS ? (
        <Stack.SearchBar
          placeholder={t("common.search")}
          autoCapitalize="none"
          hideWhenScrolling={false}
          // In a sheet, the header and its close button stay while the search has focus.
          hideNavigationBar={false}
          onChangeText={(event) => setSearch(event.nativeEvent.text)}
          onCancelButtonPress={() => setSearch("")}
        />
      ) : (
        // The Android blur header cannot draw a `Stack.SearchBar`, so the field is in the content.
        <SheetFormField
          label={t("common.search")}
          hideLabel
          appearance="soft"
          placeholder={t("common.search")}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          value={search}
          onChangeText={setSearch}
        />
      )}
      {agents.length === 0 ? (
        <SettingsNote>{t("mobile.server.threads.noAgents")}</SettingsNote>
      ) : matches.length === 0 ? (
        <SettingsNote>{t("mobile.server.threads.noMatches")}</SettingsNote>
      ) : (
        <SettingsSection title={t("mobile.server.threads.chooseAgent")}>
          {matches.map((agent) => {
            const title = agent.title.trim();
            const name = serverName?.(agent);
            return (
              <SettingsRow
                key={`${agent.serverId}:${agent.id}`}
                accessibilityLabel={t("mobile.server.threads.agentLabel", { name: agent.name })}
                disabled={!supported}
                leading={<TaskAgentAvatar agent={agent} />}
                supportingText={supportingLine(t, title, name)}
                onPress={() => openDraft(agent)}
              >
                <Typography.Paragraph numberOfLines={1}>{agent.name}</Typography.Paragraph>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      )}
      {supported ? null : <SettingsNote>{t("mobile.server.threads.unsupported")}</SettingsNote>}
    </SettingsContent>
  );
}

function supportingLine(
  t: ReturnType<typeof useText>["t"],
  title: string,
  server: string | undefined,
): string | undefined {
  if (!server) return title || undefined;
  return title ? t("mobile.server.threads.pickerTitleServer", { title, server }) : server;
}

function TaskAgentAvatar({ agent }: { agent: MobileAgent }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <BloubAvatar
        agentId={agent.id}
        serverId={agent.serverId}
        hue={agent.avatarHue}
        color={agent.avatarColor}
        seed={agent.avatarSeed}
        size={AVATAR_SIZE}
        animateIdle={false}
      />
    </View>
  );
}
