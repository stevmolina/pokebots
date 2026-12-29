import type { ChannelMessage } from "@pokebots/contracts/ipc";
import type { RoomThreadLine } from "@pokebots/contracts/room-threads";
import { roomAuthorPicture, type SharedRoomPerson } from "@pokebots/contracts/shared-rooms";
import { Typography } from "heroui-native";
import { Pressable, View } from "react-native";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { localAuthorFace, remoteAuthorFace } from "@/features/chat/components/mention-roster";
import { chatDayLabels } from "@/features/chat/model/chat-day-markers";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const FACE_SIZE = 20;
const PRESSED = { opacity: 0.6 };

/** The line of a thread under its first message: who replied, how many replies, and when the last one came. */
export function RoomThreadRow({
  line,
  agentsById,
  people,
  own,
  onOpen,
}: {
  line: RoomThreadLine;
  agentsById: ReadonlyMap<string, MobileAgent>;
  people: readonly SharedRoomPerson[] | undefined;
  /** The first message is the reader's own, which stands on the right. */
  own: boolean;
  onOpen: () => void;
}) {
  const { t, format } = useText();
  const count = t(line.earlier ? "mobile.channel.room.threadEarlier" : "mobile.channel.room.threadReplies", {
    count: line.count,
  });
  const time = chatDayLabels([{ id: line.rootId, createdAt: line.lastAt }], { t, format }).get(line.rootId) ?? "";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${count}, ${time}`}
      accessibilityHint={t("mobile.channel.room.threadReply")}
      className={`min-h-11 max-w-full flex-row items-center gap-2 px-1 ${own ? "self-end" : "self-start"}`}
      style={({ pressed }) => (pressed ? PRESSED : undefined)}
      onPress={() => {
        void haptics.impact("soft");
        onOpen();
      }}
    >
      <View className="flex-row gap-1">
        {line.authors.map((author) => (
          <ReplyFace key={author.id} author={author} agent={agentsById.get(author.id)} people={people} />
        ))}
      </View>
      <Typography.Paragraph type="body-sm" weight="semibold" numberOfLines={1} className="shrink">
        {count}
      </Typography.Paragraph>
      <Typography.Paragraph type="body-xs" numberOfLines={1} className="shrink text-muted">
        {time}
      </Typography.Paragraph>
    </Pressable>
  );
}

function ReplyFace({
  author,
  agent,
  people,
}: {
  author: ChannelMessage["author"];
  agent: MobileAgent | undefined;
  people: readonly SharedRoomPerson[] | undefined;
}) {
  const name = author.shared?.name ?? author.name;
  if (author.kind === "member")
    return <ProfileAvatar neutral name={name} imageUrl={roomAuthorPicture(people ?? [], name)} size={FACE_SIZE} />;
  // An agent that is not on this server: its owner in the room says how its picture is drawn.
  const face = agent ? null : remoteAuthorFace(people ?? [], author.shared?.owner ?? "", name, author.shared?.look);
  // One of mine: the room skin wins over the local skin, even when its hue or color is null.
  const roomFace = agent ? localAuthorFace(people ?? [], agent.id) : null;
  const seed = roomFace?.seed ?? agent?.avatarSeed ?? face?.seed ?? author.id;
  const hue = roomFace ? roomFace.hue : (agent?.avatarHue ?? face?.hue ?? null);
  const color = roomFace ? roomFace.color : (agent?.avatarColor ?? face?.color ?? null);
  return (
    <BloubAvatarThumbnail
      {...(agent ? {} : { imageUrl: roomAuthorPicture(people ?? [], author.shared?.owner ?? "", name) })}
      agentId={agent?.id}
      serverId={agent?.serverId}
      seed={seed}
      hue={hue}
      color={color}
      size={FACE_SIZE}
    />
  );
}
