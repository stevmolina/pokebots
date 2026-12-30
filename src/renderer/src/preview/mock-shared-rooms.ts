// The preview's shared rooms: an in-memory Rooms account of Ana, with Ben as a teammate, one waiting
// invitation and one room chat. Every request changes this state, so the UI can be built against it.
import { type AgentEvent, CHANNEL_CHANGE_ITEM_TYPE, type Channel, type ChannelMessage } from "@pokebots/contracts/ipc";
import {
  applySharedRoomSettings,
  SHARED_ROOM_DEFAULT_SETTINGS,
  type SharedRoomContact,
  type SharedRoomFeature,
  type SharedRoomGuests,
  type SharedRoomInvitation,
  type SharedRoomInvitee,
  type SharedRoomMe,
  type SharedRoomPendingInvite,
  type SharedRoomPerson,
  type SharedRoomSettings,
  type SharedRoomsRequest,
  type SharedRoomsResult,
  type SharedRoomView,
  sharedRoomBotGuestPermission,
} from "@pokebots/contracts/shared-rooms";

const HERO_PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#3b4252"/><rect x="40" y="60" width="240" height="24" rx="6" fill="#eceff4"/><rect x="40" y="100" width="320" height="12" rx="6" fill="#a3adc2"/><rect x="40" y="150" width="120" height="36" rx="8" fill="#88c0d0"/></svg>',
)}`;

const FEATURES: SharedRoomFeature[] = ["handles", "members", "bots", "files", "once"];

const ANA = { id: "u_ana", name: "Ana", tag: "4f2a", handle: "ana" };
const BEN: SharedRoomContact = { id: "u_ben", name: "Ben", tag: "9c1e", handle: "ben" };
const CARLA: SharedRoomContact = { id: "u_carla", name: "Carla", tag: "77b0", handle: null };

export interface MockSharedRoomsHost {
  channels: Map<string, Channel>;
  messages: Map<string, ChannelMessage[]>;
  emit: (event: AgentEvent) => void;
  agentName: (agentId: string) => string;
}

/** A state of the seeded room that a story shows. */
export interface MockSharedRoomsScenario {
  /** What the room chat says about itself. */
  room?: Partial<Pick<SharedRoomView, "connection" | "paused" | "stopped" | "role" | "name" | "settings">>;
  /** No other person yet, and no message. */
  alone?: boolean;
  /** An invitation still waits, with `alone`. */
  waiting?: boolean;
  /** How many invitations wait. One without it. */
  invitations?: number;
  /** Names of 40 unbroken characters. */
  longNames?: boolean;
  /** My own bots are paused in the room. */
  botsPaused?: boolean;
  /** Messages of the room that the reader has not seen. */
  unread?: number;
  /** A thread under the review of the Designer bot, with three replies. */
  thread?: boolean;
  /** No Rooms account is connected. */
  signedOut?: boolean;
  /** Additional agents of mine in the seeded room, for multi-bot stories. */
  extraAgentIds?: string[];
  /** What the Rooms service can do. An old one has none of this. */
  features?: SharedRoomFeature[];
}

export function createMockSharedRooms(
  host: MockSharedRoomsHost,
  seedAgentId?: string,
  scenario: MockSharedRoomsScenario = {},
) {
  const me: SharedRoomMe = { id: ANA.id, name: ANA.name, tag: ANA.tag, code: "7K3M-Q9TD", handle: ANA.handle };
  const contacts: SharedRoomContact[] = [BEN, CARLA];
  const invitations: SharedRoomInvitation[] = [];
  const pending = new Map<string, SharedRoomPendingInvite[]>();
  const links = new Map<string, number>();
  const features = scenario.features ?? FEATURES;
  let next = 0;
  const id = (prefix: string) => `${prefix}_preview_${++next}`;
  const now = () => new Date().toISOString();

  const rooms = () => [...host.channels.values()].filter((channel) => channel.room && !channel.archived);
  const roomChannel = (channelId: string) => {
    const channel = host.channels.get(channelId);
    if (!channel?.room) throw new Error("This room does not exist.");
    return { channel, room: channel.room };
  };
  const changed = (channel: Channel) => {
    host.emit({ type: "channels-changed", channelId: channel.id, revision: channel.revision });
    host.emit({ type: "shared-rooms-changed" });
  };
  const save = (channel: Channel, room: SharedRoomView, fields: Partial<Channel> = {}) => {
    const updated: Channel = { ...channel, ...fields, room, revision: channel.revision + 1 };
    host.channels.set(channel.id, updated);
    changed(updated);
    return updated;
  };

  const you = (
    role: SharedRoomPerson["role"],
    agentIds: string[],
    settings: Pick<SharedRoomSettings, "guests" | "botGuests" | "paused">,
  ): SharedRoomPerson => ({
    id: ANA.id,
    name: ANA.name,
    tag: ANA.tag,
    role,
    you: true,
    online: true,
    agents: agentIds.map((agentId) => ({
      id: agentId,
      name: host.agentName(agentId),
      open: !settings.paused && sharedRoomBotGuestPermission(settings, agentId) !== "off",
    })),
  });
  const teammate = (contact: SharedRoomContact, role: SharedRoomPerson["role"]): SharedRoomPerson => ({
    id: contact.id,
    name: contact.name,
    tag: contact.tag,
    role,
    you: false,
    online: contact.id === BEN.id,
    agents:
      contact.id === BEN.id
        ? [
            { name: "Designer", open: true },
            { name: "Researcher", open: false },
          ]
        : [],
  });

  function openRoom(input: {
    name: string;
    role: SharedRoomPerson["role"];
    others: SharedRoomPerson[];
    agentIds: string[];
    guests: SharedRoomGuests;
    roomId?: string;
  }): Channel {
    const roomId = input.roomId ?? id("r");
    const existing = rooms().find((channel) => channel.room?.roomId === roomId);
    if (existing) return existing;
    const channel: Channel = {
      id: id("channel-room"),
      name:
        input.name
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-+|-+$/gu, "") || "room",
      title: input.name,
      instructions: "",
      isolated: true,
      members: input.agentIds.map((agentId) => ({ agentId })),
      leadAgentId: null,
      archived: false,
      revision: 1,
      createdAt: now(),
      bridge: { roomId, roomName: input.name, servers: [], paused: false },
      room: {
        roomId,
        name: input.name,
        role: input.role,
        people: [
          you(input.role, input.agentIds, { ...SHARED_ROOM_DEFAULT_SETTINGS, guests: input.guests }),
          ...input.others,
        ],
        settings: { ...SHARED_ROOM_DEFAULT_SETTINGS, guests: input.guests },
        paused: false,
        connection: "ok",
        stopped: false,
        features: [...features],
      },
    };
    host.channels.set(channel.id, channel);
    host.messages.set(channel.id, []);
    changed(channel);
    return channel;
  }

  function invite(channelId: string, people: SharedRoomInvitee[]): NonNullable<SharedRoomsResult["failed"]> {
    const failed: NonNullable<SharedRoomsResult["failed"]> = [];
    const list = pending.get(channelId) ?? [];
    for (const entry of people) {
      const value = "contactId" in entry ? entry.contactId : entry.address;
      const address = value.replace(/^@/u, "").toLowerCase();
      const contact = contacts.find(
        (candidate) =>
          candidate.id === value ||
          candidate.handle === address ||
          `${candidate.name.toLowerCase()}@example.com` === address,
      );
      if (address === ANA.handle || address === "ana@example.com") failed.push({ value, reason: "self" });
      else if (!contact) failed.push({ value, reason: "not-found" });
      else if (roomChannel(channelId).room.people.some((person) => person.id === contact.id))
        failed.push({ value, reason: "already-member" });
      else if (!list.some((item) => item.person.id === contact.id))
        list.push({ id: id("inv"), person: contact, expiresAt: new Date(Date.now() + 72 * 3_600_000).toISOString() });
    }
    pending.set(channelId, list);
    host.emit({ type: "shared-rooms-changed" });
    return failed;
  }

  function seed(agentId: string) {
    const memberIds = [...new Set([agentId, ...(scenario.extraAgentIds ?? [])])];
    const room = openRoom({
      name: "Launch week",
      role: "owner",
      others: [teammate(BEN, "member")],
      agentIds: memberIds,
      guests: "answer",
      roomId: "r_launch_week",
    });
    const mine = host.agentName(agentId);
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    /** A line of the room about a person, as the host writes it. */
    const note: ChannelMessage["author"] = { kind: "coordinator", id: "shared-room", name: "" };
    const lines: [ChannelMessage["author"], "user" | "assistant", string, number][] = [
      [note, "assistant", "Carla joined the room.", 41],
      [note, "assistant", "Carla left the room.", 39],
      [note, "assistant", "Ben joined the room.", 36],
      [
        {
          kind: "member",
          id: "local-user:user-1",
          name: ANA.name,
          shared: { name: ANA.name, kind: "person", you: true },
        },
        "user",
        "Ben, can your Designer look at the launch page before Friday?",
        34,
      ],
      [
        {
          kind: "member",
          id: "room:rooms:p:ben00001",
          name: BEN.name,
          shared: { name: BEN.name, kind: "person" },
        },
        "user",
        "Sure. @Designer (Ben) review the headline and the hero.",
        32,
      ],
      [
        {
          kind: "member",
          id: "room:rooms:p:ben00001",
          name: BEN.name,
          shared: { name: BEN.name, kind: "person" },
        },
        "user",
        "I check the footer after lunch.",
        31.5,
      ],
      [
        {
          kind: "member",
          id: "room:rooms:p:ben00001",
          name: BEN.name,
          shared: { name: BEN.name, kind: "person" },
        },
        "user",
        "Then the pricing page.",
        31,
      ],
      [
        {
          kind: "agent",
          id: "room:rooms:a:ben00002",
          name: "Designer · Ben",
          shared: { name: "Designer", owner: BEN.name, kind: "agent" },
        },
        "assistant",
        "The headline is clear. The hero needs one call to action, not two.",
        30,
      ],
      [
        {
          kind: "agent",
          id: agentId,
          name: mine,
          shared: { name: mine, owner: ANA.name, kind: "agent", you: true },
        },
        "assistant",
        "I can draft the single button copy: **Start free**.",
        12,
      ],
    ];
    host.messages.set(
      room.id,
      lines.map(([author, role, text, minutesAgo], index) => ({
        id: `room-message-${index + 1}`,
        channelId: room.id,
        sequence: index + 1,
        author,
        taskId: null,
        superseded: false,
        message: {
          id: `room-message-${index + 1}`,
          // The host stores its own notes as system messages, which the chat draws as marker lines.
          author: author.kind === "coordinator" ? "system" : role,
          text,
          createdAt: at(minutesAgo),
          status: "completed",
          replyToMessageId: null,
          ...(author.kind === "coordinator" ? { itemType: CHANNEL_CHANGE_ITEM_TYPE, source: "system" as const } : {}),
        },
      })),
    );
    // Ben's file, and my bot's answer quotes what it replies to.
    const seeded = host.messages.get(room.id) ?? [];
    const review = seeded.find((entry) => entry.message.text.startsWith("The headline"));
    if (review)
      review.message.attachments = [
        {
          id: "att_launch_review",
          name: "launch-page-review.pdf",
          size: 184_320,
          kind: "file",
          mimeType: "application/pdf",
          previewKind: "pdf",
          previewUrl: null,
        },
      ];
    const question = seeded.find((entry) => entry.message.text.startsWith("Sure."));
    if (question)
      question.message.attachments = [
        {
          id: "att_launch_hero",
          name: "hero.png",
          size: 52_400,
          kind: "image",
          mimeType: "image/svg+xml",
          previewKind: "image",
          previewUrl: HERO_PICTURE,
        },
      ];
    const answer = seeded.at(-1);
    if (answer && review) answer.message.replyToMessageId = review.id;
    if (scenario.thread && review) {
      const ana: ChannelMessage["author"] = {
        kind: "member",
        id: "local-user:user-1",
        name: ANA.name,
        shared: { name: ANA.name, kind: "person", you: true },
      };
      const ben: ChannelMessage["author"] = {
        kind: "member",
        id: "room:rooms:p:ben00001",
        name: BEN.name,
        shared: { name: BEN.name, kind: "person" },
      };
      const bot: ChannelMessage["author"] = {
        kind: "agent",
        id: agentId,
        name: mine,
        shared: { name: mine, owner: ANA.name, kind: "agent", you: true },
      };
      const replies: [ChannelMessage["author"], string, number][] = [
        [ana, `Which button stays? @${mine} compare the two.`, 28],
        [bot, "Keep **Start free**. It names the result, and the second button only repeats the menu.", 27],
        [ben, "Agreed. I remove the other one today.", 9],
      ];
      replies.forEach(([author, text, minutesAgo], index) => {
        const replyId = `room-thread-${index + 1}`;
        seeded.push({
          id: replyId,
          channelId: room.id,
          sequence: lines.length + index + 1,
          author,
          taskId: null,
          superseded: false,
          threadRootId: review.id,
          message: {
            id: replyId,
            author: author.kind === "agent" ? "assistant" : "user",
            text,
            createdAt: at(minutesAgo),
            status: "completed",
            replyToMessageId: null,
          },
        });
      });
    }
    pending.set(room.id, [{ id: "inv_carla", person: CARLA, expiresAt: null }]);
    const long = "Konstantinopolitanischerdudelsackpfeifer";
    for (let index = 0; index < (scenario.invitations ?? 1); index += 1)
      invitations.push({
        id: index ? `inv_pricing_${index}` : "inv_pricing",
        roomName: scenario.longNames ? long : index ? `Pricing review ${index + 1}` : "Pricing review",
        from: scenario.longNames ? { ...BEN, name: long } : BEN,
        createdAt: at(8),
        expiresAt: new Date(Date.now() + 72 * 3_600_000).toISOString(),
      });
    adjust(room.id, long);
  }

  function adjust(channelId: string, long: string) {
    const { channel, room } = roomChannel(channelId);
    let people = room.people;
    if (scenario.alone) {
      people = people.filter((person) => person.you);
      host.messages.set(channelId, []);
      if (!scenario.waiting) pending.delete(channelId);
    }
    if (scenario.longNames) {
      people = people.map((person) => (person.you ? person : { ...person, name: long }));
      // The bots of other people and their owners have long names too.
      host.messages.set(
        channelId,
        (host.messages.get(channelId) ?? []).map((entry) =>
          entry.author.shared?.kind === "agent" && !entry.author.shared.you
            ? { ...entry, author: { ...entry.author, shared: { ...entry.author.shared, name: long, owner: long } } }
            : entry,
        ),
      );
    }
    const role = scenario.room?.role;
    if (role === "member")
      people = people.map((person) => ({ ...person, role: person.you ? ("member" as const) : ("owner" as const) }));
    if (scenario.room?.stopped) {
      // The host says it in the history, so the chat says it there only.
      const list = host.messages.get(channelId) ?? [];
      const last = list.at(-1);
      if (last) {
        const note = "Your bots stopped at the turn limit. Send a message to let them continue.";
        host.messages.set(channelId, [
          ...list,
          {
            ...last,
            id: "room-message-limit",
            sequence: last.sequence + 1,
            author: { id: "coordinator", kind: "coordinator", name: "" },
            message: {
              id: "room-message-limit",
              author: "system",
              text: note,
              createdAt: new Date(Date.now() - 60_000).toISOString(),
              status: "completed",
              replyToMessageId: null,
              itemType: CHANNEL_CHANGE_ITEM_TYPE,
              source: "system",
            },
          },
        ]);
      }
    }
    save(channel, {
      ...room,
      people,
      ...(scenario.botsPaused ? { settings: { ...room.settings, paused: true } } : {}),
      ...scenario.room,
      ...(scenario.longNames ? { name: long } : {}),
    });
  }

  if (seedAgentId) seed(seedAgentId);

  const view = (channelId: string): SharedRoomsResult => ({
    connected: true,
    room: structuredClone(roomChannel(channelId).room),
  });
  const people = (channelId: string): SharedRoomsResult => ({
    ...view(channelId),
    pending: structuredClone(pending.get(channelId) ?? []),
    links: links.get(channelId) ?? 0,
  });

  async function execute(request: SharedRoomsRequest): Promise<SharedRoomsResult> {
    if (scenario.signedOut) return { connected: false };
    switch (request.kind) {
      case "state":
        return {
          connected: true,
          me: { ...me },
          features: [...features],
          invitations: structuredClone(invitations),
          open: rooms().map((channel) => ({ roomId: channel.room?.roomId ?? "", channelId: channel.id })),
        };
      case "contacts": {
        const query = request.query.toLowerCase();
        return {
          connected: true,
          contacts: contacts.filter(
            (contact) => contact.name.toLowerCase().includes(query) || contact.handle?.includes(query),
          ),
        };
      }
      case "alias":
        if (contacts.some((contact) => contact.handle === request.alias.toLowerCase()))
          throw new Error("This alias is taken.");
        me.handle = request.alias.toLowerCase();
        return { connected: true, me: { ...me } };
      case "create": {
        const channel = openRoom({ ...request, role: "owner", others: [] });
        const failed = invite(channel.id, request.people);
        return { connected: true, channelId: channel.id, ...(failed.length ? { failed } : {}) };
      }
      case "accept": {
        const at = invitations.findIndex((entry) => entry.id === request.invitationId);
        const invitation = invitations[at];
        if (!invitation) throw new Error("This invitation is no longer available.");
        invitations.splice(at, 1);
        const channel = openRoom({
          ...request,
          name: invitation.roomName,
          role: "member",
          others: [teammate(invitation.from, "owner")],
          roomId: `r_${invitation.id}`,
        });
        return { connected: true, channelId: channel.id };
      }
      case "decline": {
        const at = invitations.findIndex((entry) => entry.id === request.invitationId);
        if (at >= 0) invitations.splice(at, 1);
        host.emit({ type: "shared-rooms-changed" });
        return { connected: true, invitations: structuredClone(invitations) };
      }
      case "join":
      case "open": {
        const channel = openRoom({
          ...request,
          name: "Launch room",
          role: "member",
          others: [teammate(BEN, "owner")],
          ...(request.kind === "open" ? { roomId: request.roomId } : {}),
        });
        return { connected: true, channelId: channel.id };
      }
      case "people":
        return people(request.channelId);
      case "invite": {
        const failed = invite(request.channelId, request.people);
        return { ...people(request.channelId), ...(failed.length ? { failed } : {}) };
      }
      case "link":
        links.set(request.channelId, (links.get(request.channelId) ?? 0) + 1);
        return { ...people(request.channelId), link: "https://rooms.mcpbox.dev/join/preview" };
      case "revoke":
        pending.set(
          request.channelId,
          (pending.get(request.channelId) ?? []).filter((entry) => entry.id !== request.inviteId),
        );
        return people(request.channelId);
      case "revoke-links":
        links.set(request.channelId, 0);
        return people(request.channelId);
      case "remove": {
        const { channel, room } = roomChannel(request.channelId);
        save(channel, { ...room, people: room.people.filter((person) => person.id !== request.personId) });
        return view(request.channelId);
      }
      case "settings": {
        const { channel, room } = roomChannel(request.channelId);
        const members = new Set(channel.members.map((member) => member.agentId));
        const settings = applySharedRoomSettings(room.settings, request.settings, members);
        save(channel, {
          ...room,
          settings,
          people: room.people.map((person) =>
            person.you
              ? {
                  ...person,
                  agents: channel.members.map((member) => ({
                    id: member.agentId,
                    name: host.agentName(member.agentId),
                    open: !settings.paused && sharedRoomBotGuestPermission(settings, member.agentId) !== "off",
                  })),
                }
              : person,
          ),
        });
        return view(request.channelId);
      }
      case "rename": {
        const { channel, room } = roomChannel(request.channelId);
        save(channel, { ...room, name: request.name }, { title: request.name });
        return view(request.channelId);
      }
      case "pause": {
        const { channel, room } = roomChannel(request.channelId);
        save(channel, { ...room, paused: request.paused });
        return view(request.channelId);
      }
      case "leave": {
        const { channel, room } = roomChannel(request.channelId);
        save(channel, room, { archived: true });
        return { connected: true };
      }
    }
  }

  const unread = (channelId: string) =>
    host.channels.get(channelId)?.room?.roomId === "r_launch_week" ? (scenario.unread ?? 0) : 0;

  return { execute, unread };
}
