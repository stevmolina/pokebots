import type { RoomsRequest, RoomsResult } from "@pokebots/contracts/rooms";
import { sourceText } from "@pokebots/i18n/source";
import { Effect, Schema, Semaphore } from "effect";
import type { IntegrationBearer } from "./integration-authorization";

export const DEFAULT_ROOMS_API_URL = "https://rooms.mcpbox.dev/api/v1";
const MAX_ROOMS_BODY_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 25_000;
const DETAIL_PART_TIMEOUT_MS = 10_000;
const REFRESH_MARGIN_MS = 30_000;

const nullableText = Schema.NullOr(Schema.String);
const roomSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  notice: Schema.String,
  paused: Schema.Boolean,
  role: nullableText,
  unread: Schema.optionalKey(Schema.Number),
  needs_you: Schema.optionalKey(Schema.Number),
});
const messageSchema = Schema.Struct({
  id: Schema.Number,
  thread: Schema.NullOr(Schema.Number),
  author: Schema.String,
  kind: Schema.String,
  body: Schema.String,
  mentions: Schema.Array(Schema.String),
  at: nullableText,
});
const memorySchema = Schema.Struct({
  version: Schema.Number,
  about: Schema.String,
  decided: Schema.String,
  open: Schema.String,
});
const agentSchema = Schema.Struct({
  label: Schema.String,
  status: nullableText,
  status_note: nullableText,
});
const taskSchema = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  status: Schema.String,
  claimed_by: nullableText,
  blocked_reason: nullableText,
  mine: Schema.Boolean,
});
const replySchema = Schema.Struct({
  rooms: Schema.optionalKey(Schema.Array(roomSchema)),
  room: Schema.optionalKey(roomSchema),
  messages: Schema.optionalKey(Schema.Array(messageSchema)),
  memory: Schema.optionalKey(Schema.NullOr(memorySchema)),
  agents: Schema.optionalKey(Schema.Array(agentSchema)),
  tasks: Schema.optionalKey(Schema.Array(taskSchema)),
  invite: Schema.optionalKey(Schema.String),
});
const decodeProfile = Schema.decodeUnknownSync(
  Schema.Struct({
    user: Schema.optionalKey(
      Schema.Struct({ code: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(128)))) }),
    ),
  }),
);
const decodeReply = Schema.decodeUnknownSync(replySchema);

export class DirectRoomsError extends Schema.TaggedError<DirectRoomsError>()("DirectRoomsError", {
  cause: Schema.Defect(),
}) {}

const failed = () =>
  new DirectRoomsError({
    cause: new Error(sourceText("error.team.roomsRequestFailed")),
  });

export interface DirectRoomsClientOptions {
  requestBearer: (profile?: "native") => Effect.Effect<IntegrationBearer, unknown>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  baseUrl?: string;
}

const MAX_CACHED_TTL_MS = 10 * 60_000;
const INVITE_PATH_RE = /^\/join\/[A-Za-z0-9._-]+$/u;
const TASK_ACTIONS = new Set(["claim", "renew", "done", "block", "release"]);

function validateRoomsBaseUrl(raw: string): { baseUrl: string; origin: string } {
  const parsed = new URL(raw);
  const isDefault = parsed.origin === "https://rooms.mcpbox.dev" && parsed.pathname.replace(/\/+$/u, "") === "/api/v1";
  const isLoopback =
    parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (!isDefault && !isLoopback) throw new Error("Invalid Rooms API base URL.");
  return {
    baseUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/u, "")}`,
    origin: parsed.origin,
  };
}

function validateInviteUrl(invite: string, expectedOrigin: string): boolean {
  try {
    const parsed = new URL(invite);
    return (
      parsed.origin === expectedOrigin &&
      INVITE_PATH_RE.test(parsed.pathname) &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

function safeNonNegativeInt(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid Rooms ${name}.`);
  return value;
}

