import type { ChannelSummary } from "@pokebots/contracts/ipc";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import Copy from "lucide-react-native/icons/copy";
import Globe from "lucide-react-native/icons/globe";
import Link2 from "lucide-react-native/icons/link-2";
import Link2Off from "lucide-react-native/icons/link-2-off";
import { useState } from "react";
import { Alert, View } from "react-native";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";
import type { MobileChannelStore } from "../model/channel-store";
import { BridgedServerMark } from "./bridged-server-mark";
import { ChannelBridgeSignIn } from "./channel-bridge-sign-in";

/**
 * "Share across servers" in the channel info: the link of the channel to a room on Rooms, so people
 * and agents on other Pokebots servers talk in it. Every member sees the link; an owner or admin
 * links, copies an invite link and unlinks.
 */
export function ChannelBridgeSection({
  serverId,
  serverName,
  channel,
  memberNames,
  store,
  canManage,
  disabled,
}: {
  serverId: string;
  serverName: string;
  channel: ChannelSummary;
  memberNames: string[];
  store: MobileChannelStore;
  canManage: boolean;
  disabled: boolean;
}) {
  const { t, errorMessage } = useText();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const bridge = channel.bridge;
  async function run(action: () => Promise<boolean>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNeedsSignIn(false);
    try {
      if (await action()) void haptics.notification("success");
    } catch (cause) {
      void haptics.notification("error");
      setError(errorMessage(cause, t("mobile.channel.bridge.failed")));
    } finally {
      setBusy(false);
    }
  }
  if (!bridge)
    return (
      <SettingsSection
        title={t("mobile.channel.bridge.section")}
        footer={canManage ? t("mobile.channel.bridge.intro") : t("mobile.channel.bridge.adminOnly")}
      >
        {canManage ? (
          <SettingsRow
            leading={<RowIcon icon={Link2} />}
            disabled={disabled}
            onPress={() => {
              void haptics.impact("soft");
              router.push({
                pathname: "/channel-info/[channelId]/link-room",
                params: { channelId: channel.id, serverId },
              });
            }}
          >
            <Typography.Paragraph>{t("mobile.channel.bridge.link")}</Typography.Paragraph>
          </SettingsRow>
        ) : null}
      </SettingsSection>
    );
  const members = memberNames.length + bridge.servers.reduce((sum, server) => sum + server.members.length, 0);
  return (
    <SettingsSection title={t("mobile.channel.bridge.section")} footer={error ?? t("mobile.channel.bridge.note")}>
      <SettingsRow
        leading={<RowIcon icon={Globe} />}
        disclosure={false}
        supportingText={t("mobile.channel.bridge.roomSummary", {
          servers: t("mobile.channel.bridge.serverCount", { count: bridge.servers.length + 1 }),
          members: t("mobile.channel.bridge.memberCount", { count: members }),
        })}
      >
        <Typography.Paragraph>{bridge.roomName}</Typography.Paragraph>
      </SettingsRow>
      {bridge.paused ? (
        <View className="px-4 py-3">
          <Typography.Paragraph type="body-sm" className="text-warning">
            {t("mobile.channel.bridge.paused")}
          </Typography.Paragraph>
        </View>
      ) : null}
      <SettingsRow
        leading={<BridgedServerMark serverKey={`local-${serverId}`} name={serverName} size={22} />}
        disclosure={false}
        supportingText={memberNames.join(", ")}
        value={t("mobile.channel.bridge.thisServer")}
      >
        <Typography.Paragraph>{serverName}</Typography.Paragraph>
      </SettingsRow>
      {bridge.servers.map((server) => (
        <SettingsRow
          key={server.key}
          leading={<BridgedServerMark serverKey={server.key} name={server.name} size={22} />}
          disclosure={false}
          supportingText={server.members.join(", ")}
        >
          <Typography.Paragraph>{server.name}</Typography.Paragraph>
        </SettingsRow>
      ))}
      {canManage && needsSignIn ? <ChannelBridgeSignIn serverId={serverId} /> : null}
      {canManage ? (
        <SettingsRow
          leading={<RowIcon icon={Copy} />}
          disabled={disabled || busy}
          disclosure={false}
          onPress={() =>
            void run(async () => {
              const result = await store.bridge(serverId, { kind: "invite", channelId: channel.id });
              if (!result.connected) {
                setNeedsSignIn(true);
                return false;
              }
              if (!result.invite) throw new Error(t("mobile.channel.bridge.failed"));
              await Clipboard.setStringAsync(result.invite);
              setCopied(true);
              return true;
            })
          }
        >
          <Typography.Paragraph>
            {copied ? t("mobile.channel.bridge.copied") : t("mobile.channel.bridge.copyInvite")}
          </Typography.Paragraph>
        </SettingsRow>
      ) : null}
      {canManage ? (
        <SettingsRow
          leading={<RowIcon icon={Link2Off} tone="danger" />}
          disabled={disabled || busy}
          disclosure={false}
          onPress={() => {
            const text = currentText();
            Alert.alert(text.t("mobile.channel.bridge.unlinkTitle"), text.t("mobile.channel.bridge.note"), [
              { text: text.t("common.cancel"), style: "cancel" },
              {
                text: text.t("mobile.channel.bridge.unlink"),
                style: "destructive",
                onPress: () =>
                  void run(async () => {
                    await store.bridge(serverId, { kind: "unlink", channelId: channel.id });
                    return true;
                  }),
              },
            ]);
          }}
        >
          <Typography.Paragraph className="text-danger-text">{t("mobile.channel.bridge.unlink")}</Typography.Paragraph>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}
