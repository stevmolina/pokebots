import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import { Typography } from "heroui-native";
import { View } from "react-native";

/** The two letters of a server name: the first letters of its first two words, or its first two letters. */
function serverInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s_-]+/u)
    .filter(Boolean);
  const initials = words.length > 1 ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}` : (words[0]?.slice(0, 2) ?? "");
  return initials.toUpperCase() || "S";
}

/**
 * The mark of another server in a bridged channel: its initials on a squircle in a colour that the
 * key of its link gives, so a server keeps its mark on every phone.
 */
export function BridgedServerMark({ serverKey, name, size = 16 }: { serverKey: string; name: string; size?: number }) {
  return (
    <View
      accessible={false}
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.32,
        borderCurve: "continuous",
        backgroundColor: avatarHeadColor(serverKey, null, null),
      }}
    >
      <Typography.Paragraph
        className="font-semibold"
        style={{ color: "rgba(0, 0, 0, 0.72)", fontSize: size * 0.48, lineHeight: size * 0.6 }}
      >
        {serverInitials(name)}
      </Typography.Paragraph>
    </View>
  );
}

/** Overlapping marks of the other servers, at most four. */
export function BridgedServerStack({
  servers,
  size = 16,
}: {
  servers: readonly { key: string; name: string }[];
  size?: number;
}) {
  return (
    <View accessible={false} className="flex-row items-center">
      {servers.slice(0, 4).map((server, index) => (
        <View key={server.key} style={index ? { marginStart: -size * 0.3 } : undefined}>
          <BridgedServerMark serverKey={server.key} name={server.name} size={size} />
        </View>
      ))}
    </View>
  );
}
