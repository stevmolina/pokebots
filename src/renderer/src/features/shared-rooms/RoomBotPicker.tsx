import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Input,
  Search,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@pokebots/ui";
import { createScrollFades } from "@pokebots/ui/components/createScrollFades";
import type { AgentProfile } from "@pokebots/ui/data";
import { ChannelMemberRow } from "@pokebots/ui/features/channels/ChannelMemberRow";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";

/** A search field appears only for a team that does not fit the list. */
const SEARCH_FROM = 7;
const GUESTS: SharedRoomGuests[] = ["answer", "work", "off"];
type BotPermissionChoice = "default" | SharedRoomGuests;
const BOT_PERMISSION_CHOICES: BotPermissionChoice[] = ["default", "answer", "work", "off"];
const GUEST_KEYS = {
  answer: "sharedRooms.guests.answer",
  work: "sharedRooms.guests.work",
  off: "sharedRooms.guests.off",
} as const;
const BOT_PILL_KEYS = {
  answer: "sharedRooms.botPermission.answerShort",
  work: "sharedRooms.botPermission.workShort",
  off: "sharedRooms.botPermission.offShort",
} as const;

export interface RoomBot {
  id: string;
  name: string;
  /** Absent for a bot of another server than the open one. */
  profile?: AgentProfile | undefined;
}

