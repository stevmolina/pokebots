import { useRouter } from "expo-router";
import { Typography } from "heroui-native";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import Link2 from "lucide-react-native/icons/link-2";
import { useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChannelIconTile } from "@/features/channels/components/channel-avatar";
import { SheetScrollEdgeEffect } from "@/shared/components/sheet-scroll-edge-effect";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { BridgedMarkedFace, BridgedSenderFace, BridgedServerMarks } from "../components/preview-bridged-parts";
import { PreviewCircleButton, PreviewGlass, usePreviewColors } from "../components/preview-parts";
import { usePreviewTime } from "../components/preview-time";
import {
  BRIDGED_CHANNEL,
  BRIDGED_HERE,
  BRIDGED_MESSAGES,
  BRIDGED_OTHERS,
  BRIDGED_SERVERS,
  BRIDGED_TEXT,
  type BridgedMessage,
  type BridgedSender,
} from "../model/preview-bridged-data";
import {
  PREVIEW_USER_BUBBLE,
  type PreviewColors,
  previewSize as size,
  previewType as type,
} from "../model/preview-tokens";
import { PreviewComposer } from "./preview-chat-screen";

/**
 * How a message from another server shows where it came from.
 * A: the server name as small gray text after the sender name ("Vic · Resorsi VPS").
 * B: the server's round mark over the corner of the sender's face; the name alone. The header
 *    shows the marks of the servers in the room, so the marks have a key.
 */
export type BridgedDirection = "a" | "b";

const FACE = 30;
const FACE_GAP = 8;

/** A channel linked to a room: the calm chat, with senders from this server and from the others. */
export function PreviewBridgedChatScreen({ direction }: { direction: BridgedDirection }) {
  const { t } = useText();
  const router = useRouter();
  const colors = usePreviewColors();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [sent, setSent] = useState<BridgedMessage[]>([]);
  const [draft, setDraft] = useState("");
  const accent = PREVIEW_USER_BUBBLE[BRIDGED_CHANNEL.hue] ?? colors.accent;
  const composerBottom = Math.max(size.composerBottom, insets.bottom - 3);

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    void haptics.impact("light");
    setSent((current) => [...current, { id: `sent${current.length}`, kind: "message", sender: { kind: "you" }, text }]);
    setDraft("");
  };

  const messages = [...BRIDGED_MESSAGES, ...sent];
  const openSettings = () => router.push("/design-preview/bridged/settings-linked");

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="interactive"
        contentContainerStyle={{
          paddingTop: insets.top + size.headerButton + 24,
          paddingBottom: composerBottom + size.composerHeight + 24,
        }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        showsVerticalScrollIndicator={false}
      >
        {messages.map((message, index) => (
          <MessageView
            key={message.id}
            message={message}
            previous={messages[index - 1]}
            direction={direction}
            colors={colors}
            accent={accent}
          />
        ))}
      </ScrollView>

      <SheetScrollEdgeEffect
        surface="sheet"
        style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + size.headerButton + 16 }}
      />
      <SheetScrollEdgeEffect
        surface="sheet"
        edge="bottom"
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: composerBottom + size.composerHeight + 20,
        }}
      />

      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: insets.top,
          left: size.headerInset + insets.left,
          right: size.headerInset + insets.right,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <PreviewCircleButton label={t("mobile.workspace.preview.back")} onPress={() => router.back()}>
          <ChevronLeft size={24} color={colors.icon} strokeWidth={1.8} />
        </PreviewCircleButton>
        <ChannelPill direction={direction} colors={colors} onPress={openSettings} />
        <PreviewCircleButton label={t("mobile.workspace.preview.more")} onPress={openSettings}>
          <Ellipsis size={22} color={colors.icon} strokeWidth={2} />
        </PreviewCircleButton>
      </View>

      <PreviewComposer
        bottom={composerBottom}
        accent={accent}
        draft={draft}
        onChangeDraft={setDraft}
        onSend={send}
        placeholder={BRIDGED_TEXT.message(BRIDGED_CHANNEL.name)}
        voiceLabel={BRIDGED_TEXT.talk(BRIDGED_CHANNEL.name)}
      />
    </View>
  );
}

