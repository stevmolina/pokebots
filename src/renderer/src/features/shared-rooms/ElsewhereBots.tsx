/**
 * The bots of the person's other machines in the open room: the rows under "Your bots", and the adding.
 * A bot joins through its own machine, which opens the room with it. A failure stays on screen with a
 * retry, so that a chosen bot is never dropped with no word.
 */
import type { SharedRoomAgent, SharedRoomView } from "@pokebots/contracts/shared-rooms";
import { sharedRoomBotsElsewhere } from "@pokebots/contracts/shared-rooms-stored";
import { Button, ItemActions } from "@pokebots/ui";
import type { AgentProfile } from "@pokebots/ui/data";
import { ChannelMemberRow } from "@pokebots/ui/features/channels/ChannelMemberRow";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, Show } from "solid-js";
import { useChannels } from "../channels/channels-context";
import type { MachineBots } from "./room-machine-bots";

interface ElsewhereBot {
  key: string;
  id: string;
  serverId: string;
  name: string;
  profile: AgentProfile | undefined;
  /** The machine that owns it. Empty when this client cannot tell. */
  machine: string;
}

interface Joining {
  /** The room that the bot was chosen for. Another room shows nothing of it. */
  channelId: string;
  key: string;
  id: string;
  serverId: string;
  name: string;
  /** Empty while the request runs. */
  error: string;
}

export function createElsewhereBots(input: {
  channelId: () => string | undefined;
  room: () => SharedRoomView | undefined;
  /** My bots as the room lists them. */
  listed: () => readonly SharedRoomAgent[];
  /** The bots of the open machine. */
  localBots: () => readonly { id: string; name: string }[];
  lists: () => readonly MachineBots[];
}) {
  const channels = useChannels();
  const { t, errorMessage } = useText();
  const [joins, setJoins] = createSignal<Joining[]>([]);
  /** Added here, until the room lists them. */
  const [additions, setAdditions] = createSignal<(ElsewhereBot & { channelId: string })[]>([]);
  const joining = () => joins().filter((each) => each.channelId === input.channelId());
  const added = () => additions().filter((each) => each.channelId === input.channelId());
  const owner = (id: string) => input.lists().find((list) => list.bots.some((bot) => bot.id === id));

  const bots = (): ElsewhereBot[] => {
    const rows: ElsewhereBot[] = sharedRoomBotsElsewhere(input.listed(), {}, input.localBots()).map((bot) => {
      const list = bot.id ? owner(bot.id) : undefined;
      const known = list?.bots.find((each) => each.id === bot.id);
      return {
        key: bot.id ?? bot.name,
        id: bot.id ?? "",
        serverId: list?.machine.id ?? "",
        name: bot.name,
        profile: known?.profile,
        machine: list?.machine.name ?? "",
      };
    });
    const ids = new Set(rows.map((row) => row.id));
    return [...rows, ...added().filter((bot) => !ids.has(bot.id))];
  };

  async function add(bot: { id: string; serverId: string; name: string; profile?: AgentProfile | undefined }) {
    const room = input.room();
    const channelId = input.channelId();
    if (!room || !channelId) return;
    const key = `${channelId}:${bot.serverId}:${bot.id}`;
    const entry: Joining = { channelId, key, id: bot.id, serverId: bot.serverId, name: bot.name, error: "" };
    if (joins().some((each) => each.key === key && !each.error)) return;
    setJoins((current) => [...current.filter((each) => each.key !== key), entry]);
    const machine = input.lists().find((list) => list.machine.id === bot.serverId)?.machine.name ?? "";
    try {
      const result = await channels.sharedRooms.execute(
        {
          kind: "open",
          roomId: room.roomId,
          agentIds: [bot.id],
          // Never more access than this machine gives.
          guests: room.settings.guests === "off" ? "off" : "answer",
        },
        bot.serverId,
      );
      if (!result.connected) throw new Error(t("sharedRooms.machine.signedOut", { machine }));
      setJoins((current) => current.filter((each) => each.key !== key));
      setAdditions((current) => [
        ...current.filter((each) => each.key !== key),
        { channelId, key, id: bot.id, serverId: bot.serverId, name: bot.name, profile: bot.profile, machine },
      ]);
      void channels.refresh().catch(() => undefined);
    } catch (cause) {
      const error = errorMessage(cause, t("sharedRooms.failed"));
      setJoins((current) => current.map((each) => (each.key === key ? { ...each, error } : each)));
    }
  }

  return {
    bots,
    joining,
    added: () => added().map((bot) => bot.id),
    add,
    dismiss: (key: string) => setJoins((current) => current.filter((each) => each.key !== key)),
  };
}

export function ElsewhereBotRows(props: { bots: ReturnType<typeof createElsewhereBots> }) {
  const { t } = useText();
  return (
    <>
      <For each={props.bots.bots()}>
        {(bot) => (
          <ChannelMemberRow
            agent={bot.profile}
            fallbackName={bot.name}
            description={bot.machine || t("sharedRooms.otherMachine")}
          />
        )}
      </For>
      <For each={props.bots.joining()}>
        {(entry) => (
          <ChannelMemberRow
            fallbackName={entry.name}
            description={
              entry.error
                ? t("sharedRooms.addBotFailed", { name: entry.name, reason: entry.error })
                : t("sharedRooms.addingBot", { name: entry.name })
            }
            class="shared-bot-joining"
            actions={
              <Show when={entry.error}>
                <ItemActions>
                  <Button size="xs" variant="secondary" onClick={() => void props.bots.add(entry)}>
                    {t("common.retry")}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => props.bots.dismiss(entry.key)}>
                    {t("common.close")}
                  </Button>
                </ItemActions>
              </Show>
            }
          />
        )}
      </For>
    </>
  );
}
