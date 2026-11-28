import { Typography } from "heroui-native";
import Bell from "lucide-react-native/icons/bell";
import Copy from "lucide-react-native/icons/copy";
import Link2 from "lucide-react-native/icons/link-2";
import Link2Off from "lucide-react-native/icons/link-2-off";
import MessagesSquare from "lucide-react-native/icons/messages-square";
import UsersRound from "lucide-react-native/icons/users-round";
import { View } from "react-native";
import { ChannelIconTile } from "@/features/channels/components/channel-avatar";
import { BridgedServerRow, SERVER_ROW_TEXT_INSET } from "../components/preview-bridged-parts";
import {
  PreviewCaption,
  PreviewGap,
  PreviewGroup,
  PreviewHelp,
  PreviewPage,
  PreviewRow,
} from "../components/preview-page";
import { usePreviewColors } from "../components/preview-parts";
import {
  BRIDGED_CHANNEL,
  BRIDGED_HERE,
  BRIDGED_OTHERS,
  BRIDGED_SERVERS,
  BRIDGED_TEXT,
} from "../model/preview-bridged-data";
import { previewProfile as profile, previewType as type } from "../model/preview-tokens";

/**
 * The info page of a channel, with the new "Share across servers" group. Not linked: one action to
 * link it to a room. Linked: the room, the servers in it with their marks, the invite and Unlink.
 * Every row is a mock.
 */
export function PreviewBridgedSettingsScreen({ linked }: { linked: boolean }) {
  const colors = usePreviewColors();
  const tap = () => undefined;
  const iconSize = profile.rowIconSize;
  const here = BRIDGED_SERVERS[BRIDGED_HERE];
  const members = linked ? BRIDGED_CHANNEL.members : here.members;
  return (
    <PreviewPage contentTop={profile.faceTop}>
      <View style={{ alignItems: "center" }}>
        <ChannelIconTile name={BRIDGED_CHANNEL.icon} hue={BRIDGED_CHANNEL.hue} size={profile.face} />
        <Typography style={[type.profileName, { color: colors.title, marginTop: profile.nameGap }]}>
          {BRIDGED_CHANNEL.name}
        </Typography>
        <Typography style={[type.rowDetail, { color: colors.rowValue, marginTop: 2 }]}>
          {linked
            ? `${BRIDGED_TEXT.membersCount(members)} · ${BRIDGED_TEXT.sharedWith(BRIDGED_OTHERS.length)}`
            : BRIDGED_TEXT.membersCount(members)}
        </Typography>
      </View>
      <PreviewGap size={profile.groupsTop} />
      <PreviewGroup>
        <PreviewRow
          icon={<UsersRound size={iconSize} color={colors.icon} strokeWidth={1.6} />}
          label={BRIDGED_TEXT.members}
          value={String(members)}
          onPress={tap}
        />
        <PreviewRow
          icon={<Bell size={iconSize} color={colors.icon} strokeWidth={1.6} />}
          label={BRIDGED_TEXT.notifications}
          value={BRIDGED_TEXT.notifyAll}
          onPress={tap}
        />
      </PreviewGroup>
      <PreviewGap />
      <PreviewCaption>{BRIDGED_TEXT.shareSection}</PreviewCaption>
      {linked ? (
        <>
          <PreviewGroup>
            <PreviewRow
              icon={<MessagesSquare size={iconSize} color={colors.icon} strokeWidth={1.6} />}
              label={BRIDGED_CHANNEL.room}
              detail={BRIDGED_TEXT.room}
              value={BRIDGED_TEXT.membersCount(BRIDGED_CHANNEL.members)}
              onPress={tap}
            />
          </PreviewGroup>
          <PreviewGap size={profile.groupGap - 6} />
          <PreviewCaption>{BRIDGED_TEXT.inRoom}</PreviewCaption>
          <PreviewGroup inset={SERVER_ROW_TEXT_INSET}>
            <BridgedServerRow
              server={here}
              detail={`${BRIDGED_TEXT.thisServer} · ${BRIDGED_TEXT.membersCount(here.members)}`}
            />
            {BRIDGED_OTHERS.map((server) => (
              <BridgedServerRow key={server.id} server={server} detail={BRIDGED_TEXT.membersCount(server.members)} />
            ))}
          </PreviewGroup>
          <PreviewGap size={profile.groupGap - 6} />
          <PreviewGroup>
            <PreviewRow
              icon={<Copy size={iconSize} color={colors.accent} strokeWidth={1.8} />}
              label={BRIDGED_TEXT.copyInvite}
              detail={BRIDGED_CHANNEL.invite}
              labelColor={colors.accent}
              chevron={false}
              onPress={tap}
            />
          </PreviewGroup>
          <PreviewHelp>{BRIDGED_TEXT.inviteHelp}</PreviewHelp>
          <PreviewGap />
          <PreviewGroup>
            <PreviewRow
              icon={<Link2Off size={iconSize} color={colors.danger} strokeWidth={1.8} />}
              label={BRIDGED_TEXT.unlink}
              labelColor={colors.danger}
              chevron={false}
              onPress={tap}
            />
          </PreviewGroup>
          <PreviewHelp>{BRIDGED_TEXT.unlinkHelp}</PreviewHelp>
        </>
      ) : (
        <>
          <PreviewGroup>
            <PreviewRow
              icon={<Link2 size={iconSize} color={colors.accent} strokeWidth={1.8} />}
              label={BRIDGED_TEXT.linkToRoom}
              labelColor={colors.accent}
              chevron={false}
              onPress={tap}
            />
          </PreviewGroup>
          <PreviewHelp>{BRIDGED_TEXT.linkHelp}</PreviewHelp>
        </>
      )}
    </PreviewPage>
  );
}
