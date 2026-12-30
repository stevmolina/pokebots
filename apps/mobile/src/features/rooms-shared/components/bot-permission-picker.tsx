import { Host } from "@expo/ui";
import { HStack, Image, Menu, Picker, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  accessibilityValue,
  background,
  clipShape,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  lineLimit,
  padding,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import { useCSSVariable } from "uniwind";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import {
  BOT_PERMISSION_ORDER,
  BOT_PERMISSION_PILL_LABEL,
  type BotPermissionChoice,
  GUEST_LABEL,
} from "../model/shared-room";

export interface BotPermissionPickerProps {
  botName: string;
  defaultPermission: SharedRoomGuests;
  override: SharedRoomGuests | null;
  disabled?: boolean;
  dark: boolean;
  onChange: (next: SharedRoomGuests | null) => void;
}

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
    <Host matchContents colorScheme={dark ? "dark" : "light"}>
      <Menu
        modifiers={[
          tint(textColor),
          disabledModifier(disabled),
          accessibilityLabel(t("mobile.channel.room.botPermissionLabel", { name: botName })),
          accessibilityValue(optionLabel(current)),
        ]}
        label={
          <HStack
            spacing={4}
            modifiers={[padding({ horizontal: 10, vertical: 5 }), background(bgColor), clipShape("capsule")]}
          >
            <Text modifiers={[font({ size: 12, weight: "medium" }), foregroundStyle(textColor), lineLimit(1)]}>
              {pillLabel}
            </Text>
            <Image systemName="chevron.up.chevron.down" size={11} color={textColor} />
          </HStack>
        }
      >
        <Picker
          selection={current}
          onSelectionChange={(next) => {
            const choice = BOT_PERMISSION_ORDER.find((candidate) => candidate === next);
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
          modifiers={[pickerStyle("inline")]}
        >
          {BOT_PERMISSION_ORDER.map((choice) => (
            <Text key={choice} modifiers={[tag(choice)]}>
              {optionLabel(choice)}
            </Text>
          ))}
        </Picker>
      </Menu>
    </Host>
  );
}
