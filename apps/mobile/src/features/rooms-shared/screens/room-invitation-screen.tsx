import { SHARED_ROOM_DEFAULT_SETTINGS } from "@pokebots/contracts/shared-rooms";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import { useState } from "react";
import { View } from "react-native";
import { SettingsNote } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { useText } from "@/shared/lib/text";
import { RoomBotsChoice, useRoomBots } from "../components/room-bots-choice";
import { RoomServerSection } from "../components/room-server-section";
import { RoomError, RoomSignIn } from "../components/room-sheet-parts";
import { useRoomAction } from "../model/use-room-action";
import { useRefreshSharedRooms, useSharedRoomInvitations, useSharedRoomServers } from "../model/use-shared-rooms";

/**
 * One sheet that brings a room to this server: an answer to an invitation, or, from the Rooms page,
 * "Open with my bots" for a room that this account is in already (`roomId`).
 */
export function RoomInvitationScreen() {
  const { t } = useText();
  const params = useLocalSearchParams<{
    invitationId?: string;
    roomId?: string;
    roomName?: string;
    serverId?: string;
  }>();
  const { channelStore } = useMobileWorkspaceActions();
  const refresh = useRefreshSharedRooms();
  const servers = useSharedRoomServers();
  const invitations = useSharedRoomInvitations();
  const invitation = invitations.find((item) => item.id === params.invitationId);
  const targets = invitation ? servers.filter((server) => invitation.serverIds.includes(server.id)) : servers;
  const [pickedServer, setPickedServer] = useState(params.serverId ?? "");
  const serverId = targets.some((server) => server.id === pickedServer) ? pickedServer : (targets[0]?.id ?? "");
  const bots = useRoomBots(serverId);
  const [disconnected, setDisconnected] = useState(false);
  const { pending, error, run } = useRoomAction();
  const roomName = invitation?.roomName ?? params.roomName;

  if (!roomName || !serverId)
    return (
      <SheetScrollView>
        <SettingsNote>{t("mobile.channel.room.invitationGone")}</SettingsNote>
      </SheetScrollView>
    );

  async function join() {
    let channelId: string | undefined;
    const done = await run(async () => {
      const choice = { agentIds: bots.chosen, guests: SHARED_ROOM_DEFAULT_SETTINGS.guests };
      const result = await channelStore.sharedRooms(
        serverId,
        invitation
          ? { kind: "accept", invitationId: invitation.id, ...choice }
          : { kind: "open", roomId: params.roomId ?? "", ...choice },
      );
      setDisconnected(!result.connected);
      if (!result.connected) return;
      if (!result.channelId) throw new Error(t("mobile.channel.room.failed"));
      channelId = result.channelId;
    });
    if (!done || !channelId) return;
    void refresh(serverId);
    router.replace({ pathname: "/channel/[channelId]", params: { channelId, serverId } });
  }

  async function decline() {
    if (!invitation) return;
    const done = await run(async () => {
      const result = await channelStore.sharedRooms(serverId, { kind: "decline", invitationId: invitation.id });
      setDisconnected(!result.connected);
      if (!result.connected) throw new Error(t("mobile.channel.room.failed"));
    });
    if (!done) return;
    void refresh(serverId);
    router.back();
  }

  return (
    <SheetScrollView contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5" keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: roomName }} />
      {invitation ? (
        <Typography.Paragraph align="center">
          {t("mobile.channel.room.invitesYou", { name: invitation.from.name })}
        </Typography.Paragraph>
      ) : null}
      <RoomServerSection
        servers={targets}
        value={serverId}
        onChange={(next) => {
          setPickedServer(next);
          bots.reset();
        }}
      />
      <Typography.Paragraph type="body-xs" align="center" className="px-4 text-grouped-secondary">
        {t(invitation ? "mobile.channel.room.joinHistory" : "mobile.channel.room.privacy")}
      </Typography.Paragraph>
      {disconnected ? <RoomSignIn serverId={serverId} /> : null}
      <RoomError message={error} />
      <View className="flex-row gap-3">
        {invitation ? (
          <Button variant="secondary" className="flex-1" isDisabled={pending} onPress={() => void decline()}>
            <Button.Label>{t("mobile.channel.room.decline")}</Button.Label>
          </Button>
        ) : null}
        <Button
          variant="primary"
          className="flex-1"
          isDisabled={pending}
          accessibilityState={{ busy: pending }}
          onPress={() => void join()}
        >
          {pending ? <Spinner size="sm" /> : null}
          <Button.Label>
            {t(bots.chosen.length ? "mobile.channel.room.join" : "mobile.channel.room.joinWithoutBots")}
          </Button.Label>
        </Button>
      </View>
      <RoomBotsChoice key={serverId} serverId={serverId} chosen={bots.chosen} onToggle={bots.toggle} />
    </SheetScrollView>
  );
}