/** The title pill: the channel picture and name, and the shared badge under the name. */
function ChannelPill({
  direction,
  colors,
  onPress,
}: {
  direction: BridgedDirection;
  colors: PreviewColors;
  onPress: () => void;
}) {
  const badge = BRIDGED_TEXT.sharedWith(BRIDGED_OTHERS.length);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${BRIDGED_CHANNEL.name}, ${badge}`}
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
    >
      <PreviewGlass height={size.titlePillHeight}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: size.titlePillPaddingLeft,
            paddingRight: size.titlePillPaddingRight,
          }}
        >
          <ChannelIconTile name={BRIDGED_CHANNEL.icon} hue={BRIDGED_CHANNEL.hue} size={size.titlePillAvatar} />
          <View style={{ marginLeft: 9 }}>
            <Typography
              numberOfLines={1}
              style={[type.chatTitle, { color: colors.title, fontSize: 16, lineHeight: 19 }]}
            >
              {BRIDGED_CHANNEL.name}
            </Typography>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              {direction === "b" ? (
                <BridgedServerMarks servers={BRIDGED_OTHERS} size={11} ring={colors.glassFallback} />
              ) : (
                <Link2 size={12} color={colors.accent} strokeWidth={2.2} />
              )}
              <Typography numberOfLines={1} style={{ fontSize: 12, lineHeight: 15, color: colors.preview }}>
                {badge}
              </Typography>
            </View>
          </View>
        </View>
      </PreviewGlass>
    </Pressable>
  );
}

const senderKey = (sender: BridgedSender) => {
  if (sender.kind === "you") return "you";
  if (sender.kind === "agent") return `agent:${sender.server}:${sender.agent.id}`;
  return `person:${sender.server}:${sender.person.name}`;
};

const senderName = (sender: BridgedSender) => {
  if (sender.kind === "agent") return sender.agent.name;
  if (sender.kind === "person") return sender.person.name;
  return "";
};

function gapBefore(message: BridgedMessage, previous: BridgedMessage | undefined) {
  if (!previous) return 0;
  if (message.kind === "stamp" || previous.kind === "stamp") return size.stampGap;
  return senderKey(message.sender) === senderKey(previous.sender) ? size.bubbleGap : size.groupGap + 4;
}

function MessageView({
  message,
  previous,
  direction,
  colors,
  accent,
}: {
  message: BridgedMessage;
  previous: BridgedMessage | undefined;
  direction: BridgedDirection;
  colors: PreviewColors;
  accent: string;
}) {
  const time = usePreviewTime();
  const marginTop = gapBefore(message, previous);
  const bubble = {
    borderRadius: size.bubbleRadius,
    borderCurve: "continuous" as const,
    paddingHorizontal: size.bubblePaddingX,
    paddingVertical: size.bubblePaddingY,
  };
  if (message.kind === "stamp")
    return (
      <Typography style={[type.stamp, { marginTop, color: colors.time, textAlign: "center" }]}>
        {time.stamp(message.minutesAgo)}
      </Typography>
    );
  const { sender } = message;
  if (sender.kind === "you")
    return (
      <View
        style={[
          bubble,
          {
            marginTop,
            alignSelf: "flex-end",
            marginLeft: size.userBubbleLeftGap,
            marginRight: size.bubbleInset,
            backgroundColor: accent,
          },
        ]}
      >
        <Typography style={[type.message, { color: "#ffffff" }]}>{message.text}</Typography>
      </View>
    );
  const remote = sender.server !== BRIDGED_HERE;
  const firstOfGroup = !previous || previous.kind === "stamp" || senderKey(previous.sender) !== senderKey(sender);
  return (
    <View style={{ marginTop, flexDirection: "row", alignItems: "flex-start", marginLeft: size.bubbleInset }}>
      {/* The face shows once, at the top of a group of messages from one sender. */}
      <View style={{ width: FACE, paddingTop: 20 }}>
        {firstOfGroup ? (
          direction === "b" ? (
            <BridgedMarkedFace sender={sender} size={FACE} remote={remote} ring={colors.background} />
          ) : (
            <BridgedSenderFace sender={sender} size={FACE} />
          )
        ) : null}
      </View>
      <View
        style={{
          flex: 1,
          marginLeft: FACE_GAP,
          marginRight: size.agentBubbleRightGap - FACE_GAP,
          alignItems: "flex-start",
        }}
      >
        {firstOfGroup ? (
          <Typography numberOfLines={1} style={{ fontSize: 13, lineHeight: 17, marginLeft: 6, marginBottom: 3 }}>
            <Typography style={{ fontSize: 13, lineHeight: 17, fontWeight: "600", color: colors.title }}>
              {senderName(sender)}
            </Typography>
            {direction === "a" && remote ? (
              <Typography style={{ fontSize: 13, lineHeight: 17, color: colors.preview }}>
                {`  ·  ${BRIDGED_SERVERS[sender.server].name}`}
              </Typography>
            ) : null}
          </Typography>
        ) : null}
        <View style={[bubble, { backgroundColor: colors.agentBubble }]}>
          <Typography style={[type.message, { color: colors.agentText }]}>{message.text}</Typography>
        </View>
      </View>
    </View>
  );
}
