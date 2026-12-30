import { Typography } from "heroui-native";
import ChevronsUpDown from "lucide-react-native/icons/chevrons-up-down";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { MenuView } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import {
  BOT_PERMISSION_ORDER,
  BOT_PERMISSION_PILL_LABEL,
  type BotPermissionChoice,
  GUEST_LABEL,
} from "../model/shared-room";
import type { BotPermissionPickerProps } from "./bot-permission-picker";

export function BotPermissionPicker({
  botName,
  defaultPermission,
  override,
  disabled = false,
  dark,
  onChange,
}: BotPermissionPickerProps) {
  const { t } = useText();
  const [mutedText, mutedBg, accentText, accentBg, warningText, warningBg, dangerText, dangerBg] = useCSSVariable([
    "--pokebots-text-grouped-secondary",
    "--pokebots-bg-control",
    "--pokebots-accent-text",
    "--pokebots-accent-soft",
    "--pokebots-warning-text",
    "--pokebots-warning-soft",
    "--pokebots-danger-text",
    "--pokebots-danger-soft",
  ]);
  const current: BotPermissionChoice = override ?? "default";
  const [textColor, bgColor] =
    override === null
      ? [String(mutedText), String(mutedBg)]
      : override === "work"
        ? [String(warningText), String(warningBg)]
        : override === "answer"
          ? [String(accentText), String(accentBg)]
          : [String(dangerText), String(dangerBg)];
  const pillLabel =
    override === null ? t("mobile.channel.room.botPermissionDefault") : t(BOT_PERMISSION_PILL_LABEL[override]);
  const optionLabel = (choice: BotPermissionChoice) =>
    choice === "default"
      ? t("mobile.channel.room.botPermissionUseDefault", { permission: t(GUEST_LABEL[defaultPermission]) })
      : t(GUEST_LABEL[choice]);

  return (
    <MenuView
      colorScheme={dark ? "dark" : "light"}
      actions={BOT_PERMISSION_ORDER.map((choice) => ({
        id: choice,
        title: optionLabel(choice),
        state: choice === current ? "on" : "off",
        attributes: { disabled },
      }))}
      onPressAction={({ nativeEvent }) => {
        if (disabled) return;
        const choice = BOT_PERMISSION_ORDER.find((candidate) => candidate === nativeEvent.event);
        if (!choice) return;
        if (choice === "default") {
          if (override !== null) {
            void haptics.selection();
            onChange(null);
          }
          return;
        }
        if (choice !== override) {
          void haptics.selection();
          onChange(choice);
        }
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("mobile.channel.room.botPermissionLabel", { name: botName })}
        accessibilityValue={{ text: optionLabel(current) }}
        accessibilityState={{ disabled }}
        className="min-h-8 max-w-44 flex-row items-center gap-1 rounded-full px-2.5 py-1"
        style={{ backgroundColor: bgColor, opacity: disabled ? 0.45 : 1 }}
      >
        <Typography.Paragraph
          type="body-xs"
          className="min-w-0 shrink font-medium"
          style={{ color: textColor }}
          numberOfLines={1}
        >
          {pillLabel}
        </Typography.Paragraph>
        <ChevronsUpDown color={textColor} size={13} strokeWidth={1.75} />
      </View>
    </MenuView>
  );
}
