/**
 * The turn maps of `TurnLifecycle` as they move to the next app with `pokebots-runner`.
 *
 * The app that writes them is older than the app that reads them. So this schema is the one
 * definition of the shape: the reader refuses a value that does not fit it exactly, and
 * `exportRunnerTurns` does not compile when the maps have a field that the schema does not.
 */
import { AGENT_PROVIDERS } from "@pokebots/contracts/agent-providers";
import { AGENT_STEP_ACTIVITIES, CONVERSATION_TRACE_STEP_KINDS } from "@pokebots/contracts/ipc";
import { isCauseCode } from "@pokebots/telemetry";
import { Option, Schema } from "effect";

const Text = Schema.String;
const Count = Schema.Number;
const Flag = Schema.Boolean;
const Yes = Schema.Literal(true);
const byKey = <Value extends Schema.Constraint>(value: Value) => Schema.ReadonlyMap(Text, value);
const Ids = Schema.ReadonlySet(Text);
const Texts = byKey(Text);
const Counts = byKey(Count);

const Running = Schema.Struct({
  agentId: Text,
  threadId: Text,
  startedAt: Count,
  sentAt: Schema.NullOr(Count),
  firstOutputAt: Schema.NullOr(Count),
  produced: Flag,
  editedCode: Schema.optionalKey(Flag),
  acted: Flag,
  workedBesidesReaction: Flag,
  compacted: Flag,
  narration: Schema.NullOr(Text),
  openTools: byKey(Schema.Literals([...AGENT_STEP_ACTIVITIES, "testing"])),
  reasoningItemId: Schema.NullOr(Text),
  failureReports: Ids,
  lastEventAt: Count,
  unprompted: Flag,
  reports: Texts,
  continues: Schema.Array(Text),
  pendingSteers: Texts,
});

const TraceStep = Schema.Struct({
  id: Text,
  kind: Schema.Literals(CONVERSATION_TRACE_STEP_KINDS),
  text: Schema.optional(Text),
  command: Schema.optional(Text),
  recipientAgentIds: Schema.optional(Schema.Array(Text)),
  startedAt: Text,
  endedAt: Schema.NullOr(Text),
  failed: Schema.optional(Yes),
  error: Schema.optional(Text),
});

const Trace = Schema.Struct({
  startedAt: Text,
  opened: Ids,
  closed: Schema.Array(Schema.Struct({ url: Text, state: Schema.Literals(["merged", "closed"]), at: Count })),
  nestedChildren: Ids,
  steps: byKey(TraceStep),
});

const heldError = {
  message: Text,
  context: Schema.Struct({
    causeCode: Schema.declare(isCauseCode),
    provider: Schema.optionalKey(Schema.Literals(AGENT_PROVIDERS)),
    model: Schema.optionalKey(Schema.NullOr(Text)),
    turnId: Schema.optionalKey(Schema.NullOr(Text)),
    severity: Schema.optionalKey(Schema.Literals(["error", "warning"])),
  }),
  quiet: Schema.optionalKey(Flag),
  link: Schema.optionalKey(Text),
};

