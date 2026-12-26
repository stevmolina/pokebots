/**
 * What the Rooms REST API says about people, invitations and messages, for shared rooms. Each schema
 * reads the base service too: a field that only a newer service sends is optional.
 */
import type { SharedRoomContact, SharedRoomFeature } from "@pokebots/contracts/shared-rooms";
import { Schema } from "effect";

const text = Schema.String;
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(Schema.NullOr(schema));

const person = Schema.Struct({
  id: text,
  name: text,
  tag: optional(text),
  label: optional(text),
  handle: optional(text),
});
const room = Schema.Struct({
  id: text,
  name: text,
  paused: optional(Schema.Boolean),
  role: optional(text),
});
const file = Schema.Struct({ id: text, name: text, mime: text, size: Schema.Number });
const message = Schema.Struct({
  id: Schema.Number,
  author: text,
  kind: text,
  body: text,
  /** The first message of the thread that this one is in. */
  thread: optional(Schema.Number),
  at: optional(text),
  author_id: optional(text),
  bot_id: optional(text),
  agent: optional(text),
  event: optional(Schema.Struct({ type: text, user: optional(person) })),
  files: optional(Schema.Array(file)),
});

const decode = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(schema);

export const decodeMe = decode(
  Schema.Struct({
    user: Schema.Struct({ id: text, name: text, code: optional(text), handle: optional(text) }),
    features: optional(Schema.Array(text)),
  }),
);
export const decodeRoom = decode(Schema.Struct({ room }));
export const decodeRoomDetail = decode(
  Schema.Struct({
    room,
    members: Schema.Array(
      Schema.Struct({
        id: text,
        name: text,
        role: text,
        tag: optional(text),
        label: optional(text),
        online: optional(Schema.Boolean),
        avatar: optional(Schema.Unknown),
        bots: optional(
          Schema.Array(
            Schema.Struct({
              id: optional(text),
              name: text,
              open: optional(Schema.Boolean),
              look: optional(Schema.String),
              avatarUrl: optional(Schema.Unknown),
            }),
          ),
        ),
      }),
    ),
  }),
);
export const decodeMessages = decode(Schema.Struct({ messages: Schema.Array(message), room: optional(room) }));
export type RoomMessage = Schema.Schema.Type<typeof message>;
export const decodeUploaded = decode(Schema.Struct({ file: Schema.Struct({ id: text }) }));
export const decodeContacts = decode(Schema.Struct({ contacts: Schema.Array(person) }));
export const decodeContact = decode(Schema.Struct({ contact: person }));
export const decodeLink = decode(Schema.Struct({ invite: text }));
export const decodeInvitations = decode(
  Schema.Struct({
    invites: Schema.Array(
      Schema.Struct({
        id: text,
        room_name: text,
        inviter: person,
        created_at: optional(text),
        expires_at: optional(text),
      }),
    ),
  }),
);
export const decodeRoomInvites = decode(
  Schema.Struct({
    invites: Schema.Array(Schema.Struct({ id: text, invitee: person, expires_at: optional(text) })),
    links: Schema.Array(Schema.Struct({ id: Schema.Union([Schema.Number, text]) })),
  }),
);

const FEATURES: readonly SharedRoomFeature[] = ["handles", "members", "bots", "files", "once"];
export function knownFeatures(features: readonly string[] | null | undefined): SharedRoomFeature[] {
  return FEATURES.filter((feature) => features?.includes(feature));
}

/** The tag of "Name #1a2b", or "". */
export function labelTag(label: string | null | undefined): string {
  return /#([0-9a-z]{4})$/iu.exec(label ?? "")?.[1] ?? "";
}

export function contactOf(value: Schema.Schema.Type<typeof person>): SharedRoomContact {
  return {
    id: value.id.slice(0, 128),
    name: value.name.slice(0, 120),
    tag: (value.tag ?? labelTag(value.label)).slice(0, 16),
    handle: value.handle?.slice(0, 64) ?? null,
  };
}

/** The verified author of a room message, as the service labels it: "Agent · Name #tag" or "Name #tag". */
export function roomAuthor(message: RoomMessage): { agent: string | null; name: string; tag: string } {
  const label = message.author;
  const agent = message.kind === "agent" ? (message.agent ?? label.slice(0, Math.max(0, label.indexOf(" · ")))) : null;
  const person = message.kind === "agent" ? label.slice(label.indexOf(" · ") + 3) : label;
  const tag = labelTag(person);
  return { agent: agent || null, name: (tag ? person.slice(0, -(tag.length + 2)) : person).trim() || "?", tag };
}
