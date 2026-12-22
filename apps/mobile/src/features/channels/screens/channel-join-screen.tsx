import { canAdministerServer } from "@pokebots/contracts/ipc";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useMemo, useState } from "react";
import { AgentChoiceRow } from "@/features/agents/components/agent-choice-list";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { BridgedServerMark } from "../components/bridged-server-mark";
import { ChannelBridgeSignIn } from "../components/channel-bridge-sign-in";

/**
 * Join a shared channel: an invite link to a room on Rooms, the server that gets the channel (one
 * where this person is an owner or admin and the host links channels), and the agents that join.
 */
export function ChannelJoinScreen() {
  const { t, errorMessage } = useText();
  const { channelStore } = useMobileWorkspaceActions();
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const canBridge = useMobileWorkspaceSelector((current) => current.canBridgeChannels);
  const canShareRooms = useMobileWorkspaceSelector((current) => current.canShareRooms);
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const targets = useMemo(
    () =>
      servers.filter(
        (server) =>
          canAdministerServer(server.role) &&
          canBridge(server.id) &&
          !(server.role === "owner" && canShareRooms(server.id)),
      ),
    [servers, canBridge, canShareRooms],
  );
  const [invite, setInvite] = useState("");
  const [serverId, setServerId] = useState(() => targets[0]?.id ?? "");
  const [chosen, setChosen] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disconnectedServerId, setDisconnectedServerId] = useState<string | null>(null);
  const choices = useMemo(() => agents.filter((agent) => agent.serverId === serverId), [agents, serverId]);
  const canJoin = Boolean(invite.trim() && serverId && chosen.length) && !pending;
  async function join() {
    if (!canJoin) return;
    setPending(true);
    setError(null);
    setDisconnectedServerId(null);
    try {
      const result = await channelStore.bridge(serverId, { kind: "join", invite: invite.trim(), agentIds: chosen });
      if (!result.connected) {
        setDisconnectedServerId(serverId);
        void haptics.notification("error");
        return;
      }
      if (!result.channelId) throw new Error(t("mobile.channel.bridge.failed"));
      void haptics.notification("success");
      router.replace({ pathname: "/channel/[channelId]", params: { channelId: result.channelId, serverId } });
    } catch (cause) {
      void haptics.notification("error");
      setError(errorMessage(cause, t("mobile.channel.bridge.failed")));
    } finally {
      setPending(false);
    }
  }
  return (
    <SheetScrollView
      className="bg-sheet"
      contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <SheetSaveAction
        dirty
        canSave={canJoin}
        pending={pending}
        label={t("mobile.channel.bridge.join", { count: chosen.length })}
        onSave={() => void join()}
      />
      {targets.length === 0 ? (
        <SettingsNote>{t("mobile.channel.bridge.joinNoServer")}</SettingsNote>
      ) : (
        <>
          <SheetFormField
            label={t("mobile.channel.bridge.joinInvite")}
            appearance="soft"
            placeholder={t("mobile.channel.bridge.joinInvitePlaceholder")}
            autoCapitalize="none"
            autoCorrect={false}
            value={invite}
            onChangeText={setInvite}
          />
          <SettingsSection title={t("mobile.channel.bridge.joinServer")}>
            {targets.map((server) => (
              <SettingsRow
                key={server.id}
                leading={<BridgedServerMark serverKey={`local-${server.id}`} name={server.name} size={24} />}
                checked={server.id === serverId}
                supportingText={t("mobile.channel.bridge.joinServerHint")}
                onPress={() => {
                  void haptics.selection();
                  setServerId(server.id);
                  setChosen([]);
                }}
              >
                <Typography.Paragraph>{server.name}</Typography.Paragraph>
              </SettingsRow>
            ))}
          </SettingsSection>
          <SettingsSection
            title={t("mobile.channel.bridge.joinAgents")}
            footer={t("mobile.channel.bridge.joinPrivacy")}
          >
            {choices.map((agent) => (
              <AgentChoiceRow
                key={agent.id}
                id={agent.id}
                name={agent.name}
                serverId={agent.serverId}
                avatarSeed={agent.avatarSeed}
                avatarHue={agent.avatarHue}
                avatarColor={agent.avatarColor}
                selected={chosen.includes(agent.id)}
                onToggle={(id) =>
                  setChosen((current) =>
                    current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
                  )
                }
              />
            ))}
          </SettingsSection>
        </>
      )}
      {disconnectedServerId === serverId ? (
        <SettingsSection>
          <ChannelBridgeSignIn serverId={serverId} />
        </SettingsSection>
      ) : null}
      {error ? (
        <Typography.Paragraph accessibilityRole="alert" className="text-danger-text">
          {error}
        </Typography.Paragraph>
      ) : null}
    </SheetScrollView>
  );
}
