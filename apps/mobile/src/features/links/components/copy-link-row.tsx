import { createEntityShareUrl, type EntityLinkTarget } from "@pokebots/contracts/entity-links";
import * as Clipboard from "expo-clipboard";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Link2 from "lucide-react-native/icons/link-2";
import { useState } from "react";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/**
 * Copies the shareable deep link of a server, an agent, a session or a channel, as the "Copy link"
 * rows of the agent profile and the sessions list do, and confirms it briefly.
 */
export function CopyLinkRow({ target }: { target: EntityLinkTarget }) {
  const { t } = useText();
  const [copied, setCopied] = useState(false);
  return (
    <SettingsRow
      leading={<RowIcon icon={copied ? Check : Link2} />}
      disclosure={false}
      onPress={() => {
        void haptics.notification("success");
        void Clipboard.setStringAsync(createEntityShareUrl(target));
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
    >
      <Typography.Paragraph>{copied ? t("common.copied") : t("mobile.server.members.copyLink")}</Typography.Paragraph>
    </SettingsRow>
  );
}
