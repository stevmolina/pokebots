import { serverPlushHex } from "@pokebots/brand/bloub-avatar";
import { Typography } from "heroui-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ServerAvatar } from "@/features/servers/components/server-avatar";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { haptics } from "@/shared/lib/haptics";
import { BRIDGED_SERVERS, type BridgedSender, type BridgedServer } from "../model/preview-bridged-data";
import { previewProfile as profile, previewType as type } from "../model/preview-tokens";
import { PreviewFace, usePreviewColors } from "./preview-parts";

/** The ink of the server initials, as on the server drawer's flat tile. */
const MARK_INK = "rgba(0, 0, 0, 0.72)";

/** A stable made-up id, so each server gets its own automatic plush colour. */
const serverSeed = (server: BridgedServer) => `design-preview-server-${server.id}`;

/** A made-up server in the shape the drawer reads, so the preview draws the drawer's own server mark. */
function previewServer(server: BridgedServer): MobileServer {
  return {
    id: serverSeed(server),
    name: server.name,
    logoKey: null,
    kind: "remote",
    state: "online",
    initialConnectionPending: false,
    connectionMessage: null,
    address: null,
    accent: "",
    publicKey: "",
    membershipId: "",
    role: "member",
  };
}

/** The server mark of the server drawer (its plush squircle), with the online dot. */
export function BridgedServerAvatar({ server, size }: { server: BridgedServer; size: number }) {
  return <ServerAvatar server={previewServer(server)} size={size} />;
}

/**
 * The small round mark of a server: its two letters on the automatic colour of its plush, so it
 * matches the squircle in the drawer and in the channel settings. `ring` is the colour around it,
 * which cuts it out of the avatar it sits on.
 */
export function BridgedServerMark({ server, size, ring }: { server: BridgedServer; size: number; ring?: string }) {
  const border = ring ? Math.max(1.5, size * 0.12) : 0;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size + border * 2,
        height: size + border * 2,
        borderRadius: size / 2 + border,
        backgroundColor: ring,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: serverPlushHex(serverSeed(server), null),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Typography
          weight="semibold"
          style={{ color: MARK_INK, fontSize: size * 0.42, lineHeight: size * 0.52, letterSpacing: -0.2 }}
        >
          {server.monogram}
        </Typography>
      </View>
    </View>
  );
}

/** The marks of several servers, overlapping a little, as a short legend. */
export function BridgedServerMarks({ servers, size, ring }: { servers: BridgedServer[]; size: number; ring: string }) {
  return (
    <View style={{ flexDirection: "row" }}>
      {servers.map((server, index) => (
        <View key={server.id} style={{ marginLeft: index === 0 ? 0 : -size * 0.3 }}>
          <BridgedServerMark server={server} size={size} ring={ring} />
        </View>
      ))}
    </View>
  );
}

/** The face of a sender: an agent's Pokebots face, or a person's initials. */
export function BridgedSenderFace({ sender, size }: { sender: BridgedSender; size: number }) {
  if (sender.kind === "agent") return <PreviewFace agent={sender.agent} size={size} />;
  if (sender.kind === "person")
    return <ProfileAvatar name={sender.person.name} accent={sender.person.accent} size={size} />;
  return null;
}

/**
 * Direction B: the sender's face with the mark of their server over its bottom corner. A sender on
 * this server has no mark.
 */
export function BridgedMarkedFace({
  sender,
  size,
  remote,
  ring,
}: {
  sender: BridgedSender;
  size: number;
  remote: boolean;
  ring: string;
}) {
  const markSize = Math.round(size * 0.5);
  if (sender.kind === "you") return null;
  return (
    <View style={{ width: size, height: size }}>
      <BridgedSenderFace sender={sender} size={size} />
      {remote ? (
        <View style={{ position: "absolute", right: -markSize * 0.35, bottom: -markSize * 0.3 }}>
          <BridgedServerMark server={BRIDGED_SERVERS[sender.server]} size={markSize} ring={ring} />
        </View>
      ) : null}
    </View>
  );
}

/** The left edge of the text of a server row; the separators start there too. */
export const SERVER_ROW_TEXT_INSET = 64;
const SERVER_ROW_AVATAR = 34;

/** A row of a preview group with the drawer's server mark, a name, a gray line and an end part. */
export function BridgedServerRow({
  server,
  detail,
  trailing,
  dimmed = false,
  onPress,
}: {
  server: BridgedServer;
  detail: string;
  trailing?: ReactNode;
  dimmed?: boolean;
  onPress?: () => void;
}) {
  const colors = usePreviewColors();
  const body = (
    <>
      {/* The width includes the left padding, so the text starts at the inset, as the separators do.
          `flex-start` keeps the mark at its own width: stretched, its online dot moves to the text. */}
      <View
        style={{ width: SERVER_ROW_TEXT_INSET, paddingLeft: 16, alignItems: "flex-start", opacity: dimmed ? 0.45 : 1 }}
      >
        <BridgedServerAvatar server={server} size={SERVER_ROW_AVATAR} />
      </View>
      <View style={{ flex: 1, marginLeft: 0, opacity: dimmed ? 0.45 : 1 }}>
        <Typography numberOfLines={1} style={[type.rowLabel, { color: colors.title }]}>
          {server.name}
        </Typography>
        <Typography numberOfLines={1} style={[type.rowDetail, { color: colors.rowValue }]}>
          {detail}
        </Typography>
      </View>
      {trailing}
    </>
  );
  const style = {
    minHeight: 62,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingRight: profile.rowPaddingRight,
  };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [style, { backgroundColor: pressed ? colors.softFill : "transparent" }]}
    >
      {body}
    </Pressable>
  );
}
