// A fixture of the Rooms REST API v1 (rooms.mcpbox.dev/api/v1), for the bridged channels check and
// for demos with two local dev apps. It keeps people by bearer token, rooms, invites, messages with
// ids in one sequence, `?agent=` posts that count toward the loop cap, a person's post that resets
// it, and a person's wait that returns every message after `since`. Nothing leaves the computer.
//
// Run it alone for a demo: `bun scripts/rooms-api-fixture.ts` (port 4791, tokens `dev-a`, `dev-b`).
// Then start each dev app with `OPENBOT_DEV_ROOMS_URL=http://127.0.0.1:4791/api/v1`, its own
// `OPENBOT_DEV_ROOMS_TOKEN` and an `OPENBOT_DEV_SERVER_NAME`.
import { Schema } from "effect";

export interface FixtureMessage {
  id: number;
  room: string;
  thread: null;
  author: string;
  kind: "human" | "agent" | "system";
  body: string;
  mentions: string[];
  at: string;
  agent: string | null;
}

export interface FixtureRoom {
  id: string;
  name: string;
  notice: string;
  owner: string;
  members: Set<string>;
  paused: boolean;
  streak: number;
}

/** The JSON fields that the fixture reads from a request. */
const decodeBody = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    notice: Schema.optionalKey(Schema.NullOr(Schema.String)),
    invite: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.String),
    uses: Schema.optionalKey(Schema.Number),
    expires_hours: Schema.optionalKey(Schema.Number),
  }),
);

export function startRoomsApiFixture(options: {
  people: Record<string, { id: string; name: string; tag: string }>;
  loopCap?: number;
  joinReply?: () => Response | undefined;
  port?: number;
}) {
  const loopCap = options.loopCap ?? 8;
  const rooms = new Map<string, FixtureRoom>();
  const invites = new Map<string, string>();
  const messages: FixtureMessage[] = [];
  let nextMessage = 1;
  const waiters = new Set<() => void>();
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
      const path = url.pathname.replace(/^\/api\/v1/u, "");
      const body = request.method === "POST" ? decodeBody(await request.json().catch(() => ({}))) : {};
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
        room.members.add(person.id);
        return Response.json({ room: summary(room, person.id), memory: null });
      }
      const match = /^\/rooms\/([^/]+)(\/.*)?$/u.exec(path);
      const room = match?.[1] ? rooms.get(match[1]) : undefined;
      if (!room?.members.has(person.id)) return Response.json({ error: { code: "not_found" } }, { status: 404 });
      const rest = match?.[2] ?? "";
      if (rest === "") return Response.json({ room: summary(room, person.id), members: [], agents: [] });
      if (rest === "/invite") {
        if (room.owner !== person.id) return Response.json({ error: { code: "forbidden" } }, { status: 403 });
        const invite = `invite-${invites.size + 1}`;
        invites.set(invite, room.id);
        return Response.json({ invite: `https://rooms.example/join/${invite}`, uses: body.uses, expires_at: null });
      }
      const since = Number(url.searchParams.get("since") ?? "0");
      const after = () => messages.filter((message) => message.room === room.id && message.id > since).slice(0, 50);
      const shown = (list: FixtureMessage[]) => list.map(({ agent: _agent, ...message }) => message);
      if (rest === "/messages" && request.method === "GET")
        return Response.json({ room: summary(room, person.id), messages: shown(after()) });
      if (rest === "/messages" && request.method === "POST") {
        const agent = url.searchParams.get("agent");
        if (agent) {
          if (room.paused) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
          if (room.streak + 1 > loopCap) {
            room.paused = true;
            return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
          }
          room.streak += 1;
        } else room.streak = 0;
        const message: FixtureMessage = {
          id: nextMessage++,
          room: room.id,
          thread: null,
          author: agent ? `${agent} · ${person.name} #${person.tag}` : `${person.name} #${person.tag}`,
          kind: agent ? "agent" : "human",
          body: String(body.body),
          mentions: [],
          at: new Date().toISOString(),
          agent,
        };
        messages.push(message);
        for (const wake of [...waiters]) wake();
        return Response.json({ id: message.id, message, room: summary(room, person.id) });
      }
      if (rest === "/wait") {
        const deadline = Date.now() + Math.min(Number(url.searchParams.get("timeout") ?? "20"), 2) * 1000;
        while (!after().length && Date.now() < deadline) {
          await new Promise<void>((done) => {
            const wake = () => {
              waiters.delete(wake);
              done();
            };
            waiters.add(wake);
            setTimeout(wake, 100);
          });
        }
        return Response.json({ room: summary(room, person.id), messages: shown(after()) });
      }
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}/api/v1`,
    rooms,
    messages,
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
