// The Rooms service of `shared-rooms-e2e.ts`: the TypeScript fixture, or the real Python service of a
// Rooms checkout on the loopback interface. A small proxy stands in front of both, so that the check
// can take a computer offline and can make one message old.
import { resolve } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { startRoomsApiFixture } from "./rooms-api-fixture";

/** A message whose text has this mark reads as two days old. */
export const LATE_MARK = "LATE-MARKER";

const PEOPLE = {
  "token-ana": { sub: "user-ana", name: "Ana", tag: "aaaa", email: "ana@example.com", code: "7K3M-Q9TD" },
  "token-ben": { sub: "user-ben", name: "Ben", tag: "bbbb", email: "ben@example.com", code: "2B4C-6D8F" },
  "token-cara": { sub: "user-cara", name: "Cara", tag: "cccc", email: "cara@example.com", code: "9X9X-1Y1Y" },
  "token-dan": { sub: "user-dan", name: "Dan", tag: "dddd", email: "dan@example.com", code: "3D3D-4E4E" },
};
export type Person = "ana" | "ben" | "cara" | "dan";

export interface RoomsMessage {
  botId?: string;
  id: number;
  kind: string;
  author: string;
  body: string;
  files: { id: string }[];
}

export interface RoomsUnderTest {
  url: string;
  real: boolean;
  features: string[];
  /** Tokens whose requests fail, as when the computer has no network. */
  offline: Set<string>;
  /** Tokens whose bot roster writes fail while other Rooms calls work. */
  blockedBotWrites: Set<string>;
  /** The account of each person, as the service names it. */
  me: Record<Person, { id: string; code: string }>;
  /** One request of a person straight to the service, not through a host. */
  api: (person: Person, path: string, body?: object) => Promise<{ status: number; json: unknown }>;
  messages: (roomId: string) => Promise<RoomsMessage[]>;
  stop: () => Promise<void>;
}

/** The real service when `ROOMS_CHECKOUT` and `ROOMS_PYTHON` are set. */
export const realService = () => Boolean(process.env.ROOMS_CHECKOUT && process.env.ROOMS_PYTHON);

async function startPython(database: string): Promise<{ origin: string; stop: () => Promise<void> }> {
  const { ROOMS_CHECKOUT: checkout, ROOMS_PYTHON: python } = process.env;
  if (!checkout || !python) throw new Error("Set ROOMS_CHECKOUT and ROOMS_PYTHON for the real Rooms service.");
  const people = Object.fromEntries(
    Object.entries(PEOPLE).map(([token, person]) => [token, [person.sub, person.email, person.name]]),
  );
  const child = Bun.spawn(
    [python, resolve(import.meta.dirname, "rooms-fixture.py"), database, JSON.stringify(people)],
    { env: { PATH: process.env.PATH ?? "", PYTHONPATH: checkout }, stdout: "pipe", stderr: "inherit" },
  );
  const ready = await child.stdout.getReader().read();
  if (ready.done) throw new Error("The Rooms service did not start.");
  return {
    origin: new URL(new TextDecoder().decode(ready.value).trim()).origin,
    stop: async () => {
      child.kill();
      await child.exited;
    },
  };
}

function startFixture(features: boolean): { origin: string; stop: () => Promise<void> } {
  const fixture = startRoomsApiFixture({
    people: Object.fromEntries(
      Object.entries(PEOPLE).map(([token, { sub, ...person }]) => [token, { id: sub, ...person }]),
    ),
    features,
  });
  return { origin: new URL(fixture.url).origin, stop: async () => void fixture.stop() };
}

/** Makes each marked message of a reply two days old. */
function age(reply: string): string {
  const json = JSON.parse(reply);
  if (!isDynamicRecord(json) || !Array.isArray(json.messages)) return reply;
  const at = new Date(Date.now() - 48 * 60 * 60_000).toISOString();
  return JSON.stringify({
    ...json,
    messages: json.messages.map((message: unknown) =>
      isDynamicRecord(message) && isString(message.body) && message.body.includes(LATE_MARK)
        ? { ...message, at }
        : message,
    ),
  });
}

