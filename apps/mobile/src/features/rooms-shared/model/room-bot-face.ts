import { readSharedRoomLook, type SharedRoomAgent, type SharedRoomFace } from "@pokebots/contracts/shared-rooms";

/** A local agent that a room bot can be: its id is stable, its name may repeat. */
export interface RoomBotLocal {
  id: string;
  name: string;
  avatarSeed: string;
  avatarHue: SharedRoomFace["hue"];
  avatarColor: SharedRoomFace["color"];
}

type RoomBotRef = Pick<SharedRoomAgent, "id" | "name">;

/**
 * The one local agent that is the room bot. By stable id when the roster has
 * one; by name only when it names one local agent. Two rows with one name
 * stay without a local, so a face never takes the skin of the first homonym.
 */
export function matchRoomBotLocal<T extends RoomBotLocal>(
  locals: readonly (T | undefined)[],
  bot: RoomBotRef,
): T | undefined {
  const rows = locals.filter((row): row is T => row !== undefined);
  const matches = rows.filter((row) => (bot.id ? row.id === bot.id : row.name === bot.name));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * The skin of a room bot. A valid stored look wins over the local skin, so a
 * row keeps the skin of the room. Without one, the unequivocal local skin
 * stands in; without that, the neutral fallback.
 */
export function roomBotSkin(
  look: string | undefined,
  fallback: SharedRoomFace,
  local: Pick<RoomBotLocal, "avatarSeed" | "avatarHue" | "avatarColor"> | undefined,
): SharedRoomFace {
  return (
    readSharedRoomLook(look) ?? {
      seed: local?.avatarSeed ?? fallback.seed,
      hue: local?.avatarHue ?? fallback.hue,
      color: local?.avatarColor ?? fallback.color,
    }
  );
}
