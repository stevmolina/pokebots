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
 * - I can have the same room on several machines. A name that only a bot of another machine has is left
 *   to that machine. When both have it, the machine where I wrote answers.
 * - A picked recipient identifies an account and bot. Plain text from older clients can start
 *   a bot only when one recipient matches the address.
 * - Agent messages in a row after a person's message are counted: a handoff starts work only while
 * the count stays at most `SHARED_ROOM_HANDOFF_LIMIT`, or the limit of the room when agents work
 *   together, with the answer that it starts. Then an answer also goes back to my agent that asked for it.
 */
import { chatTagReferences, expandChatTagReferences, leadingAddress } from "@pokebots/contracts/chat-tag-references";
import {
  readRoomRecipientAddress,
  SHARED_ROOM_HANDOFF_LIMIT,
  type SharedRoomSettings,
  sharedRoomBotGuestPermission,
} from "@pokebots/contracts/shared-rooms";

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
  myAccountId?: string;
  myOwnerLabel?: string;
  /** My agents in the room. The agent that wrote the message is not in the list. */
  mine: readonly SharedRoomBot[];
  /** My agents that my other machines listed in the room. */
  elsewhere?: readonly { name: string }[];
  /** Where the message was written: in this chat, on another Pokebots server, or in Rooms itself. */
  origin?: "here" | "host" | "rooms";
  /** The agents of the other people. */
  theirs: readonly { owner: string; ownerLabel?: string; name: string }[];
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
  /** The sender must select a recipient because more than one matches the written address. */
  ambiguous?: boolean;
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
  const owner =
    owners
      .filter((person) => same(after.slice(0, person.length + 3), ` (${person})`))
      .sort((a, b) => b.length - a.length)[0] ?? /^ \(([^)\r\n]+)\)/u.exec(after)?.[1];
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
  const tags = agent ? leadingAddress(input.text).mentions : chatTagReferences(input.text);
  const tagged = tags.filter((tag) => tag.kind === "agent");
  // A picked tag is addressed by ID. Its old visible name must not count as a second mention.
  let untagged = input.text;
  for (const tag of chatTagReferences(input.text).reverse())
    if (tag.kind === "agent") untagged = untagged.slice(0, tag.start) + " " + untagged.slice(tag.end);
  const text = expandChatTagReferences(untagged);
  const myself = { owner: input.me, ownerLabel: input.myOwnerLabel ?? input.me };
  const candidates = [
    ...input.mine.map((bot) => ({ ...bot, ...myself, local: true, elsewhere: false })),
    ...(input.elsewhere ?? []).map((bot) => ({ name: bot.name, ...myself, id: "", local: false, elsewhere: true })),
    ...input.theirs.map((bot) => ({ ...bot, id: "", local: false, elsewhere: false })),
  ];
  const names = [...new Set(candidates.map((bot) => bot.name))];
  const owners = [...new Set(candidates.flatMap((bot) => [bot.owner, bot.ownerLabel ?? bot.owner]))];
  const mentions = sharedRoomMentions(text, names, owners, agent);
  const starts = new Map<string, SharedRoomStart["reason"]>();
  let ambiguous = false;
  const reason = agent ? "handoff" : "mention";
  for (const tag of tagged) {
    const target = readRoomRecipientAddress(tag.id);
    if (!target) {
      if (input.author.isMe && !agent && input.mine.some((bot) => bot.id === tag.id)) starts.set(tag.id, "mention");
      continue;
    }
    if (target.personId !== input.myAccountId) continue;
    const matches = input.mine.filter((bot) =>
      target.byId ? bot.id === target.bot : same(bot.name.trim().slice(0, 60), target.bot),
    );
    if (matches.length === 1 && matches[0]) starts.set(matches[0].id, reason);
    else if (matches.length > 1) ambiguous = true;
  }
  for (const mention of mentions) {
    if (same(mention.name, "everyone") && mention.owner === null) {
      // An agent never asks every agent: that is how a room starts to talk to itself.
      if (!agent) for (const bot of input.mine) if (!starts.has(bot.id)) starts.set(bot.id, "everyone");
      continue;
    }
    let matches = candidates.filter(
      (bot) =>
        same(bot.name, mention.name) &&
        (mention.owner === null || same(mention.owner, bot.owner) || same(mention.owner, bot.ownerLabel ?? bot.owner)),
    );
    if (input.author.isMe && matches.some((bot) => bot.local)) {
      // I wrote on another server that has this name too: its bot answers.
      if (input.origin === "host" && matches.some((bot) => bot.elsewhere)) continue;
      matches = matches.filter((bot) => !bot.elsewhere);
    }
    if (matches.length > 1) ambiguous = true;
    if (matches.length === 1 && matches[0]?.local) starts.set(matches[0].id, reason);
  }
  const reply = agent || mentions.length || tagged.length || starts.size ? null : input.repliesTo;
  if (reply?.agentId && input.mine.some((bot) => bot.id === reply.agentId)) starts.set(reply.agentId, "reply");
  if (agent && input.settings.together && input.askedBy && !mentions.length && !tagged.length)
    starts.set(input.askedBy, "reply");
  const rawWanted = [...starts].map(([agentId, reason]) => ({ agentId, reason }));
  const wanted = guest
    ? rawWanted.filter(({ agentId }) => sharedRoomBotGuestPermission(input.settings, agentId) !== "off")
    : rawWanted;
  if (!agent) {
    const anyEligible =
      !guest || input.mine.some((bot) => sharedRoomBotGuestPermission(input.settings, bot.id) !== "off");
    const open =
      !rawWanted.length && !mentions.length && !tagged.length && !reply && anyEligible && input.mine.length > 0;
    return { starts: wanted, guest, stopped: false, open, ...(ambiguous ? { ambiguous } : {}) };
  }
  const limit = input.settings.together ? input.settings.togetherLimit : SHARED_ROOM_HANDOFF_LIMIT;
  if (input.agentsInARow >= limit) return { starts: [], guest, stopped: wanted.length > 0, open: false };
  return { starts: wanted, guest, stopped: false, open: false };
}