function roomsApiRequest(input: RoomsRequest): { path: string; body?: object } {
  switch (input.kind) {
    case "list":
      return { path: "/rooms" };
    case "profile":
      return { path: "/me" };
    case "create":
      return { path: "/rooms", body: { name: input.name, notice: input.notice } };
    case "join":
      return { path: "/join", body: { invite: input.invite } };
  }
  const roomId = input.roomId.trim();
  if (!roomId || roomId === "." || roomId === "..") throw new Error("Invalid Rooms roomId.");
  const root = `/rooms/${encodeURIComponent(roomId)}`;
  switch (input.kind) {
    case "detail":
      return { path: root };
    case "read": {
      const since = safeNonNegativeInt(input.since, "since");
      const thread = input.thread === undefined ? "" : `&thread=${safeNonNegativeInt(input.thread, "thread")}`;
      return { path: `${root}/messages?since=${since}&limit=100${thread}` };
    }
    case "wait":
      return { path: `${root}/wait?since=${safeNonNegativeInt(input.since, "since")}&timeout=20` };
    case "send":
      return {
        path: `${root}/messages`,
        body: {
          body: input.body,
          ...(input.thread === undefined ? {} : { thread: safeNonNegativeInt(input.thread, "thread") }),
        },
      };
    case "memory":
      return {
        path: `${root}/memory`,
        body: { about: input.about, decided: input.decided, open: input.open, base_version: input.base_version },
      };
    case "invite":
      return { path: `${root}/invite`, body: {} };
    case "resume":
      return { path: `${root}/resume`, body: {} };
    case "task-create":
      return { path: `${root}/tasks`, body: { title: input.title } };
    case "task-action": {
      if (!TASK_ACTIONS.has(input.action)) throw new Error("Invalid Rooms task action.");
      const taskId = safeNonNegativeInt(input.taskId, "taskId");
      return { path: `${root}/tasks/${taskId}/${input.action}`, body: { reason: input.reason } };
    }
  }
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader && Number(lengthHeader) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Response too large.");
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new Error("Response too large.");
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Response too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Direct Rooms REST API client for signed-in web and mobile clients.
 * Mints short-lived RS256 Pokebots integration tokens through the account service, caches them in
 * memory until 30 s before expiry, retries once on 401, and decodes only known display fields.
 */
export class DirectRoomsClient {
  readonly #requestBearer: DirectRoomsClientOptions["requestBearer"];
  readonly #fetch: (input: string, init?: RequestInit) => Promise<Response>;
  readonly #baseUrl: string;
  readonly #origin: string;
  readonly #cache = new Map<"default" | "native", IntegrationBearer>();
  #generation = 0;
  readonly #locks = {
    default: Semaphore.makeUnsafe(1),
    native: Semaphore.makeUnsafe(1),
  };

  constructor(options: DirectRoomsClientOptions) {
    this.#requestBearer = options.requestBearer;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    const validated = validateRoomsBaseUrl(options.baseUrl ?? DEFAULT_ROOMS_API_URL);
    this.#baseUrl = validated.baseUrl;
    this.#origin = validated.origin;
  }

  clearCache(): void {
    this.#generation += 1;
    this.#cache.clear();
  }

  readonly #bearer = Effect.fn("DirectRoomsClient.bearer")(function* (
    this: DirectRoomsClient,
    profile: "native" | undefined,
    forceRefresh: boolean,
  ): Effect.fn.Return<string | null, DirectRoomsError> {
    const slot = profile === "native" ? "native" : "default";
    return yield* this.#locks[slot].withPermit(
      Effect.gen({ self: this }, function* () {
        const startGen = this.#generation;
        const cached = this.#cache.get(slot);
        if (!forceRefresh && cached && cached.expiresAt - REFRESH_MARGIN_MS > Date.now()) {
          return cached.accessToken;
        }
        const minted = yield* this.#requestBearer(profile).pipe(
          Effect.mapError((cause) => new DirectRoomsError({ cause })),
        );
        const bounded: IntegrationBearer = {
          accessToken: minted.accessToken,
          expiresAt: Math.min(minted.expiresAt, Date.now() + MAX_CACHED_TTL_MS),
        };
        if (this.#generation === startGen) {
          this.#cache.set(slot, bounded);
        }
        return bounded.accessToken;
      }),
    );
  });

  #invalidate(profile: "native" | undefined, token: string): void {
    const slot = profile === "native" ? "native" : "default";
    if (this.#cache.get(slot)?.accessToken === token) this.#cache.delete(slot);
  }

  readonly #send = Effect.fn("DirectRoomsClient.send")(function* (
    this: DirectRoomsClient,
    path: string,
    body: object | undefined,
    accessToken: string,
    timeoutMs: number,
  ): Effect.fn.Return<Omit<RoomsResult, "connected"> | null, DirectRoomsError> {
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        return { controller, timer };
      }),
      ({ controller }) =>
        Effect.gen({ self: this }, function* () {
          const response = yield* Effect.tryPromise({
            try: () =>
              this.#fetch(`${this.#baseUrl}${path}`, {
                method: body ? "POST" : "GET",
                credentials: "omit",
                cache: "no-store",
                redirect: "error",
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  ...(body ? { "Content-Type": "application/json" } : {}),
                },
                ...(body ? { body: JSON.stringify(body) } : {}),
                signal: controller.signal,
              }),
            catch: failed,
          });
          if (response.status === 401) {
            yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve());
            return null;
          }
          if (!response.ok) {
            yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve());
            return yield* Effect.fail(failed());
          }
          const text = yield* Effect.tryPromise({
            try: () => readLimitedText(response, MAX_ROOMS_BODY_BYTES),
            catch: failed,
          });
          return yield* Effect.try({
            try: () => {
              if (path === "/me") {
                const code = decodeProfile(JSON.parse(text)).user?.code;
                return code ? { profileCode: code } : {};
              }
              const decoded = decodeReply(JSON.parse(text));
              if (decoded.invite !== undefined && !validateInviteUrl(decoded.invite, this.#origin)) {
                throw new Error("Invalid Rooms invite.");
              }
              return decoded;
            },
            catch: failed,
          });
        }),
      ({ controller, timer }) =>
        Effect.sync(() => {
          clearTimeout(timer);
          controller.abort();
        }),
    );
  });

  readonly execute = Effect.fn("DirectRoomsClient.execute")(function* (
    this: DirectRoomsClient,
    input: RoomsRequest,
    profile?: "native",
  ): Effect.fn.Return<RoomsResult, DirectRoomsError> {
    let token = yield* this.#bearer(profile, false);
    if (!token) return { connected: false } satisfies RoomsResult;
    const route = roomsApiRequest(input);
    let result = yield* this.#send(route.path, route.body, token, REQUEST_TIMEOUT_MS);
    if (!result) {
      this.#invalidate(profile, token);
      token = yield* this.#bearer(profile, true);
      if (!token) return { connected: false } satisfies RoomsResult;
      result = yield* this.#send(route.path, route.body, token, REQUEST_TIMEOUT_MS);
      if (!result) {
        this.#invalidate(profile, token);
        return { connected: false } satisfies RoomsResult;
      }
    }
    if (input.kind === "detail") {
      const root = `/rooms/${encodeURIComponent(input.roomId)}`;
      const memoryResult = yield* this.#send(`${root}/memory`, undefined, token, DETAIL_PART_TIMEOUT_MS);
      const tasksResult = yield* this.#send(`${root}/tasks`, undefined, token, DETAIL_PART_TIMEOUT_MS);
      if (!memoryResult || !tasksResult) {
        this.#invalidate(profile, token);
        return yield* Effect.fail(failed());
      }
      return { connected: true, ...result, ...memoryResult, ...tasksResult };
    }
    return { connected: true, ...result };
  }).bind(this);
}
