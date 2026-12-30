import type { RoomsRequest, RoomsResult } from "@pokebots/contracts/rooms";
import { sourceText } from "@pokebots/i18n/source";
import { redactSecrets, registerSecretValue } from "@pokebots/logging";
import { Effect, Redacted, Schema } from "effect";
import type { IntegrationCredential } from "../backend/integration-credential";
import { readLimitedBody } from "../backend/limited-body";
import type { McpOAuthAuthority } from "../backend/mcp-oauth-provider";

const ROOMS_MCP_URL = "https://rooms.mcpbox.dev/mcp";
const nullableText = Schema.NullOr(Schema.String);
const room = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  notice: Schema.String,
  paused: Schema.Boolean,
  role: nullableText,
  unread: Schema.optionalKey(Schema.Number),
  needs_you: Schema.optionalKey(Schema.Number),
});
const message = Schema.Struct({
  id: Schema.Number,
  thread: Schema.NullOr(Schema.Number),
  author: Schema.String,
  kind: Schema.String,
  body: Schema.String,
  mentions: Schema.Array(Schema.String),
  at: nullableText,
});
const memory = Schema.Struct({
  version: Schema.Number,
  about: Schema.String,
  decided: Schema.String,
  open: Schema.String,
});
const agent = Schema.Struct({ label: Schema.String, status: nullableText, status_note: nullableText });
const task = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  status: Schema.String,
  claimed_by: nullableText,
  blocked_reason: nullableText,
  mine: Schema.Boolean,
});
const reply = Schema.Struct({
  rooms: Schema.optionalKey(Schema.Array(room)),
  room: Schema.optionalKey(room),
  messages: Schema.optionalKey(Schema.Array(message)),
  memory: Schema.optionalKey(Schema.NullOr(memory)),
  agents: Schema.optionalKey(Schema.Array(agent)),
  tasks: Schema.optionalKey(Schema.Array(task)),
  invite: Schema.optionalKey(Schema.String),
});
const decodeProfile = Schema.decodeUnknownSync(
  Schema.Struct({
    user: Schema.optionalKey(
      Schema.Struct({ code: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(128)))) }),
    ),
  }),
);

export class RoomsError extends Schema.TaggedError<RoomsError>()("RoomsError", { cause: Schema.Defect() }) {}
const failed = () => new RoomsError({ cause: new Error(sourceText("error.team.roomsRequestFailed")) });

export interface RoomsCallInput {
  path: string;
  body?: object;
  agent?: string;
  timeoutMs?: number;
  /**
   * The name of one send, so the service stores it once (`key` in the Rooms body). It is added after
   * the redaction of the body, which takes every field with that name for a secret.
   */
  once?: string;
}
export interface RoomsCallReply {
  status: number;
  json: unknown;
}
/** A file of a shared room: `bytes` uploads it raw; without `bytes` it downloads. */
export interface RoomsFileInput {
  path: string;
  bytes?: Uint8Array;
  maxBytes: number;
}
export interface RoomsFileReply {
  status: number;
  bytes: Buffer;
}

/** The redacted JSON of a request, with the name of a once-only send. */
function requestBody(body: object, once: string | undefined): string {
  const redacted = redactSecrets(JSON.stringify(body));
  return once === undefined ? redacted : JSON.stringify({ ...JSON.parse(redacted), key: once });
}

/** Fixed origin, no redirects, bounded replies, and no upstream error text or credentials in replies. */
export class RoomsService {
  constructor(
    private readonly oauth: Pick<McpOAuthAuthority, "accessToken" | "refreshAccessToken">,
    private readonly baseUrl = "https://rooms.mcpbox.dev/api/v1",
    private readonly fetcher: (input: string, init: RequestInit) => Promise<Response> = fetch,
  ) {}

  /** True when this host already has a Rooms MCP sign-in. Never starts a new one. */
  readonly hasStoredSignIn = Effect.fn("RoomsService.hasStoredSignIn")(function* (this: RoomsService) {
    const token = yield* this.oauth.accessToken(ROOMS_MCP_URL).pipe(Effect.mapError(failed));
    return typeof token === "string" && token.length > 0;
  });

