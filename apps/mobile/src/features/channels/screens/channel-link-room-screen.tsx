import type { ChannelBridgeRoom } from "@pokebots/contracts/channel-bridge";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { ChannelBridgeSignIn } from "../components/channel-bridge-sign-in";
import { useChannels } from "../components/use-channels";

/**
 * Channel info > Link to a room: a new room named after the channel, or a room of the server's Rooms
 * account. The link starts at once, and the page goes back to the channel info.
 */
export function ChannelLinkRoomScreen() {
  const { t, errorMessage } = useText();
  const params = useLocalSearchParams<{ serverId: string; channelId: string }>();
  const state = useChannels(params.serverId);
  const channel = state.channels.find((candidate) => candidate.id === params.channelId);
  const [rooms, setRooms] = useState<ChannelBridgeRoom[] | null>(null);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const store = state.store;
  const focused = useIsFocused();
  const serverId = params.serverId;
  useEffect(() => {
    if (!focused) return;
    let live = true;
    store
      .bridge(serverId, { kind: "rooms" })
      .then((result) => {
        if (!live) return;
        setConnected(result.connected);
        setRooms(result.rooms ?? []);
      })
      .catch((cause: unknown) => {
        if (live) setError(errorMessage(cause, t("mobile.channel.bridge.failed")));
      });
    return () => {
      live = false;
    };
  }, [focused, store, serverId, errorMessage, t]);
  const roomName = channel ? channel.title.trim() || channel.name : "";
  async function link(roomId: string | null) {
    if (busy || !channel) return;
    setBusy(true);
    setError(null);
    try {
      const result = await store.bridge(
        serverId,
        roomId ? { kind: "link", channelId: channel.id, roomId } : { kind: "create", channelId: channel.id, roomName },
      );
      if (!result.connected) {
        setConnected(false);
        return;
      }
      void haptics.notification("success");
      router.back();
    } catch (cause) {
      void haptics.notification("error");
      setError(errorMessage(cause, t("mobile.channel.bridge.failed")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsContent>
      {!connected ? (
        <SettingsSection>
          <ChannelBridgeSignIn serverId={serverId} />
        </SettingsSection>
      ) : (
        <SettingsSection footer={t("mobile.channel.bridge.privacy")}>
          <SettingsRow
            disabled={busy || !channel}
            supportingText={t("mobile.channel.bridge.newRoomHint", { name: roomName })}
            onPress={() => void link(null)}
          >
            <Typography.Paragraph>{t("mobile.channel.bridge.newRoom")}</Typography.Paragraph>
          </SettingsRow>
          {(rooms ?? []).map((room) => (
            <SettingsRow
              key={room.id}
              disabled={busy || !channel}
              supportingText={t("mobile.channel.bridge.existingRoomHint")}
              onPress={() => void link(room.id)}
            >
              <Typography.Paragraph>{room.name}</Typography.Paragraph>
            </SettingsRow>
          ))}
        </SettingsSection>
      )}
      {error ? (
        <Typography.Paragraph accessibilityRole="alert" className="px-4 text-danger-text">
          {error}
        </Typography.Paragraph>
      ) : null}
    </SettingsContent>
  );
}
