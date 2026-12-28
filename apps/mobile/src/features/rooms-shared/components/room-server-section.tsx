import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import { useCSSVariable } from "uniwind";
import { BridgedServerMark } from "@/features/channels/components/bridged-server-mark";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The server that gets the room, with a choice when more than one is available. */
export function RoomServerSection({
  servers,
  value,
  onChange,
}: {
  servers: readonly { id: string; name: string }[];
  value: string;
  onChange?: (serverId: string) => void;
}) {
  const { t } = useText();
  const accent = String(useCSSVariable("--pokebots-accent"));
  if (servers.length === 0) return null;
  return (
    <SettingsSection title={t("mobile.channel.room.server")}>
      {servers.map((server) => (
        <SettingsRow
          key={server.id}
          checked={server.id === value}
          disclosure={false}
          leading={<BridgedServerMark serverKey={`local-${server.id}`} name={server.name} size={24} />}
          trailing={server.id === value ? <Check size={18} color={accent} strokeWidth={2} /> : null}
          onPress={
            servers.length > 1
              ? () => {
                  void haptics.selection();
                  onChange?.(server.id);
                }
              : undefined
          }
        >
          <Typography.Paragraph numberOfLines={1}>{server.name}</Typography.Paragraph>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
