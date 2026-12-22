import type { SharedRoomView } from "@pokebots/contracts/shared-rooms";
import { SHARED_ROOM_ALIAS_LIMIT } from "@pokebots/contracts/shared-rooms-decoding";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Copy from "lucide-react-native/icons/copy";
import Link2Off from "lucide-react-native/icons/link-2-off";
import Pencil from "lucide-react-native/icons/pencil";
import Share2 from "lucide-react-native/icons/share-2";
import { useState } from "react";
import { Share } from "react-native";
import { useChannel } from "@/features/channels/components/use-channels";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { currentText, useText } from "@/shared/lib/text";
import { RoomIdentityRow } from "../components/room-identity-row";
import { invitees, RoomPeopleField } from "../components/room-people-field";
import { RoomError, RoomSignIn } from "../components/room-sheet-parts";
import { INVITE_FAILURE_LABEL, type PeopleChip } from "../model/shared-room";
import { useRoomAction } from "../model/use-room-action";
import { useRoomPeople } from "../model/use-room-people";
import { useRefreshSharedRooms, useSharedRoomState } from "../model/use-shared-rooms";

export function RoomInviteScreen() {
  const { channelId = "", serverId = "" } = useLocalSearchParams<{ channelId?: string; serverId?: string }>();
  const { t } = useText();
  const room = useChannel(serverId, channelId).summary?.room;
  if (!room || room.connection === "removed")
    return (
      <SheetScrollView>
        <SettingsNote>{t("mobile.channel.room.gone")}</SettingsNote>
      </SheetScrollView>
    );
  return <RoomInvite serverId={serverId} channelId={channelId} room={room} />;
}

function RoomInvite({ serverId, channelId, room }: { serverId: string; channelId: string; room: SharedRoomView }) {
  const { t } = useText();
  const { channelStore } = useMobileWorkspaceActions();
  const state = useSharedRoomState(serverId);
  const refreshState = useRefreshSharedRooms();
  const { links, refresh } = useRoomPeople(serverId, channelId, room);
  const [chips, setChips] = useState<PeopleChip[]>([]);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [alias, setAlias] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { pending, error, run } = useRoomAction();
  const me = state.data?.me;
  const people = invitees(chips, text);

  async function send() {
    let missed = "";
    const done = await run(async () => {
      const result = await channelStore.sharedRooms(serverId, { kind: "invite", channelId, people });
      const copy = currentText();
      missed = (result.failed ?? [])
        .map((entry) => `${entry.value}: ${copy.t(INVITE_FAILURE_LABEL[entry.reason])}`)
        .join("\n");
    });
    if (!done) return;
    void refresh();
    setChips([]);
    setText("");
    setFailed(missed || null);
    // Everyone got an invitation, so the room settings show them.
    if (!missed) router.back();
  }

  async function withLink(use: (link: string) => Promise<unknown>) {
    await run(async () => {
      const result = await channelStore.sharedRooms(serverId, { kind: "link", channelId });
      if (!result.link) throw new Error(t("mobile.channel.room.failed"));
      await use(result.link);
      void refresh();
    });
  }

  async function saveAlias() {
    const next = (alias ?? "").trim().replace(/^@/u, "");
    if (!next) return;
    const done = await run(() => channelStore.sharedRooms(serverId, { kind: "alias", alias: next }));
    if (!done) return;
    setAlias(null);
    void refreshState(serverId);
  }

  return (
    <SheetScrollView
      contentContainerClassName="gap-5 px-5 pt-5 pb-safe-offset-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <SheetSaveAction
        dirty={people.length > 0}
        canSave={!pending}
        pending={pending}
        label={t("mobile.channel.room.sendInvites")}
        onSave={() => void send()}
      />
      <RoomPeopleField
        serverId={serverId}
        chips={chips}
        text={text}
        onChipsChange={setChips}
        onTextChange={(next) => {
          setText(next);
          setFailed(null);
        }}
        disabled={pending}
      />
      <RoomError message={error ?? failed} />
      {state.data && !state.data.connected ? <RoomSignIn serverId={serverId} /> : null}
      <SettingsSection>
        <SettingsRow
          leading={<RowIcon icon={copied ? Check : Copy} />}
          disclosure={false}
          disabled={pending}
          onPress={() =>
            void withLink(async (link) => {
              await Clipboard.setStringAsync(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            })
          }
        >
          <Typography.Paragraph>{t(copied ? "common.copied" : "mobile.server.members.copyLink")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow
          leading={<RowIcon icon={Share2} />}
          disclosure={false}
          disabled={pending}
          onPress={() => void withLink((link) => Share.share({ message: link }))}
        >
          <Typography.Paragraph>{t("mobile.channel.room.shareLink")}</Typography.Paragraph>
        </SettingsRow>
        {links > 0 && room.role === "owner" ? (
          <SettingsRow
            leading={<RowIcon icon={Link2Off} tone="danger" />}
            disclosure={false}
            disabled={pending}
            onPress={() =>
              void run(async () => {
                await channelStore.sharedRooms(serverId, { kind: "revoke-links", channelId });
                await refresh();
              })
            }
          >
            <Typography.Paragraph className="text-danger-text">
              {t("mobile.channel.room.stopLinks")}
            </Typography.Paragraph>
          </SettingsRow>
        ) : null}
      </SettingsSection>
      {me && room.features.includes("handles") ? (
        <SettingsSection>
          <RoomIdentityRow me={me} />
          {alias === null ? (
            <SettingsRow
              leading={<RowIcon icon={Pencil} />}
              disclosure={false}
              disabled={pending}
              onPress={() => setAlias(me.handle ?? "")}
            >
              <Typography.Paragraph>{t("mobile.channel.room.chooseAlias")}</Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      ) : null}
      {alias !== null ? (
        <SheetFormField
          label={t("mobile.channel.room.alias")}
          appearance="soft"
          autoFocus
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          returnKeyType="done"
          maxLength={SHARED_ROOM_ALIAS_LIMIT}
          editable={!pending}
          value={alias}
          onChangeText={setAlias}
          onSubmitEditing={() => void saveAlias()}
        />
      ) : null}
    </SheetScrollView>
  );
}
