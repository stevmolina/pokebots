import type { SharedRoomMe } from "@pokebots/contracts/shared-rooms";
import * as Clipboard from "expo-clipboard";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Copy from "lucide-react-native/icons/copy";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The alias is selectable separately. Only the public code belongs on the clipboard. */
export function RoomIdentityRow({ me, header = false }: { me: SharedRoomMe; header?: boolean }) {
  const { code, handle } = me;
  if (!code && !handle) return null;
  return (
    <View className={header ? "gap-1" : "gap-1 px-4 py-3"}>
      {code ? <CopyableRoomsCode key={code} code={code} /> : null}
      {handle ? (
        <Typography.Paragraph selectable className="text-grouped-secondary">
          @{handle}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

/** A standalone control, so copying never activates the surrounding account navigation. */
export function CopyableRoomsCode({ code }: { code: string }) {
  const { t } = useText();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t("mobile.channel.room.yourId")} ${code}. ${copied ? t("common.copied") : t("common.copy")}`}
      className="min-h-10 flex-row items-center gap-2"
      onPress={async () => {
        if (!(await Clipboard.setStringAsync(code))) return;
        void haptics.notification("success");
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
    >
      <Typography.Paragraph className="min-w-0 shrink">
        {t("mobile.channel.room.yourId")} {code}
      </Typography.Paragraph>
      <RowIcon icon={copied ? Check : Copy} />
    </Pressable>
  );
}