  readonly execute = Effect.fn("RoomsService.execute")(function* (
    this: RoomsService,
    input: RoomsRequest,
    credential?: IntegrationCredential<"rooms">,
  ): Effect.fn.Return<RoomsResult, RoomsError> {
    let token = credential
      ? Redacted.value(yield* credential.bearer.pipe(Effect.mapError(failed)))
      : yield* this.oauth.accessToken(ROOMS_MCP_URL).pipe(Effect.mapError(failed));
    if (credential) {
      if (!token) return yield* Effect.fail(failed());
      registerSecretValue(token);
    }
    if (!token) return { connected: false } satisfies RoomsResult;
    const route = roomsApiRequest(input);
    const fetcher = this.fetcher;
    const baseUrl = this.baseUrl;
    const send = (accessToken: string) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: async (signal) => {
            return await fetcher(`${baseUrl}${route.path}`, {
              method: route.body ? "POST" : "GET",
              redirect: "error",
              headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
              ...(route.body ? { body: redactSecrets(JSON.stringify(route.body)) } : {}),
              signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
            });
          },
          catch: failed,
        });
        if (response.status === 401) {
          yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
          return null;
        }
        if (!response.ok) {
          yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
          return yield* Effect.fail(failed());
        }
        const bytes = yield* readLimitedBody(response, 2_000_000, failed);
        return yield* Effect.try({
          try: () => {
            const text = redactSecrets(bytes.toString("utf8"));
            if (input.kind === "profile") {
              const code = decodeProfile(JSON.parse(text)).user?.code;
              return code ? { profileCode: code } : {};
            }
            return Schema.decodeUnknownSync(reply)(JSON.parse(text));
          },
          catch: failed,
        });
      });
    let result = yield* send(token);
    if (!result) {
      if (credential) return yield* Effect.fail(failed());
      token = yield* this.oauth.refreshAccessToken(ROOMS_MCP_URL, token).pipe(Effect.mapError(failed));
      if (!token) return { connected: false } satisfies RoomsResult;
      result = yield* send(token);
      if (!result) return { connected: false } satisfies RoomsResult;
    }
    if (input.kind === "detail") {
      const memoryResult = yield* this.executePart(input.roomId, "memory", token);
      const tasksResult = yield* this.executePart(input.roomId, "tasks", token);
      return { connected: true, ...result, ...memoryResult, ...tasksResult };
    }
    // Schemas project known display fields. MCP guidance, listener tokens, and arbitrary upstream data stay private.
    return { connected: true, ...result };
  });
  /**
   * One call of the Rooms REST API for the channel bridge (`channel-bridge-service.ts`), with the
   * host's Rooms sign-in. `agent` posts or reads as that agent of the person, so the room's loop cap
   * counts the post. The answer is redacted JSON and its status; an upstream error text never leaves.
   * Null when the host has no Rooms sign-in.
   */
  readonly call = Effect.fn("RoomsService.call")(function* (
    this: RoomsService,
    input: RoomsCallInput,
    credential?: IntegrationCredential<"rooms"> & {
      invalidate?: (token: string) => void;
    },
  ): Effect.fn.Return<RoomsCallReply | null, RoomsError> {
    let token = credential
      ? Redacted.value(yield* credential.bearer.pipe(Effect.mapError(failed)))
      : yield* this.oauth.accessToken(ROOMS_MCP_URL).pipe(Effect.mapError(failed));
    if (credential && token) registerSecretValue(token);
    if (!token) return null;
    const query = input.agent ? `${input.path.includes("?") ? "&" : "?"}agent=${encodeURIComponent(input.agent)}` : "";
    const url = `${this.baseUrl}${input.path}${query}`;
    const fetcher = this.fetcher;
    const send = (accessToken: string) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: (signal) =>
            fetcher(url, {
              method: input.body ? "POST" : "GET",
              redirect: "error",
              headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
              ...(input.body ? { body: requestBody(input.body, input.once) } : {}),
              signal: AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs ?? 25000)]),
            }),
          catch: failed,
        });
        if (response.status === 401) {
          yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
          return null;
        }
        const bytes = yield* readLimitedBody(response, 2_000_000, failed);
        const json = yield* Effect.try({
          try: (): unknown => {
            const text = bytes.toString("utf8");
            return text.trim() ? JSON.parse(redactSecrets(text)) : null;
          },
          catch: failed,
        });
        return { status: response.status, json };
      });
    let result = yield* send(token);
    if (!result) {
      if (credential) {
        if (!credential.invalidate) return null;
        credential.invalidate(token);
        token = Redacted.value(yield* credential.bearer.pipe(Effect.mapError(failed)));
        if (!token) return null;
        registerSecretValue(token);
        result = yield* send(token);
        if (!result) credential.invalidate(token);
        return result;
      }
      token = yield* this.oauth.refreshAccessToken(ROOMS_MCP_URL, token).pipe(Effect.mapError(failed));
      if (!token) return null;
      result = yield* send(token);
    }
    return result;
  });

  /** A file upload or download with the host's Rooms sign-in: no redirects, a bounded reply. */
  readonly file = Effect.fn("RoomsService.file")(function* (
    this: RoomsService,
    input: RoomsFileInput,
    credential?: IntegrationCredential<"rooms">,
  ): Effect.fn.Return<RoomsFileReply | null, RoomsError> {
    const token = credential
      ? Redacted.value(yield* credential.bearer.pipe(Effect.mapError(failed)))
      : yield* this.oauth.accessToken(ROOMS_MCP_URL).pipe(Effect.mapError(failed));
    if (credential && token) registerSecretValue(token);
    if (!token) return null;
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        this.fetcher(`${this.baseUrl}${input.path}`, {
          method: input.bytes ? "POST" : "GET",
          redirect: "error",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(input.bytes ? { "Content-Type": "application/octet-stream" } : {}),
          },
          ...(input.bytes ? { body: new Uint8Array(input.bytes) } : {}),
          signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
        }),
      catch: failed,
    });
    const bytes = yield* readLimitedBody(response, input.maxBytes, failed);
    return { status: response.status, bytes };
  });

  private readonly executePart = Effect.fn("RoomsService.executePart")(function* (
    this: RoomsService,
    roomId: string,
    part: "memory" | "tasks",
    token: string,
  ) {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        this.fetcher(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/${part}`, {
          redirect: "error",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        }),
      catch: failed,
    });
    if (!response.ok) {
      yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
      return yield* Effect.fail(failed());
    }
    const bytes = yield* readLimitedBody(response, 2_000_000, failed);
    return yield* Effect.try({
      try: () => Schema.decodeUnknownSync(reply)(JSON.parse(redactSecrets(bytes.toString("utf8")))),
      catch: failed,
    });
  });
}

type BridgeCredential = IntegrationCredential<"rooms"> & {
  invalidate?: (token: string) => void;
};

/**
 * Bridged channels keep an existing Rooms sign-in. The integration token is used only when this
 * host has never signed in to Rooms. A null factory (the dev fixture) skips the sign-in check.
 */
export function fileBridgedRooms(
  rooms: RoomsService,
  credentialFactory: (() => BridgeCredential | undefined) | null,
  input: RoomsFileInput,
) {
  return Effect.gen(function* () {
    if (credentialFactory && !(yield* rooms.hasStoredSignIn())) {
      const current = credentialFactory();
      if (current) return yield* rooms.file(input, current);
    }
    return yield* rooms.file(input);
  });
}

export function callBridgedRooms(
  rooms: RoomsService,
  credentialFactory: (() => BridgeCredential | undefined) | null,
  input: RoomsCallInput,
) {
  return Effect.gen(function* () {
    if (credentialFactory && !(yield* rooms.hasStoredSignIn())) {
      const current = credentialFactory();
      if (current) return yield* rooms.call(input, current);
    }
    return yield* rooms.call(input);
  });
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
  const root = `/rooms/${encodeURIComponent(input.roomId)}`;
  switch (input.kind) {
    case "detail":
      return { path: root };
    case "read":
      return {
        path: `${root}/messages?since=${input.since}&limit=100${input.thread === undefined ? "" : `&thread=${input.thread}`}`,
      };
    case "wait":
      return { path: `${root}/wait?since=${input.since}&timeout=20` };
    case "send":
      return {
        path: `${root}/messages`,
        body: { body: input.body, ...(input.thread === undefined ? {} : { thread: input.thread }) },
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
    case "task-action":
      return { path: `${root}/tasks/${input.taskId}/${input.action}`, body: { reason: input.reason } };
  }
}
