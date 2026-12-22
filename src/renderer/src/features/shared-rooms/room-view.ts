import { type SharedRoomPerson, type SharedRoomView, sharedRoomFace } from "@pokebots/contracts/shared-rooms";
import type { ComposerGuest } from "@pokebots/ui/features/conversation/composer-picker";
import type { TextValue } from "@pokebots/ui/text";

/** People past this many in the header become "N more". */
const NAMED = 3;

/** A person's name, with the tag only when two people of the room have the same name. */
export function personName(room: SharedRoomView, person: SharedRoomPerson, t: TextValue["t"]): string {
  const twice = room.people.some((other) => other.id !== person.id && other.name === person.name);
  return twice ? t("sharedRooms.personWithTag", { name: person.name, tag: person.tag }) : person.name;
}

/** Who is in the room, as the header says it: "Ben, Carla, and you". */
export function peopleSummary(room: SharedRoomView, t: TextValue["t"], format: TextValue["format"]): string {
  const others = room.people.filter((person) => !person.you);
  if (!others.length) return t("sharedRooms.onlyYou");
  const named = others.length > NAMED ? others.slice(0, NAMED - 1) : others;
  const rest = others.length - named.length;
  return format.list([
    ...named.map((person) => personName(room, person, t)),
    ...(rest ? [t("sharedRooms.moreAndYou", { count: rest })] : []),
    t("sharedRooms.andYou"),
  ]);
}

/**
 * The bots of other people that a mention can name. A name that two bots have, or that one of my bots
 * has too, is written with its owner.
 */
export function roomGuests(room: SharedRoomView, myBotNames: readonly string[]): ComposerGuest[] {
  const theirs = room.people
    .filter((person) => !person.you)
    .flatMap((person) =>
      person.agents.filter((agent) => agent.open).map((agent) => ({ name: agent.name, owner: person.name })),
    );
  const taken = [...myBotNames, ...theirs.map((bot) => bot.name)].map((name) => name.toLowerCase());
  return theirs.map((bot) => {
    const shared = taken.filter((name) => name === bot.name.toLowerCase()).length > 1;
    const face = sharedRoomFace(room.people, bot.owner, bot.name);
    return { ...bot, face, mention: shared ? `@${bot.name} (${bot.owner})` : `@${bot.name}` };
  });
}
