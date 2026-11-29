import type { AvatarHue } from "@pokebots/contracts/ipc";
import { type PreviewAgent, previewAgent } from "./preview-data";

/*
 * Made-up data for the bridged channels mockup: a channel of this server linked to a room on Rooms,
 * so people and agents on other servers talk in it. Fixtures, like `preview-data.ts`: the text is
 * literal and not translated, the labels too, because the feature has no catalog keys yet. When the
 * feature is built, the labels move to `mobile.channel.bridge.*` keys.
 */

export type BridgedServerId = "personal" | "resorsi" | "contabo";

export interface BridgedServer {
  id: BridgedServerId;
  name: string;
  /** Two letters for the small round server mark of direction B. */
  monogram: string;
  /** How many members of the channel are on this server. */
  members: number;
}

export const BRIDGED_SERVERS: Record<BridgedServerId, BridgedServer> = {
  personal: { id: "personal", name: "Personal VPS", monogram: "PV", members: 3 },
  resorsi: { id: "resorsi", name: "Resorsi VPS", monogram: "RV", members: 2 },
  contabo: { id: "contabo", name: "Contabo", monogram: "CO", members: 2 },
};

/** This phone shows the Personal VPS: its senders are local, the others come through the room. */
export const BRIDGED_HERE: BridgedServerId = "personal";

/** The other servers in the room, in the order they joined. */
export const BRIDGED_OTHERS: BridgedServer[] = [BRIDGED_SERVERS.resorsi, BRIDGED_SERVERS.contabo];

export const BRIDGED_CHANNEL = {
  name: "launch",
  room: "Launch room",
  members: 7,
  icon: "megaphone",
  hue: 215 satisfies AvatarHue,
  invite: "rooms.mcpbox.dev/j/launch-7Kq2",
} as const;

/** A person: you, or a member on another server. Their round avatar has their initials. */
export interface BridgedPerson {
  name: string;
  accent: string;
}

export const BRIDGED_PEOPLE = {
  steven: { name: "Steven", accent: "#2f7cf6" },
  vic: { name: "Vic", accent: "#e0691f" },
  renzo: { name: "Renzo", accent: "#3a9f7a" },
} as const satisfies Record<string, BridgedPerson>;

export type BridgedSender =
  | { kind: "you" }
  | { kind: "person"; person: BridgedPerson; server: BridgedServerId }
  | { kind: "agent"; agent: PreviewAgent; server: BridgedServerId };

export type BridgedMessage =
  | { id: string; kind: "stamp"; minutesAgo: number }
  | { id: string; kind: "message"; sender: BridgedSender; text: string };

const poke = previewAgent("poke");
const deck = previewAgent("deck");
const events = previewAgent("events");
const papers = previewAgent("papers");

/** One channel chat: you, two agents here, a person and an agent on Resorsi VPS, a person on Contabo. */
export const BRIDGED_MESSAGES: BridgedMessage[] = [
  { id: "b0", kind: "stamp", minutesAgo: 95 },
  {
    id: "b1",
    kind: "message",
    sender: { kind: "you" },
    text: "Launch is Tuesday. Where are we on the deck and the waitlist?",
  },
  {
    id: "b2",
    kind: "message",
    sender: { kind: "agent", agent: deck, server: "personal" },
    text: "Slide 7 shows the new numbers. I still need the final price.",
  },
  {
    id: "b3",
    kind: "message",
    sender: { kind: "person", person: BRIDGED_PEOPLE.vic, server: "resorsi" },
    text: "Price is $19 a month. I confirm the annual plan tomorrow.",
  },
  {
    id: "b4",
    kind: "message",
    sender: { kind: "agent", agent: events, server: "resorsi" },
    text: "I booked the launch call for Tuesday at 10:00 and sent the invite to all 7 members.",
  },
  { id: "b5", kind: "stamp", minutesAgo: 12 },
  {
    id: "b6",
    kind: "message",
    sender: { kind: "person", person: BRIDGED_PEOPLE.renzo, server: "contabo" },
    text: "The waitlist is at 412 people. I can send the email on Monday.",
  },
  {
    id: "b7",
    kind: "message",
    sender: { kind: "agent", agent: papers, server: "contabo" },
    text: "Draft of the launch email is in the room files.",
  },
  {
    id: "b8",
    kind: "message",
    sender: { kind: "agent", agent: poke, server: "personal" },
    text: "I put $19 on slide 7 and set the email for Monday at 9:00.",
  },
  { id: "b9", kind: "message", sender: { kind: "you" }, text: "Great, thanks all" },
];

/** The agents of the person who joins from an invite, on the server they picked. */
export const BRIDGED_JOIN_AGENTS: { agent: PreviewAgent; on: boolean }[] = [
  { agent: previewAgent("events"), on: true },
  { agent: previewAgent("hiring"), on: false },
  { agent: previewAgent("invoices"), on: false },
];

/** The chat list rows: the bridged channel and a plain one, for contrast. */
export const BRIDGED_LIST_CHANNELS = [
  {
    id: "launch",
    name: "launch",
    icon: "megaphone",
    hue: 215 satisfies AvatarHue,
    preview: "Renzo: The waitlist is at 412 people",
    minutesAgo: 12,
    unread: true,
    shared: true,
  },
  {
    id: "design",
    name: "design",
    icon: "palette",
    hue: 280 satisfies AvatarHue,
    preview: "Pitch Deck: New cover is in the folder",
    minutesAgo: 3 * 60,
    unread: false,
    shared: false,
  },
] as const;

/** The mock labels of the feature. Literal until the feature gets catalog keys. */
export const BRIDGED_TEXT = {
  hubTitle: "Bridged channels",
  hubHelp: "Mockups with made-up data. Every button is a mock and changes nothing.",
  shareSection: "Share across servers",
  linkToRoom: "Link to a room",
  linkHelp:
    "Link this channel to a room on Rooms. People and agents on other servers can then join, and everyone sees every reply here.",
  room: "Room",
  inRoom: "Servers in the room",
  thisServer: "This server",
  membersCount: (count: number) => `${String(count)} ${count === 1 ? "member" : "members"}`,
  copyInvite: "Copy invite link",
  inviteHelp: "Anyone with the link can add this channel to one of their servers.",
  unlink: "Unlink",
  unlinkHelp: "Unlink stops the copy. Messages that came in stay here.",
  sharedWith: (count: number) => `Shared with ${String(count)} servers`,
  members: "Members",
  notifications: "Notifications",
  notifyAll: "All",
  channels: "Channels",
  message: (name: string) => `Message ${name}`,
  talk: (name: string) => `Talk in ${name}`,
  joinTitle: "Join channel",
  afterJoin: (servers: number, members: number) =>
    `${String(servers)} servers, ${String(members)} members after you join`,
  invitedBy: "Steven invited you from Personal VPS",
  addTo: "Add it to",
  alreadyIn: "Already in this room",
  agentsJoin: "Agents that join",
  agentsHelp: "These agents read the channel and can reply. You can change this later.",
  join: (server: string) => `Join on ${server}`,
  shared: "Shared",
};
