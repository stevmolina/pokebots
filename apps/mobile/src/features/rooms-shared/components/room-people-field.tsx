import type { SharedRoomContact } from "@pokebots/contracts/shared-rooms";
import { useQuery } from "@tanstack/react-query";
import { Button, Typography } from "heroui-native";
import X from "lucide-react-native/icons/x";
import { useState } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { addressChip, contactChip, type PeopleChip, submittedPerson, typedPeople } from "../model/shared-room";

const SUGGESTION_LIMIT = 6;

/**
 * One field for the people to invite: `@alias`, ID or email. A comma or a semicolon makes a chip, and
 * so does a space after an address. Any other space stays, so the search can find a full name. The
 * keyboard's Done takes the one contact that matches, else what is typed. Contacts are suggestions.
 */
export function RoomPeopleField({
  serverId,
  chips,
  text,
  onChipsChange,
  onTextChange,
  disabled,
}: {
  serverId: string;
  chips: readonly PeopleChip[];
  text: string;
  onChipsChange: (chips: PeopleChip[]) => void;
  onTextChange: (text: string) => void;
  disabled?: boolean;
}) {
  const { t } = useText();
  const { channelStore } = useMobileWorkspaceActions();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const [focused, setFocused] = useState(false);
  const query = text.trim();
  const contacts = useQuery({
    queryKey: ["shared-rooms", serverId, "contacts", query],
    queryFn: () => channelStore.sharedRooms(serverId, { kind: "contacts", query }),
    enabled: Boolean(serverId) && (focused || query.length > 0),
    placeholderData: (previous) => previous,
  });
  const chosen = new Set(chips.map((chip) => chip.key));
  const suggestions = (contacts.data?.contacts ?? [])
    .filter((contact) => !chosen.has(`contact:${contact.id}`))
    .slice(0, SUGGESTION_LIMIT);
  const add = (chip: PeopleChip) => {
    if (!chosen.has(chip.key)) onChipsChange([...chips, chip]);
    onTextChange("");
  };
  const commit = () => {
    // The answer for an earlier text stays in the list while the next one loads; Done ignores it.
    const chip = submittedPerson(text, contacts.isPlaceholderData ? [] : suggestions);
    if (chip) add(chip);
  };
  const addContact = (contact: SharedRoomContact) => {
    void haptics.selection();
    add(contactChip(contact));
  };
  return (
    <View className="gap-2">
      <SheetFormField
        label={t("mobile.channel.room.people")}
        appearance="soft"
        placeholder={t("mobile.channel.room.peoplePlaceholder")}
        autoCapitalize="none"
        autoCorrect={false}
        inputMode="email"
        returnKeyType="done"
        submitBehavior="submit"
        editable={!disabled}
        value={text}
        onChangeText={(next) => {
          const typed = typedPeople(next);
          if (typed.chip) add(typed.chip);
          else onTextChange(typed.text);
        }}
        onSubmitEditing={commit}
        onFocus={() => setFocused(true)}
      />
      {chips.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {chips.map((chip) => (
            <Button
              key={chip.key}
              size="sm"
              variant="secondary"
              className="min-h-11 max-w-full"
              isDisabled={disabled}
              accessibilityLabel={t("mobile.channel.room.removeChip", { name: chip.label })}
              onPress={() => {
                void haptics.selection();
                onChipsChange(chips.filter((item) => item.key !== chip.key));
              }}
            >
              <Button.Label numberOfLines={1} className="shrink">
                {chip.label}
              </Button.Label>
              <X size={14} color={muted} />
            </Button>
          ))}
        </View>
      ) : null}
      {suggestions.length > 0 ? (
        <SettingsSection>
          {suggestions.map((contact) => (
            <SettingsRow
              key={contact.id}
              disclosure={false}
              disabled={disabled}
              leading={<ProfileAvatar neutral name={contact.name} size={32} />}
              supportingText={contact.handle ? `@${contact.handle}` : `#${contact.tag}`}
              onPress={() => addContact(contact)}
            >
              <Typography.Paragraph numberOfLines={1}>{contact.name}</Typography.Paragraph>
            </SettingsRow>
          ))}
        </SettingsSection>
      ) : null}
    </View>
  );
}

/** The chips and whatever is still in the field. */
export function invitees(chips: readonly PeopleChip[], text: string) {
  const typed = addressChip(text);
  return [...chips, ...(typed ? [typed] : [])].map((chip) => chip.invitee);
}
