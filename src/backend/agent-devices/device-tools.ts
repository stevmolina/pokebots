// The built-in device tools: an agent books a real or virtual device through Shiply, uses it, and
// releases it. A paid device waits for a person, who approves it on a card in the chat. No tool
// approves.

import { createHash } from "node:crypto";
import {
  SHIPLY_MAX_GOAL,
  SHIPLY_PLATFORMS,
  type ShiplySession,
  type ShiplySessionRef,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import { z } from "zod";
import type { DynamicToolResult } from "../protocol";
import type { AgentDeviceFailure, AgentDeviceHost, AgentDeviceOrigin } from "./device-host";

const RULES =
  "Start with Auto (no device or platform): Shiply picks a free device first. Stop on an app defect: do not book another device to hide it. Always call device_stop when you finish, also after a failure.";

const task = z.string().trim().min(1).max(64).describe("`task` of the session.");
const lease = z.string().trim().min(1).max(64).describe("`lease` of the session.");
const goal = z
  .string()
  .trim()
  .min(1)
  .max(SHIPLY_MAX_GOAL)
  .describe("What you must check on the device, in one or two sentences.");
const key = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_.-]{1,80}$/u);
const coordinate = z.number().int().min(0).max(16_000);

const startSchema = z.strictObject({
  goal,
  device: z.string().trim().min(1).max(200).optional().describe("An id from device_list. Leave out for Auto."),
  platform: z.enum(SHIPLY_PLATFORMS).optional(),
  minutes: z.number().int().min(1).max(15).optional(),
  key: key
    .optional()
    .describe("Leave out on the first call. Send the returned key to repeat a start: the same key never books twice."),
});
const actSchema = z.strictObject({
  task,
  lease,
  action: z
    .discriminatedUnion("type", [
      z.strictObject({ type: z.literal("screen") }),
      z.strictObject({ type: z.literal("tap"), x: coordinate, y: coordinate }),
      z.strictObject({
        type: z.literal("drag"),
        x: coordinate,
        y: coordinate,
        endX: coordinate,
        endY: coordinate,
        duration: z.number().int().min(50).max(2_000),
      }),
      z.strictObject({
        type: z.literal("scroll"),
        direction: z.enum(["up", "down", "left", "right"]),
        amount: z.number().int().min(1).max(5_000),
        x: coordinate,
        y: coordinate,
      }),
      z.strictObject({ type: z.literal("type"), text: z.string().min(1).max(2_000) }),
      z.strictObject({
        type: z.literal("press-key"),
        key: z.string().regex(/^[a-z0-9]{1,12}$/u),
        modifier: z.enum(["command", "shift"]).optional(),
      }),
      z.strictObject({ type: z.literal("open-url"), url: z.url().max(2_048) }),
      z.strictObject({ type: z.literal("install-url"), url: z.url().max(2_048), appId: z.string().min(1).max(200) }),
      z.strictObject({ type: z.literal("launch"), appId: z.string().min(1).max(200) }),
      z.strictObject({ type: z.literal("inspect") }),
      z.strictObject({ type: z.literal("elements") }),
    ])
    .describe("x and y are screen pixels. 0,0 is the top left."),
});
const statusSchema = z.strictObject({ task: task.optional(), lease: lease.optional() });
const nextSchema = z.strictObject({
  task,
  key: key.describe("A new key for this step."),
  outcome: z
    .enum(["passed", "app_defect", "infrastructure"])
    .describe("passed starts the next stage. app_defect stops. infrastructure tries the same stage on another device."),
});
const refSchema = z.strictObject({ task, lease });

export const DEVICE_TOOL_DEFINITIONS = [
  {
    name: "device_list",
    description:
      "List the devices that you can use: this computer's simulators, linked computers, Linux and cloud. Read-only.",
    shape: {},
  },
  {
    name: "device_start",
    description: `Book a device for a goal and get task and lease. ${RULES} A paid device answers approval_required with a card in the chat: only the person can approve it, and you have no tool for that. Tell them, end your turn, and after they approve call device_status or device_start with the same key.`,
    shape: startSchema.shape,
  },
  {
    name: "device_act",
    description:
      "Use a ready device: see the screen, tap, drag, scroll, type, press a key, open a URL, install or launch an app, or read the elements.",
    shape: actSchema.shape,
  },
  {
    name: "device_status",
    description:
      "The state of one session (task and lease), or your recent sessions and approvals that wait. Read-only.",
    shape: statusSchema.shape,
  },
  {
    name: "device_next",
    description: "Report the result of a stage and go on with the plan. It releases the current device first.",
    shape: nextSchema.shape,
  },
  { name: "device_stop", description: "Release a device. Do this when you finish.", shape: refSchema.shape },
] as const;

export type DeviceToolName = (typeof DEVICE_TOOL_DEFINITIONS)[number]["name"];

const TOOL_NAMES: ReadonlySet<string> = new Set(DEVICE_TOOL_DEFINITIONS.map(({ name }) => name));

export function isDeviceTool(tool: string): tool is DeviceToolName {
  return TOOL_NAMES.has(tool);
}

