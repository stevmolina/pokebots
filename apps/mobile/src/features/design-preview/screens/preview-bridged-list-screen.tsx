import { useRouter } from "expo-router";
import { Typography } from "heroui-native";
import Link2 from "lucide-react-native/icons/link-2";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { ChannelIconTile } from "@/features/channels/components/channel-avatar";
import { haptics } from "@/shared/lib/haptics";
import { UnreadDot, usePreviewColors } from "../components/preview-parts";
import { usePreviewTime } from "../components/preview-time";
import { BRIDGED_LIST_CHANNELS, BRIDGED_TEXT } from "../model/preview-bridged-data";
import { previewSize as size, previewType as type } from "../model/preview-tokens";
import { PreviewChatListScreen, SectionLabel } from "./preview-chat-list-screen";

/** The preview chat list with a Channels block on top: the bridged channel row and a plain one. */
export function PreviewBridgedListScreen() {
  return <PreviewChatListScreen channels={<ChannelRows />} />;
}

function ChannelRows() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <SectionLabel
        name={BRIDGED_TEXT.channels}
        count={BRIDGED_LIST_CHANNELS.length}
        open={open}
        onPress={() => {
          void haptics.selection();
          setOpen((current) => !current);
        }}
      />
      {open ? BRIDGED_LIST_CHANNELS.map((channel) => <ChannelRow key={channel.id} channel={channel} />) : null}
    </>
  );
}

/**
 * A channel row with the metrics of an agent row. A shared channel has a small link mark after its
 * name; its preview names the sender, as in a group chat.
 */
function ChannelRow({ channel }: { channel: (typeof BRIDGED_LIST_CHANNELS)[number] }) {
  const router = useRouter();
  const colors = usePreviewColors();
  const time = usePreviewTime();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={channel.shared ? `${channel.name}, ${BRIDGED_TEXT.shared}` : channel.name}
      onPress={() => {
        void haptics.selection();
        if (channel.shared) router.push("/design-preview/bridged/chat-a");
      }}
      style={({ pressed }) => ({
        height: size.rowHeight,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: size.rowAvatarInset,
        paddingRight: size.rowTrailingInset,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <ChannelIconTile name={channel.icon} hue={channel.hue} size={size.rowAvatar} />
      <View style={{ flex: 1, marginLeft: size.rowTextGap }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: size.rowTrailingGap }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Typography numberOfLines={1} style={[type.rowTitle, { flexShrink: 1, color: colors.title }]}>
              {channel.name}
            </Typography>
            {channel.shared ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 6,
                  height: 20,
                  borderRadius: 10,
                  backgroundColor: colors.softFill,
                }}
              >
                <Link2 size={12} color={colors.preview} strokeWidth={2.2} />
                <Typography style={{ fontSize: 12, lineHeight: 15, color: colors.preview, fontWeight: "500" }}>
                  {BRIDGED_TEXT.shared}
                </Typography>
              </View>
            ) : null}
          </View>
          <Typography style={[type.rowTime, { color: colors.time }]}>{time.row(channel.minutesAgo)}</Typography>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: size.rowTrailingGap }}>
          <Typography numberOfLines={1} style={[type.rowPreview, { flex: 1, color: colors.preview }]}>
            {channel.preview}
          </Typography>
          <UnreadDot shown={channel.unread} />
        </View>
      </View>
    </Pressable>
  );
}
