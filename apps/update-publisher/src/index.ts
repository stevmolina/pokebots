// Writes the update files of the Pokebots apps to the R2 bucket `pokebots-updates`, so that GitHub
// Actions needs no storage key. Each request has the short-lived OIDC token of one job (./token.ts).
// Public reads use `https://updates.pokebots.xyz`, not this Worker. It cannot list or delete.
//
// The Worker does not have the signing key of the update channel and does not check the signature.
// It checks only the shape and the sequence. Each client must check the signature.
import { Effect, Schema } from "effect";
import { TokenRefused, verifyToken } from "./token";

interface Env {
  UPDATES: R2Bucket;
  JWKS_URL: string;
}

const MAX_FILE_BYTES = 90_000_000;
const MAX_JSON_BYTES = 2_000_000;
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, max-age=0, must-revalidate";
/** A channel write that loses a race reads the channel again. */
const CHANNEL_ATTEMPTS = 5;

const ROUTES = [
  { method: "POST", path: /^\/missing$/, kind: "missing" },
  { method: "PUT", path: /^\/files\/[0-9a-f]{64}\.zst$/, kind: "file" },
  { method: "PUT", path: /^\/commits\/[0-9a-f]{40}\.json$/, kind: "commit" },
  { method: "PUT", path: /^\/channels\/main\.json$/, kind: "channel" },
] as const;

const Missing = Schema.fromJsonString(
  Schema.Struct({
    keys: Schema.Array(Schema.String.check(Schema.isPattern(/^files\/[0-9a-f]{64}\.zst$/))).check(
      Schema.isMaxLength(1000),
    ),
  }),
);
const Base64 = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/));
const Channel = Schema.fromJsonString(
  Schema.Struct({ keyId: Schema.NonEmptyString, payload: Base64, signature: Base64 }),
);
const ChannelPayload = Schema.fromJsonString(
  Schema.Struct({
    sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  }),
);

class Refused extends Schema.TaggedError<Refused>()("Refused", {
  status: Schema.Int,
  message: Schema.String,
}) {}

const invalid = () => new Refused({ status: 400, message: "The body is not valid." });

const storage = <A>(operation: () => Promise<A>) => Effect.tryPromise(operation);

const contentLength = Effect.fn("UpdatePublisher.contentLength")(function* (request: Request, limit: number) {
  const header = request.headers.get("content-length");
  if (!header || !/^\d+$/.test(header)) return yield* new Refused({ status: 411, message: "Send Content-Length." });
  if (Number(header) > limit) return yield* new Refused({ status: 413, message: "The body is too large." });
  return Number(header);
});

/** Reads a JSON body and counts the real bytes. */
const readText = Effect.fn("UpdatePublisher.readText")(function* (request: Request) {
  yield* contentLength(request, MAX_JSON_BYTES);
  let size = 0;
  const counted = request.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > MAX_JSON_BYTES) controller.error(new Error("too large"));
        else controller.enqueue(chunk);
      },
    }),
  );
  return yield* Effect.tryPromise({
    try: () => new Response(counted).text(),
    catch: () => new Refused({ status: 413, message: "The body is too large." }),
  });
});

const decodeBody = <A>(schema: Schema.Codec<A, string>, text: string) =>
  Schema.decodeUnknownEffect(schema)(text).pipe(Effect.mapError(invalid));

/** `null` when the condition is false, so the bucket keeps what it has. */
const putJson = (env: Env, key: string, body: string, cacheControl: string, onlyIf: Headers | R2Conditional) =>
  storage(() =>
    env.UPDATES.put(key, body, { onlyIf, httpMetadata: { contentType: "application/json", cacheControl } }),
  );

const createOnly = () => new Headers({ "If-None-Match": "*" });

const missingKeys = Effect.fn("UpdatePublisher.missingKeys")(function* (request: Request, env: Env) {
  const { keys } = yield* decodeBody(Missing, yield* readText(request));
  const found = yield* Effect.forEach(keys, (key) => storage(() => env.UPDATES.head(key)), { concurrency: 6 });
  return Response.json({ missing: keys.filter((_, index) => !found[index]) });
});