export interface DeviceToolRequest {
  tool: DeviceToolName;
  arguments: unknown;
  member: string;
  origin: AgentDeviceOrigin;
  /** Names this call, for the key of a start that gives none. */
  callId: string;
  /** A session that the agent started runs: the router posts its card and remembers it for release. */
  onSession: (session: ShiplySession) => void;
  /** A paid device waits: the router posts its card. True when the chat shows it. */
  onApproval: (requestId: string) => boolean;
  onStopped: (ref: ShiplySessionRef) => void;
}

export const handleDeviceTool = Effect.fn("DeviceTools.handle")(function* (
  host: AgentDeviceHost,
  request: DeviceToolRequest,
) {
  const outcome: Effect.Effect<DynamicToolResult, AgentDeviceFailure | z.ZodError> = Effect.gen(function* () {
    const { member } = request;
    switch (request.tool) {
      case "device_list": {
        const list = yield* host.devices(member);
        return result({
          linked: host.linked(member),
          policy: list.policy,
          devices: list.devices.map(({ shiplyId: _shiplyId, capabilities, ...device }) => ({
            ...device,
            capabilities,
          })),
          connections: list.connections.map(({ name, state, message }) => ({ name, state, message })),
        });
      }
      case "device_start": {
        const input = yield* parse(startSchema, request.arguments);
        if (!host.linked(member)) return failure(sourceText("error.shiply.agentNotLinked"));
        const startKey =
          input.key ??
          createHash("sha256")
            .update(JSON.stringify([request.origin, request.callId]))
            .digest("hex")
            .slice(0, 40);
        const started = yield* host.start(
          member,
          {
            goal: input.goal,
            key: startKey,
            threadId: request.origin.threadId,
            ...(input.device ? { device: input.device } : {}),
            ...(input.platform ? { platform: input.platform } : {}),
            ...(input.minutes ? { minutes: input.minutes } : {}),
          },
          request.origin,
        );
        if (started.state === "ready") {
          request.onSession(started.session);
          return result({ key: startKey, state: "ready", reason: started.reason, session: brief(started.session) });
        }
        if (started.state === "approval_required") {
          const { request: waiting } = started;
          const card = request.onApproval(waiting.requestId);
          return result({
            key: startKey,
            state: "approval_required",
            device: waiting.device.name,
            approval: waiting.approval,
            reason: waiting.reason,
            next: card
              ? "A card in this chat asks the person to approve. You cannot approve. Tell them and end your turn."
              : "The person must approve in Pokebots under Devices. You cannot approve. Tell them and end your turn.",
          });
        }
        return result({ key: startKey, ...started });
      }
      case "device_act": {
        const input = yield* parse(actSchema, request.arguments);
        const action = input.action;
        const normalized =
          action.type === "press-key"
            ? { type: action.type, key: action.key, ...(action.modifier ? { modifier: action.modifier } : {}) }
            : action;
        const answer = yield* host.act(member, input, normalized);
        const image = typeof answer.base64 === "string" ? answer.base64 : null;
        const { base64: _base64, ...rest } = answer;
        const details = JSON.stringify(rest).slice(0, 100_000);
        if (!image) return result(rest);
        return {
          success: true,
          contentItems: [
            { type: "inputText", text: details },
            {
              type: "inputImage",
              imageUrl: `data:image/${image.startsWith("iVBOR") ? "png" : "jpeg"};base64,${image}`,
            },
          ],
        };
      }
      case "device_status": {
        const input = yield* parse(statusSchema, request.arguments);
        if (input.task && input.lease) {
          return result(brief(yield* host.session(member, { task: input.task, lease: input.lease })));
        }
        const { sessions, requests } = yield* host.sessions(member);
        return result({
          sessions: sessions.slice(0, 10).map(brief),
          approvalsWaiting: requests.map(({ requestId, device, approval }) => ({
            requestId,
            device: device.name,
            approval,
          })),
        });
      }
      case "device_next": {
        const input = yield* parse(nextSchema, request.arguments);
        const next = yield* host.next(member, input);
        if (next.session) request.onSession(next.session);
        return result({
          ...(typeof next.answer.state === "string" ? { state: next.answer.state } : {}),
          ...(typeof next.answer.reason === "string" ? { reason: next.answer.reason.slice(0, 500) } : {}),
          ...(next.session ? { session: brief(next.session) } : {}),
        });
      }
      case "device_stop": {
        const input = yield* parse(refSchema, request.arguments);
        const stopped = yield* host.stopSession(member, input);
        request.onStopped(input);
        return result(brief(stopped.session));
      }
    }
  });
  return yield* outcome.pipe(
    Effect.catch((error) =>
      Effect.succeed(failure(error instanceof z.ZodError ? z.prettifyError(error) : error.message)),
    ),
  );
});

function parse<T>(schema: z.ZodType<T>, value: unknown): Effect.Effect<T, z.ZodError> {
  const parsed = schema.safeParse(value);
  return parsed.success ? Effect.succeed(parsed.data) : Effect.fail(parsed.error);
}

/** What an agent needs of a session. The viewer link is for the person. */
function brief(session: ShiplySession) {
  const { viewerUrl: _viewerUrl, replay, ...rest } = session;
  return { ...rest, replay: replay.state };
}

function result(value: unknown): DynamicToolResult {
  return { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(value) }] };
}

function failure(message: string): DynamicToolResult {
  return { success: false, contentItems: [{ type: "inputText", text: JSON.stringify({ error: message }) }] };
}
