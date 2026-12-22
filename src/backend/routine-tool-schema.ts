import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { ROUTINE_LIMIT_POLICIES, ROUTINE_MISSED_POLICIES, ROUTINE_RUN_PLACES } from "@pokebots/contracts/ipc";
import { z } from "zod";
import { WEBHOOK_EVENT_TYPE_MAX_LENGTH, WEBHOOK_FILTERS_LIMIT } from "./webhook-trigger";

const ROUTINE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const routineTimeSchema = z.string().regex(ROUTINE_TIME_PATTERN).describe("Local HH:mm.");
const routineDaySelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("every-day") }).strict(),
  z.object({ kind: z.literal("days-of-week"), days: z.array(z.number().int().min(0).max(6)).min(1) }).strict(),
  z.object({ kind: z.literal("days-of-month"), days: z.array(z.number().int().min(1).max(31)).min(1) }).strict(),
]);
const routineTimeSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("at-time"), time: routineTimeSchema }).strict(),
  z
    .object({
      kind: z.literal("every"),
      amount: z.number().int().min(1).max(100_000),
      unit: z.enum(["minutes", "hours"]),
    })
    .strict(),
]);

// Keep the help on the union so the advertised schema can share fields across its branches.
export const routineScheduleZodSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("hourly"), minute: z.number().int().min(0).max(59) }).strict(),
    z.object({ kind: z.literal("daily"), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("weekdays"), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("weekly"), weekday: z.number().int().min(0).max(6), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("monthly"), day: z.number().int().min(1).max(31), time: routineTimeSchema }).strict(),
    z
      .object({
        kind: z.literal("interval"),
        amount: z.number().int().min(1).max(100_000),
        unit: z.enum(["minutes", "hours", "days"]),
        anchorAt: z.string().describe("ISO 8601 start of the interval."),
      })
      .strict(),
    z
      .object({
        kind: z.literal("advanced"),
        months: z.array(z.number().int().min(1).max(12)).min(1),
        days: routineDaySelectionSchema,
        time: routineTimeSelectionSchema,
      })
      .strict(),
    z.object({ kind: z.literal("custom"), expression: z.string().min(1).max(INPUT_LIMITS.routineCron) }).strict(),
    z
      .object({
        kind: z.literal("once"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("Local YYYY-MM-DD."),
        time: routineTimeSchema,
      })
      .strict(),
  ])
  .describe(
    "Fields by kind: hourly minute; daily/weekdays time; weekly weekday and time; monthly day and time; interval amount, unit and anchorAt; advanced months, days and time; custom expression; once date and time. A once schedule pauses after one run. Weekday numbers run from 0 (Sunday) to 6 (Saturday). Interval, advanced-every and custom schedules run at most every 3 minutes.",
  );

/**
 * Each run starts a new provider session that reads only the newest chat messages, so an instruction
 * that leans on the chat ("check the mail as before") leaves the run without the way to do it.
 */
export const ROUTINE_INSTRUCTION_RULE =
  "Each run is a new session that sees only the newest chat messages: write it for a reader with no chat, never 'as before'. Name the service and tool (such as openbot_browser and its signed-in site tab, an MCP tool or a teammate), the account, the steps, what to report and where, and when to report nothing.";

/** The short form of `ROUTINE_INSTRUCTION_RULE` for schemas; the routine guidance has the full rule. */
export const ROUTINE_INSTRUCTION_SUMMARY =
  "A run is a new session with no chat: name the service and tool, account, steps, what to report where, and when to report nothing.";

export const routineInstructionZodSchema = z
  .string()
  .min(1)
  .max(INPUT_LIMITS.routineInstruction)
  .describe(`What each run does. ${ROUTINE_INSTRUCTION_SUMMARY}`);

export const routineLimitPolicyZodSchema = z
  .enum(ROUTINE_LIMIT_POLICIES)
  .describe("At the provider usage limit: wait (default; always for once) runs it after the reset, skip drops it.");

const ROUTINE_MISSED_POLICY_MEANING =
  "Runs that came due while OpenBot or its server was off: skip records and drops them; run-once runs the newest at start and records the rest.";

export const routineMissedPolicyZodSchema = z
  .enum(ROUTINE_MISSED_POLICIES)
  .describe(`${ROUTINE_MISSED_POLICY_MEANING} Default: run-once for once, else skip.`);

/** The update tools already say that a field left out keeps its saved value. */
export const routineMissedPolicyUpdateZodSchema = z
  .enum(ROUTINE_MISSED_POLICIES)
  .describe(ROUTINE_MISSED_POLICY_MEANING);

export const routineRunPlaceZodSchema = z
  .enum(ROUTINE_RUN_PLACES)
  .describe("chat (default), or thread only when the user asks.");

export const webhookEventTypeZodSchema = z
  .string()
  .min(1)
  .max(WEBHOOK_EVENT_TYPE_MAX_LENGTH)
  .nullable()
  .describe(
    'Only a request whose body "type" equals this value starts the routine. Null or omitted accepts every type.',
  );

export const webhookFiltersZodSchema = z
  .array(
    z
      .object({
        pointer: z
          .string()
          .max(2048)
          .describe('A JSON Pointer into the request "data", such as /repository/name. "" selects all of "data".'),
        value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      })
      .strict(),
  )
  .max(WEBHOOK_FILTERS_LIMIT)
  .describe("A request starts the routine only when every filter matches. Omit for no filter.");
