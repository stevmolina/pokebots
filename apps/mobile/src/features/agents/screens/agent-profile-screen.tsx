import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { AgentCalmProfile } from "@/features/agents/screens/agent-calm-profile";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/**
 * The agent's profile, calm as a contact card: its face, name and one line about it, an "Edit" pill
 * that opens every setting, its newest sessions, its library, computer and routines, and its
 * notifications. Nothing moved away: the rest is behind "Edit".
 */
export function AgentProfileScreen() {
  const { t } = useText();
  const { agentId, serverId: serverParam } = useLocalSearchParams<{ agentId: string; serverId?: string }>();
  const workspace = useMobileWorkspace();
  const serverId = serverParam ?? workspace.activeServer.id;
  const agent = workspace.agents.find((candidate) => candidate.id === agentId && candidate.serverId === serverId);
  if (!agent)
    return (
      <SettingsContent>
        <Typography.Paragraph>{t("mobile.agent.edit.gone")}</Typography.Paragraph>
      </SettingsContent>
    );
  return <AgentCalmProfile agent={agent} />;
}

/** The agent's library: what it keeps. Its files, its memories and, for an admin, the shared tables. */
export function AgentLibraryScreen() {
  const { t } = useText();
  const { agentId, serverId: serverParam } = useLocalSearchParams<{ agentId: string; serverId?: string }>();
  const workspace = useMobileWorkspace();
  const serverId = serverParam ?? workspace.activeServer.id;
  const params = { agentId, serverId };
  const push = (
    pathname: "/agent-info/[agentId]/files" | "/agent-info/[agentId]/memories" | "/agent-info/[agentId]/tables",
  ) => {
    void haptics.impact("soft");
    router.push({ pathname, params });
  };
  return (
    <SettingsContent>
      <SettingsSection>
        <SettingsRow onPress={() => push("/agent-info/[agentId]/files")}>
          <Typography.Paragraph>{t("mobile.agent.info.files.title")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow onPress={() => push("/agent-info/[agentId]/memories")}>
          <Typography.Paragraph>{t("mobile.agent.info.memories.title")}</Typography.Paragraph>
        </SettingsRow>
        {workspace.canManageSharedTables(serverId) ? (
          <SettingsRow onPress={() => push("/agent-info/[agentId]/tables")}>
            <Typography.Paragraph>{t("mobile.agent.tables.title")}</Typography.Paragraph>
          </SettingsRow>
        ) : null}
      </SettingsSection>
    </SettingsContent>
  );
}
