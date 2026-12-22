import type { SharedRoomView } from "@pokebots/contracts/shared-rooms";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import UsersRound from "lucide-react-native/icons/users-round";
import { View } from "react-native";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { peopleNames } from "../model/shared-room";

/** More names than this read as a count, so the line keeps its sense in a narrow header. */
const NAMED_PEOPLE = 3;

/**
 * "Ana, Ben and you" under the room name in the chat header. `mark` adds the two people, for a room whose
 * picture does not already say that it is shared.
 */
export function RoomSummaryLine({ room, mark }: { room: SharedRoomView; mark: boolean }) {
  const { t, format } = useText();
  const muted = String(useThemeColor("muted"));
  const { others, you } = peopleNames(room.people);
  const summary =
    others.length === 0
      ? t("mobile.channel.room.onlyYou")
      : others.length > NAMED_PEOPLE
        ? t("mobile.channel.room.peopleCount", { count: room.people.length })
        : format.list(you ? [...others, t("mobile.channel.room.youInList")] : others);
  return (
    <View
      accessible
      accessibilityLabel={`${t("mobile.channel.room.shared")}, ${summary}`}
      className="flex-row items-center gap-1"
    >
      {mark ? <UsersRound size={11} color={muted} /> : null}
      <Typography.Paragraph className="min-w-0 shrink text-muted" numberOfLines={1} style={typeScale.small}>
        {summary}
      </Typography.Paragraph>
    </View>
  );
}
