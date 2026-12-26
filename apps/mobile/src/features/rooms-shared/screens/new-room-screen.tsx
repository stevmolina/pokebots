import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { SHARED_ROOM_DEFAULT_SETTINGS } from "@pokebots/contracts/shared-rooms";
import { router, useLocalSearchParams } from "expo-router";
import { Button } from "heroui-native";
import { useState } from "react";
import { SettingsNote } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";
import { RoomBotsChoice, useRoomBots } from "../components/room-bots-choice";
import { RoomPeopleField } from "../components/room-people-field";
import { RoomServerSection } from "../components/room-server-section";
import { RoomError, RoomSignIn } from "../components/room-sheet-parts";
import { roomInviteDraft, roomInviteFailures } from "../model/room-invite-draft";
import { reachableRoomServers } from "../model/room-machines";
import { INVITE_FAILURE_LABEL, type PeopleChip } from "../model/shared-room";
import { useRoomAction } from "../model/use-room-action";
import { useRefreshSharedRooms, useSharedRoomServers } from "../model/use-shared-rooms";

export function NewRoomScreen() {
  const { t } = useText();
  // `agentId`: "New shared room with <agent>" from that agent's chat.
  const params = useLocalSearchParams<{ serverId?: string; agentId?: string }>();
  const { channelStore } = useMobileWorkspaceActions();
  const refresh = useRefreshSharedRooms();
  const owned = useSharedRoomServers();
  // A server that does not answer is no choice, apart from the one that the person opened this for.
  const reachable = reachableRoomServers(owned);
  const servers = owned.filter((server) => server.id === params.serverId || reachable.includes(server));
  const [pickedServer, setPickedServer] = useState(params.serverId ?? "");
  const serverId = servers.some((server) => server.id === pickedServer) ? pickedServer : (servers[0]?.id ?? "");
  const [name, setName] = useState("");
  const [chips, setChips] = useState<PeopleChip[]>([]);
  const [text, setText] = useState("");
  const bots = useRoomBots(serverId, params.agentId ? [params.agentId] : []);
  const [disconnected, setDisconnected] = useState(false);
  const [created, setCreated] = useState<{ channelId: string; serverId: string } | null>(null);
  const [failed, setFailed] = useState("");
  const draft = roomInviteDraft(chips, text);
  const { pending, error, run } = useRoomAction();
  const canCreate = Boolean(name.trim() && serverId) && !pending;

  function openRoom(room: { channelId: string; serverId: string }) {
    router.replace({ pathname: "/channel/[channelId]", params: room });
  }

  async function createOrRetry() {
    if (created ? !draft.length : !canCreate) return;
    await run(async () => {
      const target = created?.serverId ?? serverId;
      const people = draft.map((chip) => chip.invitee);
      const result = await channelStore.sharedRooms(
        target,
        created
          ? { kind: "invite", channelId: created.channelId, people }
          : {
              kind: "create",
              name: name.trim(),
              people,
              agentIds: bots.chosen,
              guests: SHARED_ROOM_DEFAULT_SETTINGS.guests,
            },
      );
      setDisconnected(!result.connected);
      if (!result.connected) throw new Error(t("mobile.channel.room.failed"));
      const channelId = created?.channelId ?? result.channelId;
      if (!channelId) throw new Error(t("mobile.channel.room.failed"));
      const room = { channelId, serverId: target };
      const failures = roomInviteFailures(draft, result.failed ?? []);
      void refresh(target);
      if (failures.length === 0) {
        openRoom(room);
        return;
      }
      const copy = currentText();
      setCreated(room);
      setChips(failures.flatMap((entry) => entry.chip ?? []));
      setText("");
      setFailed(failures.map((entry) => `${entry.label}: ${copy.t(INVITE_FAILURE_LABEL[entry.reason])}`).join("\n"));
    });
  }

  if (created) {
    return (
      <SheetScrollView contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5" keyboardShouldPersistTaps="handled">
        <SheetSaveAction
          dirty={draft.length > 0}
          canSave={!pending}
          pending={pending}
          label={t("common.retry")}
          onSave={() => void createOrRetry()}
        />
        <SettingsNote>{t("mobile.channel.room.notInvited")}</SettingsNote>
        <RoomError message={error ?? failed} />
        {disconnected ? <RoomSignIn serverId={created.serverId} /> : null}
        <RoomPeopleField
          serverId={created.serverId}
          chips={chips}
          text={text}
          onChipsChange={setChips}
          onTextChange={setText}
          disabled={pending}
        />
        <Button isDisabled={pending} onPress={() => openRoom(created)}>
          <Button.Label>{t("mobile.channel.room.openCreatedRoom")}</Button.Label>
        </Button>
      </SheetScrollView>
    );
  }

  if (!serverId)
    return (
      <SheetScrollView>
        <SettingsNote>{t("mobile.channel.room.unavailable")}</SettingsNote>
      </SheetScrollView>
    );

  return (
    <SheetScrollView
      contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <SheetSaveAction
        dirty={name.length > 0}
        canSave={canCreate}
        pending={pending}
        label={t("mobile.channel.room.create")}
        onSave={() => void createOrRetry()}
      />
      <SheetFormField
        label={t("mobile.channel.form.name")}
        appearance="soft"
        placeholder={t("mobile.channel.form.namePlaceholder")}
        maxLength={INPUT_LIMITS.agentName}
        editable={!pending}
        value={name}
        onChangeText={setName}
      />
      <RoomPeopleField
        key={`people:${serverId}`}
        serverId={serverId}
        chips={chips}
        text={text}
        onChipsChange={setChips}
        onTextChange={setText}
        disabled={pending}
      />
      <RoomServerSection
        servers={servers}
        value={serverId}
        onChange={(next) => {
          setPickedServer(next);
          bots.reset();
          // A contact belongs to the account of one server.
          setChips((current) => current.filter((chip) => "address" in chip.invitee));
        }}
      />
      {disconnected ? <RoomSignIn serverId={serverId} /> : null}
      <RoomError message={error} />
      <Button
        variant="ghost"
        className="self-start"
        isDisabled={pending}
        onPress={() => {
          void haptics.impact("soft");
          router.push({ pathname: "/new-room/link", params: { serverId } });
        }}
      >
        <Button.Label>{t("mobile.channel.room.joinWithLink")}</Button.Label>
      </Button>
      <RoomBotsChoice key={serverId} serverId={serverId} chosen={bots.chosen} onToggle={bots.toggle} />
    </SheetScrollView>
  );
}
