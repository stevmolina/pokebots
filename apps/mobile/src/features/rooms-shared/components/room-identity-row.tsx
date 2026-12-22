import type { SharedRoomMe } from "@pokebots/contracts/shared-rooms";
import * as Clipboard from "expo-clipboard";
import { Typography } from "heroui-native";
import AtSign from "lucide-react-native/icons/at-sign";
import Check from "lucide-react-native/icons/check";
import Copy from "lucide-react-native/icons/copy";
import { useState } from "react";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { identityText } from "../model/shared-room";

/** My alias and ID, in one row that copies them. The alias copies first, as it is shorter to say. */
export function RoomIdentityRow({ me }: { me: SharedRoomMe }) {
  const { t } = useText();
  const [copied, setCopied] = useState(false);
  const identity = identityText(me);
  if (!identity) return null;
  return (
    <SettingsRow
      leading={<RowIcon icon={AtSign} />}
      trailing={<RowIcon icon={copied ? Check : Copy} />}
      disclosure={false}
      supportingText={identity}
      accessibilityLabel={`${t("mobile.channel.room.identity")}, ${identity}. ${copied ? t("common.copied") : t("common.copy")}`}
      onPress={() => {
        void haptics.notification("success");
        void Clipboard.setStringAsync(me.handle ? `@${me.handle}` : (me.code ?? ""));
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
    >
      <Typography.Paragraph>{copied ? t("common.copied") : t("mobile.channel.room.identity")}</Typography.Paragraph>
    </SettingsRow>
  );
}
