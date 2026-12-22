import type {
  SharedRoomGuests,
  SharedRoomInvitee,
  SharedRoomPerson,
  SharedRoomView,
} from "@pokebots/contracts/shared-rooms";
import type { MobileTextKey } from "@pokebots/i18n/mobile";

export const GUEST_LABEL = {
  answer: "mobile.channel.room.guestsAnswer",
  work: "mobile.channel.room.guestsWork",
  off: "mobile.channel.room.guestsOff",
} as const satisfies Record<SharedRoomGuests, MobileTextKey>;

export const GUESTS_ORDER: readonly SharedRoomGuests[] = ["answer", "work", "off"];

export const INVITE_FAILURE_LABEL = {
  "not-found": "mobile.channel.room.failNotFound",
  "already-member": "mobile.channel.room.failMember",
  self: "mobile.channel.room.failSelf",
  limit: "mobile.channel.room.failLimit",
  failed: "mobile.channel.room.failOther",
} as const satisfies Record<string, MobileTextKey>;

/** A person in the people field: a known contact, or the typed `@alias`, ID or email. */
export interface PeopleChip {
  key: string;
  label: string;
  invitee: SharedRoomInvitee;
}

export function addressChip(text: string): PeopleChip | null {
  const address = text.trim().replace(/[,;]+$/u, "");
  if (!address) return null;
  return { key: `address:${address.toLocaleLowerCase()}`, label: address, invitee: { address } };
}

/** `7K3M-Q9TD`, `@ana` and the ID together, or null for a service with no aliases. */
export function identityText(me: { code: string | null; handle: string | null } | undefined): string | null {
  if (!me) return null;
  return [me.handle ? `@${me.handle}` : null, me.code].filter(Boolean).join(" · ") || null;
}

export function peopleNames(people: readonly SharedRoomPerson[]): { others: string[]; you: boolean } {
  return {
    others: people.filter((person) => !person.you).map((person) => person.name),
    you: people.some((person) => person.you),
  };
}

/** The one quiet line above the composer, or null. A removed person gets the closed chat instead. */
export function roomLine(room: SharedRoomView): MobileTextKey | null {
  if (room.connection === "signed-out") return "mobile.channel.room.lineSignedOut";
  if (room.connection === "offline") return "mobile.channel.room.lineOffline";
  if (room.paused || room.settings.paused) return "mobile.channel.room.linePaused";
  if (room.stopped) return "mobile.channel.room.lineStopped";
  return null;
}

export interface RoomMention {
  key: string;
  /** The text the composer inserts after `@`. */
  name: string;
  /** The owner of another person's agent. Null for `everyone`. */
  owner: string | null;
}

/** The mentions after my own agents: the open agents of other people, then everyone. */
export function roomMentions(room: SharedRoomView, everyone: string): RoomMention[] {
  return [
    ...room.people.flatMap((person) =>
      person.you
        ? []
        : person.agents
            .filter((agent) => agent.open)
            .map((agent) => ({ key: `${person.id}:${agent.name}`, name: agent.name, owner: person.name })),
    ),
    { key: "everyone", name: everyone, owner: null },
  ];
}
