import { Typography } from "heroui-native";
import { View } from "react-native";
import { ChannelBridgeSignIn } from "@/features/channels/components/channel-bridge-sign-in";
import { SettingsSection } from "@/features/settings/components/settings-content";

/** A failed request, in the words of the host. */
export function RoomError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View className="px-4">
      <Typography.Paragraph accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-danger-text">
        {message}
      </Typography.Paragraph>
    </View>
  );
}

/** For a server with no Rooms sign-in. */
export function RoomSignIn({ serverId }: { serverId: string }) {
  return (
    <SettingsSection>
      <ChannelBridgeSignIn serverId={serverId} />
    </SettingsSection>
  );
}
