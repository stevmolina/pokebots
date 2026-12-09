import { router } from "expo-router";
import { Typography } from "heroui-native";
import { SettingsNote, SettingsRow } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { useText } from "@/shared/lib/text";

export function ChannelBridgeSignIn({ serverId }: { serverId: string }) {
  const { t } = useText();
  const canSignIn = useMobileWorkspaceSelector((workspace) => workspace.canRelayMcpSignIn(serverId));
  if (!canSignIn) return <SettingsNote>{t("mobile.channel.bridge.notConnected")}</SettingsNote>;
  return (
    <SettingsRow
      supportingText={t("mobile.channel.bridge.notConnected")}
      onPress={() => router.push({ pathname: "/server-marketplace", params: { serverId } })}
    >
      <Typography.Paragraph>{t("rooms.signIn")}</Typography.Paragraph>
    </SettingsRow>
  );
}