const putFile = Effect.fn("UpdatePublisher.putFile")(function* (request: Request, env: Env, key: string) {
  const length = yield* contentLength(request, MAX_FILE_BYTES);
  const body = request.body;
  if (!body || length === 0) return yield* invalid();
  if (yield* storage(() => env.UPDATES.head(key))) {
    yield* storage(() => body.pipeTo(new WritableStream()));
    return new Response(null, { status: 200 });
  }
  // R2 needs a stream of known length. This one fails when the real byte count is different.
  const stored = yield* storage(() =>
    env.UPDATES.put(key, body.pipeThrough(new FixedLengthStream(length)), {
      onlyIf: createOnly(),
      httpMetadata: { contentType: "application/zstd", cacheControl: IMMUTABLE },
    }),
  );
  return new Response(null, { status: stored ? 201 : 200 });
});

const putCommit = Effect.fn("UpdatePublisher.putCommit")(function* (request: Request, env: Env, key: string) {
  const text = yield* readText(request);
  yield* decodeBody(Schema.fromJsonString(Schema.Unknown), text);
  if (yield* putJson(env, key, text, IMMUTABLE, createOnly())) return new Response(null, { status: 201 });
  const current = yield* storage(async () => (await env.UPDATES.get(key))?.text());
  return new Response(null, { status: current === text ? 200 : 409 });
});

const channelSequence = Effect.fn("UpdatePublisher.channelSequence")(function* (text: string) {
  const { payload } = yield* decodeBody(Channel, text);
  const json = yield* Effect.try({ try: () => atob(payload), catch: invalid });
  return (yield* decodeBody(ChannelPayload, json)).sequence;
});

const putChannel = Effect.fn("UpdatePublisher.putChannel")(function* (request: Request, env: Env, key: string) {
  const text = yield* readText(request);
  const sequence = yield* channelSequence(text);
  for (let attempt = 0; attempt < CHANNEL_ATTEMPTS; attempt += 1) {
    const current = yield* storage(async () => {
      const object = await env.UPDATES.get(key);
      return object && { etag: object.etag, text: await object.text() };
    });
    if (current?.text === text) return new Response(null, { status: 200 });
    if (current && sequence <= (yield* channelSequence(current.text))) {
      return yield* new Refused({ status: 409, message: "The sequence is not higher than the stored one." });
    }
    const condition = current ? { etagMatches: current.etag } : createOnly();
    if (yield* putJson(env, key, text, REVALIDATE, condition)) return new Response(null, { status: 200 });
  }
  return yield* new Refused({ status: 409, message: "The channel changed. Try again." });
});

const handle = Effect.fn("UpdatePublisher.handle")(function* (request: Request, env: Env) {
  // The full text after the host, so a query, an escape or an extra slash matches no route. The runtime
  // resolves `..` before this, and the result must still match a route exactly.
  const path = request.url.replace(/^[a-z]+:\/\/[^/]*/i, "");
  const route = ROUTES.find((candidate) => candidate.path.test(path));
  if (!route) return new Response("Not found.", { status: 404 });
  if (request.method !== route.method) {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: route.method } });
  }
  yield* verifyToken(request.headers.get("authorization"), env.JWKS_URL);
  if (route.kind === "missing") return yield* missingKeys(request, env);
  const put = { file: putFile, commit: putCommit, channel: putChannel }[route.kind];
  return yield* put(request, env, path.slice(1));
});

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return Effect.runPromise(
      handle(request, env).pipe(
        Effect.catch((error) => {
          if (error instanceof TokenRefused) {
            console.warn(JSON.stringify({ event: "update_publisher_refused", claim: error.claim }));
            const message = error.status === 401 ? "Unauthorized." : "Forbidden.";
            return Effect.succeed(new Response(message, { status: error.status }));
          }
          if (error instanceof Refused) {
            return Effect.succeed(new Response(error.message, { status: error.status }));
          }
          // The cause can have request data, so the log has only the name of the error.
          console.error(JSON.stringify({ event: "update_publisher_error", error: error._tag }));
          return Effect.succeed(new Response("The publisher failed.", { status: 500 }));
        }),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
