/**
 * Who starts when a message is in a shared room, and why. Pure, so that one rule serves messages
 * written here and messages from the room.
 *
 * - A person starts my agent with a mention of it, anywhere in the text, with `@everyone`, or with a
 *   reply to its message.
 * - A message of a person that addresses no agent is `open`: a small model reads it and names my
 *   agent that answers, or none (`shared-room-judge.ts`). A message of an agent is never open, so
 *   agents cannot keep each other awake.
 * - An agent starts my agent only when its answer opens with a mention of it (a handoff).
 * - "@Name (Owner)" names the agent of that person. A plain "@Name" from here names mine. A plain
 *   "@Name" from another person names mine only when that person has no agent of that name.
 * - Agent messages in a row after a person's message are counted: a handoff starts work only while
 * the count stays at most `SHARED_ROOM_HANDOFF_LIMIT`, or the limit of the room when agents work
 *   together, with the answer that it starts. Then an answer also goes back to my agent that asked for it.
 */
import { chatTagReferences, expandChatTagReferences } from "@pokebots/contracts/chat-tag-references";
import { SHARED_ROOM_HANDOFF_LIMIT, type SharedRoomSettings } from "@pokebots/contracts/shared-rooms";

interface SharedRoomBot {
  id: string;
  name: string;
}

export interface SharedRoomMention {
  name: string;
  /** The person in "@Name (Owner)", or null. */
  owner: string | null;
}

export interface SharedRoomRequest {
  /** The text, with chat tags when it was written here. */
  text: string;
  author: {
    kind: "person" | "agent";
    /** The person who wrote it, or who owns the agent that wrote it. */
    person: string;
    /** Written with my Rooms account. */
    isMe: boolean;
  };
  me: string;
  /** My agents in the room. The agent that wrote the message is not in the list. */
  mine: readonly SharedRoomBot[];
  /** The agents of the other people. */
  theirs: readonly { owner: string; name: string }[];
  settings: SharedRoomSettings;
  /** The owner paused every agent in the room. */
  roomPaused: boolean;
  /** Agent messages in a row since the last person message, this one included. */
  agentsInARow: number;
  /** The agent whose message this one replies to: mine by id, or another person's. Null for none. */
  repliesTo: { agentId: string | null } | null;
  /** My agent whose handoff this message answers, or null. */
  askedBy: string | null;
  /** Another person wrote this message or one that led to it since the last person message. */
  fromGuest: boolean;
}

interface SharedRoomStart {
  agentId: string;
  /** `open`: a model chose the agent for a message with no address. */
  reason: "mention" | "everyone" | "handoff" | "reply" | "open";
}

export interface SharedRoomStarts {
  starts: SharedRoomStart[];
  /** The request is another person's: the `guests` setting decides how my agent answers. */
  guest: boolean;
  /** An agent would start, but the agents are at the limit. */
  stopped: boolean;
  /** A person wrote it and addressed no agent: a model decides who answers. */
  open: boolean;
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
const WORD_AFTER = /^[\p{L}\p{N}_-]/u;
const BETWEEN_MENTIONS = /^(?:[\s,:&]|and\b)*/iu;

/** The mentions at `text`, which starts with "@". Returns where the mention ends. */
function mentionAt(
  text: string,
  names: readonly string[],
  owners: readonly string[],
): { mention: SharedRoomMention; length: number } | null {
  const rest = text.slice(1);
  const found = names
    .filter((name) => same(rest.slice(0, name.length), name) && !WORD_AFTER.test(rest.slice(name.length)))
    .sort((a, b) => b.length - a.length)[0];
  if (found === undefined) return null;
  let length = 1 + found.length;
  const after = text.slice(length);
  const owner = owners.find((person) => same(after.slice(0, person.length + 3), ` (${person})`));
  if (owner !== undefined) length += owner.length + 3;
  return { mention: { name: found, owner: owner ?? null }, length };
}

/** The "@" mentions of known names in `text`. With `opening`, only those that the text starts with. */
export function sharedRoomMentions(
  text: string,
  names: readonly string[],
  owners: readonly string[],
  opening: boolean,
): SharedRoomMention[] {
  const known = [...names, "everyone"];
  const found: SharedRoomMention[] = [];
  if (opening) {
    let rest = text.trimStart();
    while (rest.startsWith("@")) {
      const hit = mentionAt(rest, known, owners);
      if (!hit) break;
      found.push(hit.mention);
      rest = rest.slice(hit.length).replace(BETWEEN_MENTIONS, "");
    }
    return found;
  }
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_@.])@/gu)) {
    const hit = mentionAt(text.slice(match.index), known, owners);
    if (hit) found.push(hit.mention);
  }
  return found;
}

export function sharedRoomStarts(input: SharedRoomRequest): SharedRoomStarts {
  const guest = input.fromGuest || !input.author.isMe;
  const none = { starts: [], guest, stopped: false, open: false };
  if (input.settings.paused || input.roomPaused) return none;
  const agent = input.author.kind === "agent";
  const tagged = new Set(chatTagReferences(input.text).flatMap((tag) => (tag.kind === "agent" ? [tag.id] : [])));
  const text = expandChatTagReferences(input.text);
  const names = [...new Set([...input.mine, ...input.theirs].map((bot) => bot.name))];
  const owners = [...new Set([input.me, input.author.person, ...input.theirs.map((bot) => bot.owner)])];
  const mentions = sharedRoomMentions(text, names, owners, agent);
  const senderHas = (name: string) =>
    !input.author.isMe && input.theirs.some((bot) => same(bot.owner, input.author.person) && same(bot.name, name));
  const starts = new Map<string, SharedRoomStart["reason"]>();
  for (const mention of mentions) {
    if (same(mention.name, "everyone") && !input.mine.some((bot) => same(bot.name, "everyone"))) {
      // An agent never asks every agent: that is how a room starts to talk to itself.
      if (!agent) for (const bot of input.mine) if (!starts.has(bot.id)) starts.set(bot.id, "everyone");
      continue;
    }
    if (mention.owner !== null ? !same(mention.owner, input.me) : senderHas(mention.name)) continue;
    for (const bot of input.mine) if (same(bot.name, mention.name)) starts.set(bot.id, agent ? "handoff" : "mention");
  }
  // A tag that was picked here names one agent of mine, whatever its name is.
  if (input.author.isMe && !agent) for (const bot of input.mine) if (tagged.has(bot.id)) starts.set(bot.id, "mention");
  const reply = agent || mentions.length || starts.size ? null : input.repliesTo;
  if (reply?.agentId && input.mine.some((bot) => bot.id === reply.agentId)) starts.set(reply.agentId, "reply");
  if (agent && input.settings.together && input.askedBy && !mentions.length) starts.set(input.askedBy, "reply");
  const wanted = [...starts].map(([agentId, reason]) => ({ agentId, reason }));
  if (guest && input.settings.guests === "off") return none;
  if (!agent) {
    const open = !wanted.length && !mentions.length && !tagged.size && !reply && input.mine.length > 0;
    return { starts: wanted, guest, stopped: false, open };
  }
  const limit = input.settings.together ? input.settings.togetherLimit : SHARED_ROOM_HANDOFF_LIMIT;
  if (input.agentsInARow >= limit) return { starts: [], guest, stopped: wanted.length > 0, open: false };
  return { starts: wanted, guest, stopped: false, open: false };
}
