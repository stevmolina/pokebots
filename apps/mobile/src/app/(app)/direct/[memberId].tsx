import { Typography } from "heroui-native";
import { View } from "react-native";
import { useText } from "@/shared/lib/text";

/**
 * The screen a direct-message alert opens. The phone has no conversation for members, so this screen
 * does not show the transcript and does not send a reply. The alert already showed the message.
 */
export default function DirectMessageScreen() {
  const { t } = useText();
  return (
    <View className="flex-1 justify-center gap-3 px-6">
      <Typography.Heading type="h4">{t("mobile.chat.direct.title")}</Typography.Heading>
      <Typography.Paragraph className="text-grouped-secondary">{t("mobile.chat.direct.limit")}</Typography.Paragraph>
    </View>
  );
}
