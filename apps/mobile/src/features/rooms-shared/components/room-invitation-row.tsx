import { router } from "expo-router";
import { Typography } from "heroui-native";
import { Pressable, View } from "react-native";
import { ChannelIconTile } from "@/features/channels/components/channel-avatar";
import { DEFAULT_CHANNEL_ICON_HUE } from "@/features/channels/model/channel-icons";
import { useCalmRows } from "@/features/design-preview/model/calm-look";
import { previewSize, previewType } from "@/features/design-preview/model/preview-tokens";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import type { WaitingInvitation } from "../model/use-shared-rooms";

/** An invitation that waits, at the top of the chat list, in the size and type of a chat row. */
export function RoomInvitationRow({ invitation }: { invitation: WaitingInvitation }) {
  const { t } = useText();
  const calm = useCalmRows();
  const calmColors = useCalmColors();
  const line = t("mobile.channel.room.invites", { name: invitation.from.name });
  const picture = (
    <ChannelIconTile name="globe" hue={DEFAULT_CHANNEL_ICON_HUE} size={calm ? previewSize.rowAvatar : 54} />
  );
  const dot = <View className="size-2.5 rounded-full bg-accent" />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${invitation.roomName}, ${line}`}
      onPress={() => {
        void haptics.impact("soft");
        router.push({
          pathname: "/room-invitation",
          params: { invitationId: invitation.id, serverId: invitation.serverId },
        });
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.58 : 1 })}
    >
      {calm ? (
        <View
          style={{
            minHeight: previewSize.rowHeight,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: previewSize.rowAvatarInset,
            paddingRight: previewSize.rowTrailingInset,
          }}
        >
          {picture}
          <View style={{ flex: 1, minWidth: 0, marginLeft: previewSize.rowTextGap }}>
            <Typography
              numberOfLines={1}
              style={[previewType.rowTitle, { color: calmColors.title, fontWeight: "600" }]}
            >
              {invitation.roomName}
            </Typography>
            <Typography numberOfLines={1} style={[previewType.rowPreview, { color: calmColors.preview }]}>
              {line}
            </Typography>
          </View>
          <View style={{ marginLeft: previewSize.rowTrailingGap }}>{dot}</View>
        </View>
      ) : (
        <View className="min-h-20 flex-row items-center gap-3 px-5 py-1">
          {picture}
          <View className="min-w-0 flex-1 gap-0.5">
            <Typography.Paragraph className="font-semibold" numberOfLines={1} style={typeScale.rowTitle}>
              {invitation.roomName}
            </Typography.Paragraph>
            <Typography.Paragraph className="text-text-secondary" numberOfLines={1} style={typeScale.preview}>
              {line}
            </Typography.Paragraph>
          </View>
          {dot}
        </View>
      )}
    </Pressable>
  );
}
