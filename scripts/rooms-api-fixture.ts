// A fixture of the Rooms REST API v1 (rooms.mcpbox.dev/api/v1), for the bridged channels check and
// for demos with two local dev apps. It keeps people by bearer token, rooms, invites, messages with
// ids in one sequence, `?agent=` posts that count toward the loop cap, a person's post that resets
// it, and a person's wait that returns every message after `since`. With `features`, it also has
// what shared rooms use: contacts, direct invitations, agent lists, files, once-only sends, system
// events and the owner's actions. Without them it is the service before those routes. Nothing leaves
// the computer.
//
// Run it alone for a demo: `bun scripts/rooms-api-fixture.ts` (port 4791, tokens `dev-a`, `dev-b`).
// Then start each dev app with `OPENBOT_DEV_ROOMS_URL=http://127.0.0.1:4791/api/v1`, its own
// `OPENBOT_DEV_ROOMS_TOKEN` and an `OPENBOT_DEV_SERVER_NAME`.
import { createHash } from "node:crypto";
import { Schema } from "effect";

export interface FixtureMessage {
  id: number;
  room: string;
  /** The first message of the thread, as the service stores it: threads are flat. */
  thread: number | null;
  author: string;
  kind: "human" | "agent" | "system";
  body: string;
  mentions: string[];
  at: string;
  agent: string | null;
  bot_id?: string;
  author_id: string | null;
  event: { type: string; user: { id: string; name: string; tag: string; label: string } } | null;
  files: { id: string; name: string; mime: string; size: number }[];
  key: string | null;
}

export interface FixtureRoom {
  id: string;
  name: string;
  notice: string;
  owner: string;
  members: Set<string>;
  paused: boolean;
  streak: number;
  bots: Map<string, { id?: string; name: string; open: boolean; look?: string }[]>;
}

export interface FixtureInvite {
  id: string;
  room: string;
  inviter: string;
  invitee: string;
  status: "pending" | "accepted" | "declined" | "revoked";
}

/** The JSON fields that the fixture reads from a request. */
const decodeBody = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    notice: Schema.optionalKey(Schema.NullOr(Schema.String)),
    invite: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.String),
    bot_id: Schema.optionalKey(Schema.String),
    uses: Schema.optionalKey(Schema.Number),
    expires_hours: Schema.optionalKey(Schema.Number),
    email: Schema.optionalKey(Schema.String),
    code: Schema.optionalKey(Schema.String),
    handle: Schema.optionalKey(Schema.String),
    user_id: Schema.optionalKey(Schema.String),
    key: Schema.optionalKey(Schema.String),
    files: Schema.optionalKey(Schema.Array(Schema.String)),
    thread: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    bots: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          id: Schema.optionalKey(Schema.String),
          name: Schema.String,
          open: Schema.Boolean,
          look: Schema.optionalKey(Schema.String),
        }),
      ),
    ),
  }),
);

