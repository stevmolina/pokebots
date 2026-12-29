import { readSharedRoomLook, type SharedRoomFace, type SharedRoomPerson } from "@pokebots/contracts/shared-rooms";

/** An agent a message can draw: a local record, or a room row that carries a face and an identity. */
export interface MentionSubject {
  id: string;
  name: string;
  serverId?: string;
  photoAgentId?: string;
  imageUrl?: string | null;
  avatarSeed?: string | null;
  avatarHue?: SharedRoomFace["hue"];
  avatarColor?: SharedRoomFace["color"];
  face?: SharedRoomFace;
  /** Same value on every id of one agent. Absent on an ordinary local record. */
  identity?: string;
}

/** The picture of a mention. A room face wins. A local agent uses its own picture. */
export function mentionLook(agent: MentionSubject): SharedRoomFace {
  if (agent.face?.seed) return agent.face;
  return {
    seed: agent.avatarSeed || agent.id,
    hue: agent.avatarHue ?? null,
    color: agent.avatarColor ?? null,
  };
}

/** The people the room shows for an owner, with or without the tag. */
function ownerPeople(people: readonly SharedRoomPerson[], owner: string): SharedRoomPerson[] {
  const direct = people.filter((person) => person.name === owner);
  if (direct.length > 0) return direct;
  return people.filter((person) => person.tag && owner === person.name + " #" + person.tag);
}

/**
 * The face beside a remote author. Two bots with one owner and name stay neutral:
 * the look the message keeps wins when readable, so a homonym never takes the first skin.
 */
export function remoteAuthorFace(
  people: readonly SharedRoomPerson[],
  owner: string,
  name: string,
  look: string | undefined,
): SharedRoomFace {
  const stored = readSharedRoomLook(look);
  const matches = ownerPeople(people, owner).flatMap((person) => person.agents.filter((agent) => agent.name === name));
  if (matches.length === 1) {
    return readSharedRoomLook(matches[0]?.look) ?? stored ?? { seed: owner + "/" + name, hue: null, color: null };
  }
  return stored ?? { seed: owner + "/" + name, hue: null, color: null };
}

/**
 * The room skin of a local author, by agent id, only inside the local person.
 * The same id under another owner never wins, in any order, and names are ignored.
 * Null keeps the local skin: a missing or unreadable look changes nothing.
 */
export function localAuthorFace(people: readonly SharedRoomPerson[], agentId: string): SharedRoomFace | null {
  for (const person of people) {
    if (!person.you) continue;
    const match = person.agents.find((agent) => agent.id === agentId);
    if (match) return readSharedRoomLook(match.look);
  }
  return null;
}
