import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import { Typography } from "heroui-native";
import { useMemo, useState } from "react";
import { useUniwind } from "uniwind";
import { AgentChoiceRow } from "@/features/agents/components/agent-choice-list";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOffline } from "@/features/workspace/model/server-status";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { GUEST_LABEL, GUESTS_ORDER } from "../model/shared-room";

/** Default guest permission for my agents in this room, with an optional tools warning. */
export function GuestsRow({
  value,
  disabled,
  showWarning = true,
  onChange,
}: {
  value: SharedRoomGuests;
  disabled?: boolean;
  showWarning?: boolean;
  onChange: (value: SharedRoomGuests) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  return (
    <SettingsRow
      description={
        showWarning && value === "work" ? (
          <Typography.Paragraph type="body-xs" className="text-warning-text">
            {t("mobile.channel.room.guestsWorkWarning")}
          </Typography.Paragraph>
        ) : undefined
      }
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

/** The agents for a room. A person with one agent brings it; with more, nothing is chosen for them. */
export function useRoomBots(serverId: string, initial: string[] = []) {
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const [picked, setPicked] = useState<string[] | undefined>(initial.length > 0 ? initial : undefined);
  const [only, ...others] = agents.filter((agent) => agent.serverId === serverId);
  const chosen = picked ?? (only && others.length === 0 ? [only.id] : []);
  return {
    chosen,
    toggle: (id: string) => setPicked(toggled(chosen, id)),
    reset: () => setPicked(undefined),
  };
}

/** The agents that this person puts in a room. It may stay empty. */
export function RoomBotsChoice({
  serverId,
  chosen,
  onToggle,
}: {
  serverId: string;
  chosen: readonly string[];
  onToggle: (agentId: string) => void;
}) {
  const { t } = useText();
  const agents = useMobileWorkspaceSelector((current) => current.agents);
  const server = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === serverId));
  const [search, setSearch] = useState("");
  const choices = useMemo(() => agents.filter((agent) => agent.serverId === serverId), [agents, serverId]);
  const query = search.trim().toLowerCase();
  const matches = choices.filter((agent) => agent.name.toLowerCase().includes(query));
  const visible = choices.filter((agent) => chosen.includes(agent.id) || matches.includes(agent));
  const noBots =
    server && showsOffline(server)
      ? "mobile.channel.room.botsDisconnected"
      : server && (server.state === "connecting" || server.state === "unknown")
        ? "mobile.channel.room.botsLoading"
        : "mobile.channel.form.noAgents";
  return (
    <SettingsSection title={t("mobile.channel.room.yourBots")}>
      {choices.length === 0 ? <SettingsNote>{t(noBots)}</SettingsNote> : null}
      {choices.length >= 7 ? (
        <SheetFormField
          label={t("mobile.channel.room.searchBots")}
          appearance="soft"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          returnKeyType="search"
        />
      ) : null}
      {visible.map((agent) => (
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
      {query && matches.length === 0 ? <SettingsNote>{t("mobile.channel.room.noMatchingBots")}</SettingsNote> : null}
    </SettingsSection>
  );
}

function toggled(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}
