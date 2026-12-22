import type { SharedRoomGuests } from "@pokebots/contracts/shared-rooms";
import {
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
const GUEST_KEYS = {
  answer: "sharedRooms.guests.answer",
  work: "sharedRooms.guests.work",
  off: "sharedRooms.guests.off",
} as const;

export interface RoomBot {
  id: string;
  name: string;
  /** Absent for a bot of another server than the open one. */
  profile?: AgentProfile | undefined;
}

/** What other people may ask of my bots, with the one warning that matters. */
export function GuestsSelect(props: { value: SharedRoomGuests; onChange: (value: SharedRoomGuests) => void }) {
  const { t } = useText();
  const labelId = createUniqueId();
  return (
    <div class="shared-row-field">
      <div class="shared-row">
        <span id={labelId} class="shared-row-label">
          {t("sharedRooms.othersCan")}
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
      <Show when={props.value === "work"}>
        <Text class="shared-warning" variant="body-sm">
          {t("sharedRooms.guests.workWarning")}
        </Text>
      </Show>
    </div>
  );
}

/** "Your bots": none chosen at first, and it may stay so. "Others can" appears once one is chosen. */
export function RoomBotPicker(props: {
  bots: RoomBot[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  guests: SharedRoomGuests;
  onGuests: (guests: SharedRoomGuests) => void;
}) {
  const { t } = useText();
  const prefix = createUniqueId();
  const [search, setSearch] = createSignal("");
  const listFades = createScrollFades();
  onSettled(() => listFades.stop);
  const matching = () => {
    const query = search().trim().toLowerCase();
    return query ? props.bots.filter((bot) => bot.name.toLowerCase().includes(query)) : props.bots;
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
      <Show when={props.chosen.length}>
        <div class="shared-block">
          <GuestsSelect value={props.guests} onChange={props.onGuests} />
        </div>
      </Show>
    </>
  );
}
