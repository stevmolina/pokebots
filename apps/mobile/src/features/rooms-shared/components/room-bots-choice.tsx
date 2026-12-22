import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import { Typography } from "heroui-native";
import { useMemo } from "react";
import { useUniwind } from "uniwind";
import { AgentChoiceRow } from "@/features/agents/components/agent-choice-list";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { GUEST_LABEL, GUESTS_ORDER } from "../model/shared-room";

/** "Others can": what other people may ask my agents in this room. */
export function GuestsRow({
  value,
  disabled,
  onChange,
}: {
  value: SharedRoomGuests;
  disabled?: boolean;
  onChange: (value: SharedRoomGuests) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  return (
    <SettingsRow
      description={value === "work" ? t("mobile.channel.room.guestsWorkWarning") : undefined}
      trailing={
        <SettingsPicker
          value={value}
          options={GUESTS_ORDER.map((option) => ({ value: option, label: t(GUEST_LABEL[option]) }))}
          enabled={!disabled}
          dark={theme === "dark"}
          label={t("mobile.channel.room.guests")}
          onChange={(next) => {
            void haptics.selection();
            onChange(next);
          }}
        />
      }
    >
      <Typography.Paragraph>{t("mobile.channel.room.guests")}</Typography.Paragraph>
    </SettingsRow>
  );
}

/**
 * The agents that this person puts in a room, none chosen at first. "Others can" shows only with a
 * chosen agent.
 */
export function RoomBotsChoice({
  serverId,
  chosen,
  onToggle,
  guests,
  onGuestsChange,
  disabled,
}: {
  serverId: string;
  chosen: readonly string[];
  onToggle: (agentId: string) => void;
  guests: SharedRoomGuests;
  onGuestsChange: (guests: SharedRoomGuests) => void;
  disabled?: boolean;
}) {
  const { t } = useText();
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const choices = useMemo(() => agents.filter((agent) => agent.serverId === serverId), [agents, serverId]);
  return (
    <>
      <SettingsSection title={t("mobile.channel.room.yourBots")}>
        {choices.length === 0 ? <SettingsNote>{t("mobile.channel.form.noAgents")}</SettingsNote> : null}
        {choices.map((agent) => (
          <AgentChoiceRow
            key={agent.id}
            id={agent.id}
            name={agent.name}
            serverId={agent.serverId}
            avatarSeed={agent.avatarSeed}
            avatarHue={agent.avatarHue}
            avatarColor={agent.avatarColor}
            selected={chosen.includes(agent.id)}
            onToggle={onToggle}
          />
        ))}
      </SettingsSection>
      {chosen.length > 0 ? (
        <SettingsSection>
          <GuestsRow value={guests} disabled={disabled} onChange={onGuestsChange} />
        </SettingsSection>
      ) : null}
    </>
  );
}

export function toggled(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}