const RunnerTurnsSchema = Schema.Struct({
  running: byKey(Running),
  itemTurns: Texts,
  traces: byKey(Trace),
  turnErrors: Texts,
  signInFailures: Schema.optionalKey(
    byKey(
      Schema.Struct({
        kind: Schema.Literal("sign-in-expired"),
        provider: Schema.Literals(AGENT_PROVIDERS),
        scope: Schema.Literals(["home", "runner"]),
        machineId: Schema.optionalKey(Text),
      }),
    ),
  ),
  turnRetries: Counts,
  limitedTurns: byKey(Schema.NullOr(Count)),
  failoverTurns: byKey(Schema.Struct(heldError)),
  compactionFailures: byKey(
    Schema.Struct({
      ...heldError,
      stalled: Schema.optionalKey(Yes),
      loop: Schema.optionalKey(Yes),
      exited: Schema.optionalKey(Yes),
    }),
  ),
  reportedFailures: Texts,
  capacityNotices: Ids,
  noUpdateTurns: Ids,
  quietChannelTurns: Ids,
  quietEmptyAnswers: Ids,
  quietStops: Ids,
  quietRepeats: Ids,
  observedCompactions: Texts,
  unreadReports: byKey(Texts),
  /** `requests` and `deliveryId` are ids of deliveries, which the next app reads from its mailbox. */
  lastResults: byKey(Schema.Struct({ turnIds: Schema.Array(Text), requests: Schema.Array(Text) })),
  lastEventAt: Counts,
  failedTurns: Texts,
  endedTurns: Ids,
  quietTurns: Ids,
  followUpTurns: Ids,
  failoverRetries: byKey(Ids),
  refusedRetries: Ids,
  sessionFailures: Counts,
  archivableRoutineSessions: Ids,
  backgroundLaunches: byKey(
    Schema.Struct({ deliveryId: Text, turns: Ids, providerThreadId: Text, stopping: Schema.optionalKey(Yes) }),
  ),
  waitingThreads: byKey(Schema.Struct({ agentId: Text, since: Count })),
  codexChildTurns: byKey(Schema.Struct({ turnId: Text })),
  codexChildren: byKey(Schema.Struct({ agentId: Text, threadId: Text, turnId: Text })),
  subagentTurns: byKey(byKey(Schema.Struct({ threadId: Text, since: Count }))),
});

/** The maps, sets and lists of the schema are the app's own, which it changes. */
type Mutable<T> =
  T extends ReadonlyMap<infer K, infer V>
    ? Map<K, Mutable<V>>
    : T extends ReadonlySet<infer V>
      ? Set<V>
      : T extends readonly (infer V)[]
        ? Mutable<V>[]
        : T extends object
          ? { -readonly [K in keyof T]: Mutable<T[K]> }
          : T;

export type RunnerTurns = Mutable<typeof RunnerTurnsSchema.Type>;

/** The names of the fields that `Value` has, at any depth, and `Shape` does not. */
type UnknownFields<Value, Shape> =
  Value extends ReadonlyMap<unknown, infer V>
    ? Shape extends ReadonlyMap<unknown, infer S>
      ? UnknownFields<V, S>
      : never
    : Value extends ReadonlySet<unknown>
      ? never
      : Value extends readonly (infer V)[]
        ? Shape extends readonly (infer S)[]
          ? UnknownFields<V, S>
          : never
        : Value extends object
          ?
              | Exclude<keyof Value, keyof Shape>
              | {
                  [K in keyof Value & keyof Shape]-?: UnknownFields<NonNullable<Value[K]>, NonNullable<Shape[K]>>;
                }[keyof Value & keyof Shape]
          : never;

/**
 * `true` when each field of `Value` is in the schema, else the names that are not, which a `true`
 * cannot be assigned to. The type of the value checks the rest: a field that is gone or has another
 * type.
 */
export type InSchema<Value> = [UnknownFields<Value, RunnerTurns>] extends [never]
  ? true
  : UnknownFields<Value, RunnerTurns>;

const decodeTurns = Schema.decodeUnknownOption(RunnerTurnsSchema, { onExcessProperty: "error" });

function isRunnerTurns(value: unknown): value is RunnerTurns {
  return Option.isSome(decodeTurns(value));
}

export function encodeRunnerTurns(turns: RunnerTurns): string {
  return JSON.stringify(turns, (_, value) => {
    if (value instanceof Map) return { $map: [...value] };
    return value instanceof Set ? { $set: [...value] } : value;
  });
}

/** Null for a value that does not have exactly the shape that this app reads. */
export function decodeRunnerTurns(text: string): RunnerTurns | null {
  try {
    const turns = JSON.parse(text, (_, value) => {
      if (value === null || typeof value !== "object") return value;
      if (Array.isArray(value.$map)) return new Map(value.$map);
      return Array.isArray(value.$set) ? new Set(value.$set) : value;
    });
    return isRunnerTurns(turns) ? turns : null;
  } catch {
    // The text is of the user, so no error of it goes to a log.
    return null;
  }
}
