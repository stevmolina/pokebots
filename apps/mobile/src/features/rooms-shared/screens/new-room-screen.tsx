import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import { router, useLocalSearchParams } from "expo-router";
import { Button } from "heroui-native";
import { useState } from "react";
import { Alert } from "react-native";
import { SettingsNote } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";
import { RoomBotsChoice, toggled } from "../components/room-bots-choice";
import { invitees, RoomPeopleField } from "../components/room-people-field";
import { RoomServerSection } from "../components/room-server-section";
import { RoomError, RoomSignIn } from "../components/room-sheet-parts";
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
  const [chosen, setChosen] = useState<string[]>(params.agentId ? [params.agentId] : []);
  const [guests, setGuests] = useState<SharedRoomGuests>("answer");
  const [disconnected, setDisconnected] = useState(false);
  const { pending, error, run } = useRoomAction();
  const canCreate = Boolean(name.trim() && serverId) && !pending;

  async function create() {
    if (!canCreate) return;
    let channelId: string | undefined;
    let failed = "";
    const done = await run(async () => {
      const people = invitees(chips, text);
      const result = await channelStore.sharedRooms(serverId, {
        kind: "create",
        name: name.trim(),
        people,
        agentIds: chosen,
        guests,
      });
      setDisconnected(!result.connected);
      if (!result.connected) return;
      if (!result.channelId) throw new Error(t("mobile.channel.room.failed"));
      channelId = result.channelId;
      const copy = currentText();
      failed = (result.failed ?? [])
        .map((entry) => `${entry.value}: ${copy.t(INVITE_FAILURE_LABEL[entry.reason])}`)
        .join("\n");
    });
    if (!done || !channelId) return;
    void refresh(serverId);
    router.replace({ pathname: "/channel/[channelId]", params: { channelId, serverId } });
    // The room exists. The people who got no invitation can be asked again from its settings.
    if (failed) Alert.alert(currentText().t("mobile.channel.room.notInvited"), failed);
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
        onSave={() => void create()}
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
          setChosen([]);
          // A contact belongs to the account of one server.
          setChips((current) => current.filter((chip) => "address" in chip.invitee));
        }}
      />
      <RoomBotsChoice
        serverId={serverId}
        chosen={chosen}
        onToggle={(id) => setChosen((current) => toggled(current, id))}
        guests={guests}
        onGuestsChange={setGuests}
        disabled={pending}
      />
      {disconnected ? <RoomSignIn serverId={serverId} /> : null}
      <RoomError message={error} />
      <Button
        variant="ghost"
        className="self-center"
        isDisabled={pending}
        onPress={() => {
          void haptics.impact("soft");
          router.push({ pathname: "/new-room/link", params: { serverId } });
        }}
      >
        <Button.Label>{t("mobile.channel.room.joinWithLink")}</Button.Label>
      </Button>
    </SheetScrollView>
  );
}
