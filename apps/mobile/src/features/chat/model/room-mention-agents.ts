/**
 * Who a channel or a shared room can draw for an @mention.
 *
 * The phone used to give Markdown every agent of the server. Agents of other
 * people in the room were missing, and two agents with one name became whichever
 * stood last in that list.
 *
 * A row is one id a message may already contain. Rows of one agent share
 * `identity`: owner and id once an id exists, so a rename stays one agent.
 * A unique name keeps its old address when an id arrives. Two agents with no
 * id and the same name stay apart. The face is the room's look when it has one.
 */
import { type AvatarColor, type AvatarHue, isAvatarSeed } from "@pokebots/contracts/ipc-agent-identity";
import {
  readSharedRoomLook,
  roomPicture,
  roomRecipientAddress,
  type SharedRoomAgent,
  type SharedRoomFace,
  type SharedRoomPerson,
  type SharedRoomView,
  sharedRoomLook,
} from "@pokebots/contracts/shared-rooms";

export interface RoomMentionSource {
  serverId?: string;
  id: string;
  name: string;
  avatarSeed?: string | undefined;
  avatarHue?: AvatarHue | null | undefined;
  avatarColor?: AvatarColor | null | undefined;
}

export interface RoomMentionChannel {
  members: readonly { agentId: string }[];
}

export interface RoomMentionAgent {
  serverId?: string;
  photoAgentId?: string;
  imageUrl?: string | null;
  id: string;
  name: string;
  face: SharedRoomFace;
  /** Same value on every id of one agent, including an address from before the agent had an id. */
  identity: string;
}

const sameName = (left: string, right: string) =>
  left.trim().localeCompare(right.trim(), undefined, { sensitivity: "accent" }) === 0;

function nameKey(name: string): string {
  return name.trim().normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function localFace(agent: RoomMentionSource): SharedRoomFace {
  const look = readSharedRoomLook(
    sharedRoomLook({
      avatarSeed: agent.avatarSeed,
      avatarHue: agent.avatarHue ?? null,
      avatarColor: agent.avatarColor ?? null,
    }),
  );
  if (look) return look;
  return {
    seed: isAvatarSeed(agent.avatarSeed) ? agent.avatarSeed : agent.id,
    hue: agent.avatarHue ?? null,
    color: agent.avatarColor ?? null,
  };
}

function roomFace(
  person: SharedRoomPerson,
  agent: SharedRoomAgent,
  local: RoomMentionSource | undefined,
): SharedRoomFace {
  // Same fallback `sharedRoomRecipients` uses when a look cannot be read: the person's name, not their id.
  return (
    readSharedRoomLook(agent.look) ??
    (local ? localFace(local) : { seed: `${person.name}/${agent.name}`, hue: null, color: null })
  );
}

function uniqueName(agents: readonly SharedRoomAgent[], name: string): boolean {
  return agents.filter((agent) => sameName(agent.name, name)).length === 1;
}

/**
 * Owner plus id, so a rename does not split the agent. A row with no id keeps
 * the name only while that person has one agent of that name. Two rows with no
 * id and the same name stay apart.
 */
function identityFor(
  personId: string,
  agent: SharedRoomAgent,
  siblings: readonly SharedRoomAgent[],
  index: number,
  mine: boolean,
  localId: string | undefined,
): string {
  const id = agent.id ?? (mine ? localId : undefined);
  if (id) return `room:${personId}/id/${id}`;
  if (uniqueName(siblings, agent.name)) return `room:${personId}/name/${nameKey(agent.name)}`;
  return `room:${personId}/slot/${index}`;
}

function mentionIds(
  personId: string,
  agent: SharedRoomAgent,
  siblings: readonly SharedRoomAgent[],
  index: number,
  mine: boolean,
  localId: string | undefined,
): string[] {
  const ids: string[] = [];
  const add = (id: string | undefined) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  const wireId = localId ?? (mine ? agent.id : undefined);
  if (mine) add(wireId);
  const addressed = agent.id ?? (mine ? wireId : undefined);
  if (addressed) add(roomRecipientAddress(personId, { id: addressed, name: agent.name, open: agent.open }));
  // The name address is what an older roster wrote. It stays only when one agent has that name.
  if (uniqueName(siblings, agent.name)) {
    add(roomRecipientAddress(personId, { name: agent.name, open: agent.open }));
  }
  if (ids.length === 0) add(`room:${personId}/slot/${index}`);
  return ids;
}

function matchLocal(
  agent: SharedRoomAgent,
  pool: readonly RoomMentionSource[],
  used: ReadonlySet<string>,
): RoomMentionSource | undefined {
  // A roster id names that agent. Another local id with the same name is a different agent.
  if (agent.id) return pool.find((local) => local.id === agent.id && !used.has(local.id));
  const byName = pool.filter((local) => !used.has(local.id) && sameName(local.name, agent.name));
  return byName.length === 1 ? byName[0] : undefined;
}

function localRow(agent: RoomMentionSource): RoomMentionAgent {
  return {
    ...(agent.serverId ? { serverId: agent.serverId } : {}),
    id: agent.id,
    name: agent.name,
    face: localFace(agent),
    identity: `local:${agent.id}`,
  };
}

/**
 * Agents Markdown may draw in this chat.
 *
 * A channel limits the list to its members. A room adds the other people's
 * agents and keeps every id the messages already use. Without either, the list
 * is the agents that were passed in, so an ordinary chat is unchanged.
 */
export function roomMentionAgents(
  agents: readonly RoomMentionSource[],
  channel: RoomMentionChannel | null | undefined,
  room: SharedRoomView | null | undefined,
): RoomMentionAgent[] {
  const members = channel ? new Set(channel.members.map((member) => member.agentId)) : null;
  const pool = members ? agents.filter((agent) => members.has(agent.id)) : [...agents];
  if (!room) {
    return pool.map(localRow).sort((left, right) => compareText(left.identity, right.identity));
  }

  const used = new Set<string>();
  const rows: RoomMentionAgent[] = [];
  const seen = new Set<string>();
  const push = (row: RoomMentionAgent) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };

  const people = [...room.people].sort((left, right) => compareText(left.id, right.id));
  for (const person of people) {
    const bots = [...person.agents].sort(
      (left, right) => compareText(left.id ?? "", right.id ?? "") || compareText(left.name, right.name),
    );
    bots.forEach((bot, index) => {
      const local = person.you ? matchLocal(bot, pool, used) : undefined;
      if (local) used.add(local.id);
      const identity = identityFor(person.id, bot, person.agents, index, person.you, local?.id);
      const face = roomFace(person, bot, local);
      // A room address is not the local id used by the photo cache.
      const photo = local?.serverId
        ? { serverId: local.serverId, photoAgentId: local.id }
        : { imageUrl: roomPicture(bot.avatarUrl) };
      for (const id of mentionIds(person.id, bot, person.agents, index, person.you, local?.id)) {
        push({ id, name: bot.name, face, identity, ...photo });
      }
    });
  }

  for (const local of pool) {
    if (!used.has(local.id)) push(localRow(local));
  }
  return rows.sort((left, right) => compareText(left.identity, right.identity));
}
