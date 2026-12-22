import {
  type SharedRoomContact,
  type SharedRoomFace,
  type SharedRoomGuests,
  type SharedRoomInvitee,
  type SharedRoomPerson,
  type SharedRoomView,
  sharedRoomFace,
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

export function contactChip(contact: SharedRoomContact): PeopleChip {
  return { key: `contact:${contact.id}`, label: contact.name, invitee: { contactId: contact.id } };
}

/** An ID as the service shows it, such as `7K3M-Q9TD`. */
const ID_FORM = /^[a-z0-9]{4}-[a-z0-9]{4}$/iu;

/**
 * What one change of the people field gives: a chip and an empty field, or the text as typed. A comma
 * or a semicolon ends an entry. A space ends it only when the text is an address (`@alias`, email or
 * ID), so that a contact with a space in the name can still be searched.
 */
export function typedPeople(next: string): { chip: PeopleChip | null; text: string } {
  const typed = next.trim();
  const ends = /[,;]\s*$/u.test(next) || (/\s$/u.test(next) && (typed.includes("@") || ID_FORM.test(typed)));
  return ends ? { chip: addressChip(next), text: "" } : { chip: null, text: next };
}

/** What Done adds: the one contact that matches the typed text, else the text as an address. */
export function submittedPerson(text: string, matches: readonly SharedRoomContact[]): PeopleChip | null {
  const [only, ...others] = matches;
  if (text.trim() && only && others.length === 0) return contactChip(only);
  return addressChip(text);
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
  return null;
}

export interface RoomMention {
  key: string;
  /** The text the composer inserts after `@`. */
  name: string;
  /** The owner of another person's agent. Null for `everyone`. */
  owner: string | null;
  /** What the picture of that agent is drawn from. Null for `everyone`. */
  face: SharedRoomFace | null;
}

/** The mentions after my own agents: the open agents of other people, then everyone. */
export function roomMentions(room: SharedRoomView, everyone: string): RoomMention[] {
  return [
    ...room.people.flatMap((person) =>
      person.you
        ? []
        : person.agents
            .filter((agent) => agent.open)
            .map((agent) => ({
              key: `${person.id}:${agent.name}`,
              name: agent.name,
              owner: person.name,
              face: sharedRoomFace(room.people, person.name, agent.name),
            })),
    ),
    { key: "everyone", name: everyone, owner: null, face: null },
  ];
}