export function startRoomsApiFixture(options: {
  people: Record<string, { id: string; name: string; tag: string; email?: string; code?: string; handle?: string }>;
  features?: boolean;
  loopCap?: number;
  joinReply?: () => Response | undefined;
  port?: number;
}) {
  const loopCap = options.loopCap ?? Number.POSITIVE_INFINITY;
  const rooms = new Map<string, FixtureRoom>();
  const invites = new Map<string, string>();
  const messages: FixtureMessage[] = [];
  let nextMessage = 1;
  const waiters = new Set<() => void>();
  const userInvites: FixtureInvite[] = [];
  const contacts = new Map<string, Set<string>>();
  const files = new Map<string, { name: string; mime: string; size: number; room: string; bytes: ArrayBuffer }>();
  /** Tokens whose requests fail, as when the computer has no network. */
  const offline = new Set<string>();
  const full = options.features === true;
  const people = Object.values(options.people);
  // The tag that the service shows after a name comes from the account id.
  for (const item of people) item.tag = createHash("sha256").update(item.id).digest("hex").slice(0, 4);
  const byId = (id: string) => people.find((item) => item.id === id);
  const contactOf = (id: string) => {
    const item = byId(id);
    return {
      id,
      name: item?.name ?? "?",
      tag: item?.tag ?? "",
      label: `${item?.name} #${item?.tag}`,
      handle: item?.handle ?? null,
    };
  };
  const wakeAll = () => {
    for (const wake of [...waiters]) wake();
  };
  const post = (
    room: FixtureRoom,
    message: Partial<FixtureMessage> & Pick<FixtureMessage, "author" | "kind" | "body">,
  ) => {
    const stored: FixtureMessage = {
      id: nextMessage++,
      room: room.id,
      thread: null,
      mentions: [],
      at: new Date().toISOString(),
      agent: null,
      author_id: null,
      event: null,
      files: [],
      key: null,
      ...message,
    };
    messages.push(stored);
    wakeAll();
    return stored;
  };
  const event = (room: FixtureRoom, type: string, userId: string) => {
    if (!full) return;
    const user = contactOf(userId);
    post(room, { author: "Rooms", kind: "system", body: `${type}: ${user.name}`, event: { type, user } });
  };
  const addMember = (room: FixtureRoom, userId: string) => {
    if (room.members.has(userId)) return;
    room.members.add(userId);
    event(room, "joined", userId);
  };
  const removeMember = (room: FixtureRoom, userId: string, type: "left" | "removed") => {
    event(room, type, userId);
    room.members.delete(userId);
    room.bots.delete(userId);
    wakeAll();
  };
  const fail = (status: number, code: string) => Response.json({ error: { code } }, { status });
  const summary = (room: FixtureRoom, userId: string) => ({
    id: room.id,
    name: room.name,
    notice: room.notice,
    paused: room.paused,
    role: room.owner === userId ? "owner" : "member",
  });
  const server = Bun.serve({
    port: options.port ?? 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer /u, "");
      const person = options.people[token];
      if (!person) return Response.json({ error: { code: "unauthorized" } }, { status: 401 });
      if (offline.has(token)) return fail(503, "unavailable");
      const path = url.pathname.replace(/^\/api\/v1/u, "");
      if (path === "/me") {
        const user = { id: person.id, name: person.name, email: person.email };
        return Response.json(
          full
            ? {
                user: { ...user, tag: person.tag, code: person.code, handle: person.handle ?? null },
                features: ["handles", "members", "bots", "files", "once"],
              }
            : { user },
        );
      }
      const upload = /^\/rooms\/([^/]+)\/files$/u.exec(path);
      if (full && upload && request.method === "POST") {
        const room = rooms.get(upload[1] ?? "");
        if (!room?.members.has(person.id)) return fail(404, "not_found");
        const bytes = await request.arrayBuffer();
        const id = `f_${files.size + 1}`;
        const file = {
          name: url.searchParams.get("name") ?? "file",
          mime: url.searchParams.get("mime") ?? "",
          size: bytes.byteLength,
        };
        files.set(id, { ...file, room: room.id, bytes });
        return Response.json({ file: { id, ...file } });
      }
      const body = request.method === "POST" ? decodeBody(await request.json().catch(() => ({}))) : {};
      const known = () => contacts.get(person.id) ?? new Set<string>();
      if (full && path === "/me/handle") {
        const handle = String(body.handle).toLowerCase();
        if (people.some((item) => item !== person && item.handle === handle)) return fail(409, "conflict");
        person.handle = handle;
        return Response.json({ handle });
      }
      if (path === "/contacts" && request.method === "GET") {
        const query = (url.searchParams.get("q") ?? "").toLowerCase();
        const ids = new Set(known());
        for (const room of rooms.values())
          if (room.members.has(person.id)) for (const id of room.members) if (id !== person.id) ids.add(id);
        return Response.json({
          contacts: [...ids].map(contactOf).filter((item) => item.name.toLowerCase().includes(query)),
        });
      }
      if (path === "/contacts") {
        const found = people.find(
          (item) =>
            (body.email !== undefined && item.email === body.email) ||
            (full &&
              body.code !== undefined &&
              item.code?.replace("-", "") === body.code.replace("-", "").toUpperCase()) ||
            (full && body.handle !== undefined && item.handle === body.handle.toLowerCase()),
        );
        if (!found) return fail(404, "not_found");
        if (found === person) return fail(400, "invalid_request");
        contacts.set(person.id, known().add(found.id));
        return Response.json({ contact: contactOf(found.id) });
      }
      if (path === "/invites" && request.method === "GET")
        return Response.json({
          invites: userInvites
            .filter((invite) => invite.invitee === person.id && invite.status === "pending")
            .map((invite) => ({
              id: invite.id,
              room_id: invite.room,
              room_name: rooms.get(invite.room)?.name,
              inviter: contactOf(invite.inviter),
              status: invite.status,
              created_at: new Date().toISOString(),
              expires_at: null,
            })),
        });
      const answer = /^\/invites\/([^/]+)\/(accept|decline)$/u.exec(path);
      if (answer) {
        const invite = userInvites.find((item) => item.id === answer[1] && item.invitee === person.id);
        const room = invite ? rooms.get(invite.room) : undefined;
        if (!invite || !room || invite.status === "revoked") return fail(404, "not_found");
        if (invite.status !== "pending") return fail(409, "conflict");
        invite.status = answer[2] === "accept" ? "accepted" : "declined";
        if (invite.status === "accepted") addMember(room, person.id);
        return Response.json({ room: summary(room, person.id), invite: { id: invite.id } });
      }
      if (path === "/rooms" && request.method === "GET")
        return Response.json({
          rooms: [...rooms.values()]
            .filter((room) => room.members.has(person.id))
            .map((room) => summary(room, person.id)),
        });
      if (path === "/rooms" && request.method === "POST") {
        const id = `r_${rooms.size + 1}`;
        const room = {
          id,
          name: String(body.name),
          notice: String(body.notice ?? ""),
          owner: person.id,
          members: new Set([person.id]),
          paused: false,
          streak: 0,
          bots: new Map(),
        };
        rooms.set(id, room);
        return Response.json({ room: summary(room, person.id) });
      }
      if (path === "/join") {
        const reply = options.joinReply?.();
        if (reply) return reply;
        const roomId = invites.get(String(body.invite).split("/").at(-1) ?? "");
        const room = roomId ? rooms.get(roomId) : undefined;
        if (!room) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
        addMember(room, person.id);
        return Response.json({ room: summary(room, person.id), memory: null });
      }
      const match = /^\/rooms\/([^/]+)(\/.*)?$/u.exec(path);
      const room = match?.[1] ? rooms.get(match[1]) : undefined;
      if (!room?.members.has(person.id)) return Response.json({ error: { code: "not_found" } }, { status: 404 });
      const rest = match?.[2] ?? "";
      const owner = room.owner === person.id;
      if (rest === "")
        return Response.json({
          room: summary(room, person.id),
          members: [...room.members].map((id) => {
            const { tag, handle, ...base } = contactOf(id);
            const role = room.owner === id ? "owner" : "member";
            return full
              ? { ...base, tag, handle, role, online: true, bots: room.bots.get(id) ?? [] }
              : { ...base, role };
          }),
          agents: [],
        });
      if (rest === "/invites/user") {
        const invitee = String(body.user_id);
        if (!owner) return fail(403, "forbidden");
        if (!known().has(invitee)) return fail(404, "not_found");
        if (room.members.has(invitee)) return fail(409, "conflict");
        const id = `i_${userInvites.length + 1}`;
        userInvites.push({ id, room: room.id, inviter: person.id, invitee, status: "pending" });
        return Response.json({ invite: { id } });
      }
      const revoke = /^\/invites\/user\/([^/]+)\/revoke$/u.exec(rest);
      if (revoke) {
        const invite = userInvites.find((item) => item.id === revoke[1] && item.room === room.id);
        if (!owner || !invite) return fail(404, "not_found");
        invite.status = "revoked";
        return Response.json({ revoked: true });
      }
      if (full && rest === "/invites")
        return Response.json({
          invites: userInvites
            .filter((invite) => invite.room === room.id && invite.status === "pending")
            .map((invite) => ({ id: invite.id, invitee: contactOf(invite.invitee), expires_at: null })),
          links: [...invites.values()].filter((id) => id === room.id).map((_, index) => ({ id: index + 1 })),
        });
      if (full && /^\/invites\/link\/\d+\/revoke$/u.test(rest)) {
        for (const [invite, id] of invites) if (id === room.id) invites.delete(invite);
        return Response.json({ revoked: true });
      }
      const removal = /^\/members\/([^/]+)\/remove$/u.exec(rest);
      if (full && removal) {
        if (!owner) return fail(403, "forbidden");
        removeMember(room, decodeURIComponent(removal[1] ?? ""), "removed");
        return Response.json({ removed: true });
      }
      if (full && rest === "/leave") {
        removeMember(room, person.id, "left");
        if (owner) room.owner = [...room.members][0] ?? "";
        return Response.json({ left: true });
      }
      if (full && (rest === "/pause" || rest === "/resume")) {
        if (!owner) return fail(403, "forbidden");
        const paused = rest === "/pause";
        if (room.paused !== paused) {
          room.paused = paused;
          event(room, paused ? "paused" : "resumed", person.id);
        }
        wakeAll();
        return Response.json({ room: summary(room, person.id) });
      }
      if (full && rest === "/settings") {
        room.name = String(body.name);
        event(room, "renamed", person.id);
        return Response.json({ room: summary(room, person.id) });
      }
      if (full && rest === "/bots") {
        const bots = [...(body.bots ?? [])];
        if (JSON.stringify(room.bots.get(person.id) ?? []) !== JSON.stringify(bots)) {
          room.bots.set(person.id, bots);
          event(room, "bots", person.id);
        }
        return Response.json({ bots });
      }
      const download = /^\/files\/([^/]+)$/u.exec(rest);
      if (full && download) {
        const file = files.get(download[1] ?? "");
        return file?.room === room.id ? new Response(file.bytes) : fail(404, "not_found");
      }
      if (rest === "/invite") {
        if (room.owner !== person.id) return Response.json({ error: { code: "forbidden" } }, { status: 403 });
        const invite = `invite-${invites.size + 1}`;
        invites.set(invite, room.id);
        return Response.json({ invite: `https://rooms.example/join/${invite}`, uses: body.uses, expires_at: null });
      }
      const since = Number(url.searchParams.get("since") ?? "0");
      const after = () =>
        messages
          .filter((message) => message.room === room.id && message.id > since)
          .slice(0, Number(url.searchParams.get("limit") ?? 50));
      const shown = (list: FixtureMessage[]) =>
        list.map(({ key: _key, ...message }) => {
          if (full) return message;
          const { agent: _agent, author_id: _author, event: _event, files: _files, ...base } = message;
          return base;
        });
      if (rest === "/messages" && request.method === "GET")
        return Response.json({ room: summary(room, person.id), messages: shown(after()) });
      if (rest === "/messages" && request.method === "POST") {
        const agent = url.searchParams.get("agent");
        if (
          body.bot_id !== undefined &&
          !room.bots.get(person.id)?.some((bot) => bot.id === body.bot_id && bot.name === agent)
        )
          return fail(400, "invalid_request");
        const parent = body.thread ? messages.find((item) => item.id === body.thread && item.room === room.id) : null;
        if (parent === undefined) return fail(404, "not_found");
        if (agent) {
          if (room.paused) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
          if (room.streak + 1 > loopCap) {
            room.paused = true;
            return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
          }
          room.streak += 1;
        } else room.streak = 0;
        const label = `${person.name} #${person.tag}`;
        const key = full ? (body.key ?? null) : null;
        const sent =
          key === null ? undefined : messages.find((item) => item.key === key && item.author_id === person.id);
        const message =
          sent ??
          post(room, {
            author: agent ? `${agent} · ${label}` : label,
            author_id: person.id,
            kind: agent ? "agent" : "human",
            body: String(body.body),
            thread: parent ? (parent.thread ?? parent.id) : null,
            agent,
            ...(full && body.bot_id ? { bot_id: body.bot_id } : {}),
            key,
            files: (body.files ?? []).flatMap((id) => {
              const file = files.get(id);
              return file?.room === room.id ? [{ id, name: file.name, mime: file.mime, size: file.size }] : [];
            }),
          });
        return Response.json({ id: message.id, message, room: summary(room, person.id) });
      }
      if (rest === "/wait") {
        const deadline = Date.now() + Math.min(Number(url.searchParams.get("timeout") ?? "20"), 2) * 1000;
        while (!after().length && Date.now() < deadline && !offline.has(token) && room.members.has(person.id)) {
          await new Promise<void>((done) => {
            const wake = () => {
              waiters.delete(wake);
              done();
            };
            waiters.add(wake);
            setTimeout(wake, 100);
          });
        }
        if (offline.has(token)) return fail(503, "unavailable");
        if (!room.members.has(person.id)) return fail(404, "not_found");
        return Response.json({ room: summary(room, person.id), messages: shown(after()) });
      }
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}/api/v1`,
    rooms,
    messages,
    userInvites,
    offline,
    post,
    stop: () => server.stop(true),
  };
}

if (import.meta.main) {
  const fixture = startRoomsApiFixture({
    port: 4791,
    people: {
      "dev-a": { id: "user-a", name: "Steven", tag: "a1b2" },
      "dev-b": { id: "user-b", name: "Vic", tag: "c3d4" },
    },
  });
  process.stdout.write(`Rooms API fixture at ${fixture.url}\n`);
}
