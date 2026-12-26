import { SHARED_ROOM_DEFAULT_SETTINGS } from "@pokebots/contracts/shared-rooms";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useState } from "react";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { useText } from "@/shared/lib/text";
import { RoomBotsChoice, useRoomBots } from "../components/room-bots-choice";
import { RoomServerSection } from "../components/room-server-section";
import { RoomError, RoomSignIn } from "../components/room-sheet-parts";
import { useRoomAction } from "../model/use-room-action";
import { useRefreshSharedRooms, useSharedRoomServers } from "../model/use-shared-rooms";

/** "Join with a link", the second page of the new room sheet. */
export function JoinRoomLinkScreen() {
  const { t } = useText();
  const { serverId = "" } = useLocalSearchParams<{ serverId?: string }>();
  const { channelStore } = useMobileWorkspaceActions();
  const refresh = useRefreshSharedRooms();
  const [link, setLink] = useState("");
  const bots = useRoomBots(serverId);
  const servers = useSharedRoomServers().filter((server) => server.id === serverId);
  const [disconnected, setDisconnected] = useState(false);
  const { pending, error, run } = useRoomAction();
  const canJoin = Boolean(link.trim() && serverId) && !pending;

  async function join() {
    if (!canJoin) return;
    let channelId: string | undefined;
    const done = await run(async () => {
      const result = await channelStore.sharedRooms(serverId, {
        kind: "join",
        link: link.trim(),
        agentIds: bots.chosen,
        guests: SHARED_ROOM_DEFAULT_SETTINGS.guests,
      });
      setDisconnected(!result.connected);
      if (!result.connected) return;
      if (!result.channelId) throw new Error(t("mobile.channel.room.failed"));
      channelId = result.channelId;
    });
    if (!done || !channelId) return;
    void refresh(serverId);
    router.replace({ pathname: "/channel/[channelId]", params: { channelId, serverId } });
  }

  return (
    <SheetScrollView
      contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <SheetSaveAction
        dirty={link.length > 0}
        canSave={canJoin}
        pending={pending}
        label={t(bots.chosen.length ? "mobile.channel.room.join" : "mobile.channel.room.joinWithoutBots")}
        onSave={() => void join()}
      />
      <SheetFormField
        label={t("mobile.channel.bridge.joinInvite")}
        appearance="soft"
        placeholder={t("mobile.channel.bridge.joinInvitePlaceholder")}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!pending}
        value={link}
        onChangeText={setLink}
      />
      <RoomServerSection servers={servers} value={serverId} />
      <Typography.Paragraph type="body-xs" align="center" className="px-4 text-grouped-secondary">
        {t("mobile.channel.room.joinHistory")}
      </Typography.Paragraph>
      {disconnected ? <RoomSignIn serverId={serverId} /> : null}
      <RoomError message={error} />
      <RoomBotsChoice serverId={serverId} chosen={bots.chosen} onToggle={bots.toggle} />
    </SheetScrollView>
  );
}