/** What other people may ask of my bots by default, with an optional tools warning. */
export function GuestsSelect(props: {
  value: SharedRoomGuests;
  onChange: (value: SharedRoomGuests) => void;
  showWarning?: boolean | undefined;
  class?: string | undefined;
}) {
  const { t } = useText();
  const labelId = createUniqueId();
  return (
    <div class={props.class ? `shared-row-field ${props.class}` : "shared-row-field"}>
      <div class="shared-row">
        <span id={labelId} class="shared-row-label">
          {t("sharedRooms.defaultPermission")}
        </span>
        <Select<SharedRoomGuests>
          options={GUESTS}
          value={props.value}
          onChange={(value) => {
            if (value && value !== props.value) props.onChange(value);
          }}
          itemComponent={(item) => <SelectItem item={item.item}>{t(GUEST_KEYS[item.item.rawValue])}</SelectItem>}
        >
          <SelectTrigger size="sm" aria-labelledby={labelId}>
            <SelectValue<SharedRoomGuests>>
              {(state) => {
                const value = state.selectedOption();
                return value && t(GUEST_KEYS[value]);
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent class="shared-room-select" />
        </Select>
      </div>
      <Show when={props.showWarning !== false && props.value === "work"}>
        <Text class="shared-warning" variant="body-sm">
          {t("sharedRooms.guests.workWarning")}
        </Text>
      </Show>
    </div>
  );
}

/** Compact per-bot permission pill: subtle gray when inheriting the default, colored pill when customized. */
export function BotPermissionSelect(props: {
  botName: string;
  defaultPermission: SharedRoomGuests;
  override: SharedRoomGuests | null;
  disabled?: boolean | undefined;
  onChange: (next: SharedRoomGuests | null) => void;
}) {
  const { t } = useText();
  const current = (): BotPermissionChoice => props.override ?? "default";
  const effective = (): SharedRoomGuests => props.override ?? props.defaultPermission;
  const optionLabel = (choice: BotPermissionChoice) =>
    choice === "default"
      ? t("sharedRooms.botPermission.useDefault", { permission: t(GUEST_KEYS[props.defaultPermission]) })
      : t(GUEST_KEYS[choice]);
  const triggerLabel = () =>
    props.override === null ? t("sharedRooms.botPermission.default") : t(BOT_PILL_KEYS[props.override]);
  return (
    <Select<BotPermissionChoice>
      options={BOT_PERMISSION_CHOICES}
      value={current()}
      sameWidth={false}
      placement="bottom-end"
      disabled={Boolean(props.disabled)}
      onChange={(next) => {
        if (!next) return;
        if (next === "default") {
          if (props.override !== null) props.onChange(null);
          return;
        }
        if (next !== props.override) props.onChange(next);
      }}
      itemComponent={(item) => <SelectItem item={item.item}>{optionLabel(item.item.rawValue)}</SelectItem>}
    >
      <SelectTrigger
        size="sm"
        class="shared-bot-permission-trigger"
        data-override={props.override === null ? "false" : "true"}
        data-permission={effective()}
        aria-label={t("sharedRooms.botPermission.label", { name: props.botName })}
      >
        <SelectValue<BotPermissionChoice>>{() => triggerLabel()}</SelectValue>
      </SelectTrigger>
      <SelectContent class="shared-room-select shared-bot-permission-menu" />
    </Select>
  );
}

/** Where the read of another server's bots stands. */
export interface RoomBotsStatus {
  status: "loading" | "failed" | "read";
  onRetry: () => void;
}

/** "Your bots": which of my bots come to the room. It may stay empty. */
export function RoomBotPicker(props: {
  bots: RoomBot[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  /** Absent when the bots are of the open server. */
  read?: RoomBotsStatus | undefined;
}) {
  const { t } = useText();
  const prefix = createUniqueId();
  const [search, setSearch] = createSignal("");
  const listFades = createScrollFades();
  onSettled(() => listFades.stop);
  const matching = () => {
    const query = search().trim().toLowerCase();
    return query
      ? props.bots.filter((bot) => props.chosen.includes(bot.id) || bot.name.toLowerCase().includes(query))
      : props.bots;
  };
  createEffect(
    () => matching(),
    () => listFades.remeasure(),
  );
  const toggle = (id: string, checked: boolean) =>
    props.onChange(
      checked ? [...props.chosen.filter((other) => other !== id), id] : props.chosen.filter((other) => other !== id),
    );
  return (
    <>
      <Show when={props.read?.status === "loading"}>
        <Text class="shared-block" variant="body-sm" role="status">
          {t("sharedRooms.loadingBots")}
        </Text>
      </Show>
      <Show when={props.read?.status === "failed"}>
        <Alert class="shared-block shared-bots-failed" tone="danger" role="alert">
          <AlertDescription>{t("sharedRooms.botsFailed")}</AlertDescription>
          <Button size="xs" variant="secondary" onClick={() => props.read?.onRetry()}>
            {t("common.retry")}
          </Button>
        </Alert>
      </Show>
      <Show when={props.bots.length}>
        <fieldset class="channel-picker">
          <legend>{t("sharedRooms.yourBots")}</legend>
          <Show when={props.bots.length >= SEARCH_FROM}>
            <label class="search-field channel-member-search">
              <Search class="channel-search-icon" aria-hidden="true" />
              <Input
                type="search"
                aria-label={t("sharedRooms.searchBots")}
                placeholder={t("sharedRooms.searchBots")}
                value={search()}
                onValueChange={setSearch}
              />
            </label>
          </Show>
          <div ref={listFades.bind} class={["channel-picker-list", listFades.classes()]} onScroll={listFades.measure}>
            <div class="channel-picker-body">
              <For each={matching()}>
                {(bot) => (
                  <label class="channel-picker-entry" for={`${prefix}-${bot.id}`}>
                    <ChannelMemberRow
                      agent={bot.profile}
                      fallbackName={bot.name}
                      leading={
                        <Checkbox
                          id={`${prefix}-${bot.id}`}
                          checked={props.chosen.includes(bot.id)}
                          onChange={(event) => toggle(bot.id, event.currentTarget.checked)}
                        />
                      }
                    />
                  </label>
                )}
              </For>
              <Show when={!matching().length}>
                <div class="channel-picker-empty">
                  <p>{t("sharedRooms.noBots")}</p>
                </div>
              </Show>
            </div>
          </div>
        </fieldset>
      </Show>
    </>
  );
}