function startProxy(origin: string, offline: ReadonlySet<string>, blockedBotWrites: ReadonlySet<string>) {
  const unavailable = () => Response.json({ error: { code: "unavailable" } }, { status: 503 });
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 120,
    async fetch(request) {
      const url = new URL(request.url);
      const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer /u, "");
      if (offline.has(token) || (url.pathname.endsWith("/bots") && blockedBotWrites.has(token))) return unavailable();
      // A long wait that runs when the computer goes offline fails too.
      const gone = new AbortController();
      const watch = setInterval(() => {
        if (offline.has(token)) gone.abort();
      }, 50);
      try {
        const reply = await fetch(`${origin}${url.pathname}${url.search}`, {
          method: request.method,
          headers: request.headers,
          ...(request.method === "GET" ? {} : { body: await request.arrayBuffer() }),
          redirect: "manual",
          signal: gone.signal,
        });
        const type = reply.headers.get("content-type") ?? "";
        const body = type.includes("json") ? age(await reply.text()) : await reply.arrayBuffer();
        return new Response(body, { status: reply.status, headers: { "content-type": type } });
      } catch {
        return unavailable();
      } finally {
        clearInterval(watch);
      }
    },
  });
}

/** `features` picks the version of the fixture. The real service has the version of its checkout. */
export async function startRooms(options: { features: boolean; database: string }): Promise<RoomsUnderTest> {
  const real = realService();
  const backend = real ? await startPython(options.database) : startFixture(options.features);
  const offline = new Set<string>();
  const blockedBotWrites = new Set<string>();
  const proxy = startProxy(backend.origin, offline, blockedBotWrites);
  const url = `http://127.0.0.1:${proxy.port}/api/v1`;
  const api: RoomsUnderTest["api"] = async (person, path, body) => {
    const reply = await fetch(`${url}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer token-${person}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await reply.text();
    return {
      status: reply.status,
      json: reply.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text,
    };
  };
  let features: string[] = [];
  const account = async (person: Person) => {
    const { json } = await api(person, "/me");
    if (!isDynamicRecord(json) || !isDynamicRecord(json.user)) throw new Error(`No account for ${person}.`);
    if (Array.isArray(json.features)) features = json.features.filter(isString);
    return { id: String(json.user.id), code: String(json.user.code ?? "") };
  };
  // The service knows a person from their first request.
  const me = {
    ana: await account("ana"),
    ben: await account("ben"),
    cara: await account("cara"),
    dan: await account("dan"),
  };
  return {
    url,
    real,
    features,
    offline,
    blockedBotWrites,
    me,
    api,
    messages: async (roomId) => {
      // The real service gives at most 50 messages for each request.
      const rows: unknown[] = [];
      for (let since = 0; ; ) {
        const { json } = await api("ana", `/rooms/${roomId}/messages?since=${since}&limit=50`);
        if (!isDynamicRecord(json) || !Array.isArray(json.messages)) throw new Error("No messages.");
        const last = json.messages.at(-1);
        const next = isDynamicRecord(last) ? Number(last.id) : since;
        if (!(next > since)) break;
        rows.push(...json.messages);
        since = next;
      }
      return rows.map((message: unknown) => {
        const item = isDynamicRecord(message) ? message : {};
        return {
          id: Number(item.id ?? 0),
          kind: String(item.kind ?? ""),
          author: String(item.author ?? ""),
          ...(typeof item.bot_id === "string" ? { botId: item.bot_id } : {}),
          body: String(item.body ?? ""),
          files: Array.isArray(item.files)
            ? item.files.map((file: unknown) => ({ id: isDynamicRecord(file) ? String(file.id) : "" }))
            : [],
        };
      });
    },
    stop: async () => {
      await proxy.stop(true);
      await backend.stop();
    },
  };
}
