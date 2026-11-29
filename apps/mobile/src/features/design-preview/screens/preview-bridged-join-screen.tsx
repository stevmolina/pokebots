import { Button, Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import { useState } from "react";
import { View } from "react-native";
import { RoutineActiveSwitch } from "@/features/agents/components/routine-active-switch";
import { ChannelIconTile } from "@/features/channels/components/channel-avatar";
import { haptics } from "@/shared/lib/haptics";
import { BridgedServerRow, SERVER_ROW_TEXT_INSET } from "../components/preview-bridged-parts";
import {
  PreviewCaption,
  PreviewGap,
  PreviewGroup,
  PreviewHelp,
  PreviewPage,
  PreviewRow,
} from "../components/preview-page";
import { PreviewFace, usePreviewColors } from "../components/preview-parts";
import {
  BRIDGED_CHANNEL,
  BRIDGED_JOIN_AGENTS,
  BRIDGED_SERVERS,
  BRIDGED_TEXT,
  type BridgedServerId,
} from "../model/preview-bridged-data";
import { previewProfile as profile, previewType as type } from "../model/preview-tokens";

/** The servers of the person who opens the invite. Contabo is already in the room. */
const JOIN_SERVERS: { id: BridgedServerId; detail: string; available: boolean }[] = [
  { id: "resorsi", detail: "Owner · 6 agents", available: true },
  { id: "contabo", detail: BRIDGED_TEXT.alreadyIn, available: false },
];

/** The room before this person joins: this channel on two servers, five members. */
const IN_ROOM: { id: BridgedServerId; members: number }[] = [
  { id: "personal", members: 3 },
  { id: "contabo", members: 2 },
];

/**
 * Someone on another server opens an invite link: they pick which of their servers gets the
 * channel and which of their agents join, then Join. Join is a mock.
 */
export function PreviewBridgedJoinScreen() {
  const colors = usePreviewColors();
  const [server, setServer] = useState<BridgedServerId>("resorsi");
  const [agents, setAgents] = useState<Readonly<Record<string, boolean>>>(() =>
    Object.fromEntries(BRIDGED_JOIN_AGENTS.map((item) => [item.agent.id, item.on])),
  );
  // After the join the room has one more server, with this person and the agents switched on: with the
  // default switches that is 3 servers and 7 members, as the channel settings show.
  const members =
    IN_ROOM.reduce((sum, item) => sum + item.members, 0) + 1 + Object.values(agents).filter(Boolean).length;
  return (
    <PreviewPage title={BRIDGED_TEXT.joinTitle}>
      <View style={{ alignItems: "center", paddingTop: 12 }}>
        <ChannelIconTile name={BRIDGED_CHANNEL.icon} hue={BRIDGED_CHANNEL.hue} size={72} />
        <Typography style={[type.profileName, { color: colors.title, marginTop: profile.nameGap }]}>
          {BRIDGED_CHANNEL.name}
        </Typography>
        <Typography style={[type.rowDetail, { color: colors.rowValue, marginTop: 2 }]}>
          {`${BRIDGED_CHANNEL.room} · ${BRIDGED_TEXT.afterJoin(IN_ROOM.length + 1, members)}`}
        </Typography>
        <Typography style={[type.rowDetail, { color: colors.rowValue, marginTop: 2 }]}>
          {BRIDGED_TEXT.invitedBy}
        </Typography>
      </View>
      <PreviewGap size={profile.groupsTop} />
      <PreviewCaption>{BRIDGED_TEXT.inRoom}</PreviewCaption>
      <PreviewGroup inset={SERVER_ROW_TEXT_INSET}>
        {IN_ROOM.map((item) => (
          <BridgedServerRow
            key={item.id}
            server={BRIDGED_SERVERS[item.id]}
            detail={BRIDGED_TEXT.membersCount(item.members)}
          />
        ))}
      </PreviewGroup>
      <PreviewGap />
      <PreviewCaption>{BRIDGED_TEXT.addTo}</PreviewCaption>
      <PreviewGroup inset={SERVER_ROW_TEXT_INSET}>
        {JOIN_SERVERS.map((item) => (
          <BridgedServerRow
            key={item.id}
            server={BRIDGED_SERVERS[item.id]}
            detail={item.detail}
            dimmed={!item.available}
            trailing={server === item.id ? <Check size={20} color={colors.accent} strokeWidth={2.2} /> : null}
            onPress={item.available ? () => setServer(item.id) : undefined}
          />
        ))}
      </PreviewGroup>
      <PreviewGap />
      <PreviewCaption>{BRIDGED_TEXT.agentsJoin}</PreviewCaption>
      <PreviewGroup>
        {BRIDGED_JOIN_AGENTS.map(({ agent }) => (
          <PreviewRow
            key={agent.id}
            icon={<PreviewFace agent={agent} size={30} />}
            label={agent.name}
            height={profile.toggleRowHeight}
            trailing={
              <View style={{ marginRight: 4 }}>
                <RoutineActiveSwitch
                  label={agent.name}
                  value={agents[agent.id] ?? false}
                  disabled={false}
                  onValueChange={(on) => setAgents((current) => ({ ...current, [agent.id]: on }))}
                />
              </View>
            }
          />
        ))}
      </PreviewGroup>
      <PreviewHelp>{BRIDGED_TEXT.agentsHelp}</PreviewHelp>
      <View style={{ marginHorizontal: profile.groupInset, marginTop: 28 }}>
        <Button variant="primary" size="lg" onPress={() => void haptics.notification("success")}>
          <Button.Label>{BRIDGED_TEXT.join(BRIDGED_SERVERS[server].name)}</Button.Label>
        </Button>
      </View>
    </PreviewPage>
  );
}
