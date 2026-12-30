import {
  canLeaveSharedRoom,
  type SharedRoomPerson,
  type SharedRoomSettingsPatch,
  type SharedRoomView,
  sharedRoomAnyBotAllowsTasks,
  sharedRoomBotGuestOverride,
} from "@pokebots/contracts/shared-rooms";
import { router } from "expo-router";
import { Spinner, Typography } from "heroui-native";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import LogOut from "lucide-react-native/icons/log-out";
import UserPlus from "lucide-react-native/icons/user-plus";
import Users from "lucide-react-native/icons/users";
import { useMemo } from "react";
import { Alert, View } from "react-native";
import { useUniwind } from "uniwind";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";
import { useRoomAction } from "../model/use-room-action";
import { useRoomPeople } from "../model/use-room-people";
import { BotPermissionPicker } from "./bot-permission-picker";
import { GuestsRow } from "./room-bots-choice";
import { RoomError, RoomSignIn } from "./room-sheet-parts";

/**
 * The parts of the room settings that only a shared room has: its people, the invitations and what
 * my agents do there. An action whose service feature is missing is not shown.
 */
export function RoomSettings({
  serverId,
  channelId,
  room,
  memberIds,
  memberCount,
  canSetBotPermissions,
  onManageBots,
  disabled,
}: {
  serverId: string;
  channelId: string;
  room: SharedRoomView;
  /** The saved agent IDs of mine currently in this room. */
  memberIds: readonly string[];
  /** Current draft bot count shown on the manage-bots row. */
  memberCount: number;
  /** The host supports per-bot guest permissions (`shared-room-bot-permissions-v1`). */
  canSetBotPermissions: boolean;
  onManageBots: () => void;
  disabled: boolean;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { channelStore } = useMobileWorkspaceActions();
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const agentsById = useMemo(
    () => new Map(agents.filter((agent) => agent.serverId === serverId).map((agent) => [agent.id, agent])),
    [agents, serverId],
  );
  const { pending: busy, error, run } = useRoomAction();
  const invited = useRoomPeople(serverId, channelId, room);
  const members = room.features.includes("members");
  const removed = room.connection === "removed";
  const owner = room.role === "owner";
  const hasAgents = memberIds.length > 0;
  const locked = disabled || busy || removed;
  const settings = room.settings;
  const anyBotAllowsTasks = sharedRoomAnyBotAllowsTasks(settings, memberIds);
  // The owner has one pause, for every bot. Their own pause shows only while it is on.
  const ownPause = hasAgents && (!(owner && members) || settings.paused);
  const showRoomControls = !removed && ((hasAgents && !settings.together) || ownPause || (owner && members));
  const change = (next: SharedRoomSettingsPatch) =>
    void run(() => channelStore.sharedRooms(serverId, { kind: "settings", channelId, settings: next }));

  function confirm(title: string, body: string | undefined, label: string, action: () => Promise<unknown>) {
    void haptics.notification("warning");
    Alert.alert(title, body, [
      { text: currentText().t("common.cancel"), style: "cancel" },
      { text: label, style: "destructive", onPress: () => void run(action) },
    ]);
  }

  const personRow = (person: SharedRoomPerson) => {
    const role = person.you
      ? t("mobile.channel.room.you")
      : person.role === "owner"
        ? t("mobile.channel.room.owner")
        : undefined;
    const agents = person.agents.map((agent) => agent.name);
    const detail = [person.online === false ? t("mobile.channel.room.offline") : null, ...agents]
      .filter((part): part is string => Boolean(part))
      .join(" · ");
    const removable = owner && members && !person.you && !removed;
    return (
      <SettingsRow
        key={person.id}
        leading={<ProfileAvatar neutral name={person.name} size={32} />}
        supportingText={detail || undefined}
        disclosure={false}
        disabled={removable && locked}
        value={removable ? undefined : role}
        trailing={removable ? <RowIcon icon={Ellipsis} /> : undefined}
        accessibilityLabel={removable ? t("mobile.channel.room.personActions", { name: person.name }) : undefined}
        onPress={
          removable
            ? () =>
                confirm(
                  t("mobile.channel.room.removeTitle", { name: person.name }),
                  [t("mobile.channel.room.removeBody"), t("mobile.channel.room.savedHistory")].join(" "),
                  t("common.remove"),
                  async () => {
                    const result = await channelStore.sharedRooms(serverId, {
                      kind: "remove",
                      channelId,
                      personId: person.id,
                    });
                    if (!result.connected) throw new Error(t("mobile.channel.room.failed"));
                    void invited.refresh();
                  },
                )
            : undefined
        }
      >
        <Typography.Paragraph numberOfLines={1}>{person.name}</Typography.Paragraph>
      </SettingsRow>
    );
  };

  return (
    <>
      {room.connection === "signed-out" ? <RoomSignIn serverId={serverId} /> : null}
      <SettingsSection title={t("mobile.channel.room.people")}>
        {room.people.map(personRow)}
        {owner && !removed ? (
          <SettingsRow
            leading={<RowIcon icon={UserPlus} tone="accent" />}
            disabled={locked || room.connection !== "ok"}
            onPress={() =>
              router.push({ pathname: "/channel-info/[channelId]/invite", params: { channelId, serverId } })
            }
          >
            <Typography.Paragraph className="text-accent">{t("mobile.channel.room.invitePeople")}</Typography.Paragraph>
          </SettingsRow>
        ) : null}
      </SettingsSection>
      {invited.loading ? (
        <View className="items-center" accessibilityLabel={t("common.loading")}>
          <Spinner size="sm" />
        </View>
      ) : null}
      {invited.pending.length > 0 ? (
        <SettingsSection title={t("mobile.channel.room.invited")}>
          {invited.pending.map((invite) => (
            <SettingsRow
              key={invite.id}
              leading={<ProfileAvatar neutral name={invite.person.name} size={32} />}
              disclosure={false}
              disabled={locked}
              trailing={
                <Typography.Paragraph className="text-danger-text">
                  {t("mobile.channel.room.revoke")}
                </Typography.Paragraph>
              }
              accessibilityLabel={t("mobile.channel.room.revokeNamed", { name: invite.person.name })}
              onPress={() =>
                confirm(
                  t("mobile.channel.room.revokeNamed", { name: invite.person.name }),
                  undefined,
                  t("mobile.channel.room.revoke"),
                  async () => {
                    await channelStore.sharedRooms(serverId, { kind: "revoke", channelId, inviteId: invite.id });
                    await invited.refresh();
                  },
                )
              }
            >
              <Typography.Paragraph numberOfLines={1}>{invite.person.name}</Typography.Paragraph>
            </SettingsRow>
          ))}
        </SettingsSection>
      ) : null}
      <SettingsSection title={t("mobile.channel.room.yourBots")} footer={t("mobile.channel.room.yourBotsScope")}>
        {!removed && hasAgents ? (
          <GuestsRow
            value={settings.guests}
            disabled={locked}
            showWarning={false}
            onChange={(guests) => change({ guests })}
          />
        ) : null}
        {!removed && canSetBotPermissions
          ? memberIds.map((agentId) => {
              const agent = agentsById.get(agentId);
              const name = agent?.name ?? agentId;
              return (
                <SettingsRow
                  key={agentId}
                  disclosure={false}
                  leading={
                    agent ? (
                      <BloubAvatarThumbnail
                        agentId={agent.id}
                        serverId={agent.serverId}
                        seed={agent.avatarSeed}
                        hue={agent.avatarHue}
                        color={agent.avatarColor}
                        size={28}
                      />
                    ) : (
                      <ProfileAvatar neutral name={name} size={28} />
                    )
                  }
                  trailing={
                    <BotPermissionPicker
                      botName={name}
                      defaultPermission={settings.guests}
                      override={sharedRoomBotGuestOverride(settings, agentId)}
                      disabled={locked}
                      dark={theme === "dark"}
                      onChange={(next) => change({ botGuests: { [agentId]: next } })}
                    />
                  }
                >
                  <Typography.Paragraph numberOfLines={1}>{name}</Typography.Paragraph>
                </SettingsRow>
              );
            })
          : null}
        {!removed && anyBotAllowsTasks ? (
          <View className="px-4 py-2.5">
            <Typography.Paragraph type="body-xs" className="text-warning-text">
              {t("mobile.channel.room.guestsWorkWarning")}
            </Typography.Paragraph>
          </View>
        ) : null}
        <SettingsRow
          leading={<RowIcon icon={Users} />}
          value={String(memberCount)}
          disabled={disabled}
          onPress={onManageBots}
        >
          <Typography.Paragraph>{t("mobile.channel.room.manageBots")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      {showRoomControls ? (
        <SettingsSection>
          {/* On in each new room. Only a room where it is off shows it, so that it can be turned on. */}
          {hasAgents && !settings.together ? (
            <View className="px-4 py-3">
              <SettingsSwitch
                value={false}
                disabled={locked}
                label={t("mobile.channel.room.together")}
                dark={theme === "dark"}
                onValueChange={(together) => change({ together })}
              />
            </View>
          ) : null}
          {ownPause ? (
            <View className="px-4 py-3">
              <SettingsSwitch
                value={settings.paused}
                disabled={locked}
                label={t("mobile.channel.room.pauseMine")}
                dark={theme === "dark"}
                onValueChange={(paused) => change({ paused })}
              />
            </View>
          ) : null}
          {owner && members ? (
            <View className="px-4 py-3">
              <SettingsSwitch
                value={room.paused}
                disabled={locked}
                label={t("mobile.channel.room.pauseAll")}
                dark={theme === "dark"}
                onValueChange={(paused) =>
                  void run(() => channelStore.sharedRooms(serverId, { kind: "pause", channelId, paused }))
                }
              />
            </View>
          ) : null}
        </SettingsSection>
      ) : null}
      {!owner && room.paused ? (
        <SettingsSection>
          <SettingsNote>{t("mobile.channel.room.linePaused")}</SettingsNote>
        </SettingsSection>
      ) : null}
      <RoomError message={error} />
    </>
  );
}

/** Leaving a shared room. It is the last item of the room settings. */
export function RoomLeave({
  serverId,
  channelId,
  room,
  disabled,
}: {
  serverId: string;
  channelId: string;
  room: SharedRoomView;
  disabled: boolean;
}) {
  const { t } = useText();
  const { channelStore } = useMobileWorkspaceActions();
  const { pending: busy, error, run } = useRoomAction();
  if (!canLeaveSharedRoom(room)) return null;

  function leave() {
    void haptics.notification("warning");
    const text = currentText();
    const body =
      room.role === "owner" && room.connection !== "removed"
        ? room.people.some((member) => !member.you)
          ? "mobile.channel.room.leaveOwnerKeepsHistory"
          : "mobile.channel.room.leaveLastKeepsHistory"
        : "mobile.channel.room.leaveBody";
    Alert.alert(
      text.t("mobile.channel.room.leaveTitle"),
      [text.t(body), text.t("mobile.channel.room.savedHistory")].join(" "),
      [
        { text: text.t("common.cancel"), style: "cancel" },
        {
          text: text.t("mobile.channel.room.leave"),
          style: "destructive",
          onPress: () =>
            void run(async () => {
              const result = await channelStore.sharedRooms(serverId, { kind: "leave", channelId });
              if (!result.connected) throw new Error(t("mobile.channel.room.failed"));
              router.back();
            }),
        },
      ],
    );
  }

  return (
    <>
      <RoomError message={error} />
      <SettingsSection>
        <SettingsRow
          leading={<RowIcon icon={LogOut} tone="danger" />}
          disabled={disabled || busy}
          disclosure={false}
          onPress={leave}
        >
          <Typography.Paragraph className="text-danger-text">{t("mobile.channel.room.leave")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </>
  );
}
