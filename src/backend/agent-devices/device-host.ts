import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
// What the device tools need from the host. `ShiplyService` of the main process is one; the backend
// does not import it. Each call takes the member key, so an agent uses the link of the person who
// asked and no other. There is no call that approves a paid device.

import type {
  ShiplyDeviceList,
  ShiplyInputAction,
  ShiplySession,
  ShiplySessionList,
  ShiplySessionRef,
  ShiplyStartInput,
  ShiplyStartResult,
  ShiplyStopResult,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import type { Effect } from "effect";

export interface AgentDeviceFailure {
  message: string;
}

/** The chat that asked for a device. */
export interface AgentDeviceOrigin {
  agentId: string;
  threadId: string;
}

export type AgentDeviceAction =
  | ShiplyInputAction
  | { type: "screen" | "inspect" | "elements" }
  | { type: "open-url"; url: string }
  | { type: "install-url"; url: string; appId: string }
  | { type: "launch"; appId: string };

export interface AgentDeviceHost {
  /** The member key of a person. Null: the person at this computer, or the owner of the host. */
  memberKey(memberId: string | null): string;
  linked(member: string): boolean;
  included(member: string): boolean;
  devices(member: string): Effect.Effect<ShiplyDeviceList, AgentDeviceFailure>;
  start(
    member: string,
    input: ShiplyStartInput,
    origin: AgentDeviceOrigin,
  ): Effect.Effect<ShiplyStartResult, AgentDeviceFailure>;
  act(
    member: string,
    ref: ShiplySessionRef,
    action: AgentDeviceAction,
  ): Effect.Effect<DynamicRecord, AgentDeviceFailure>;
  session(member: string, ref: ShiplySessionRef): Effect.Effect<ShiplySession, AgentDeviceFailure>;
  sessions(member: string): Effect.Effect<ShiplySessionList, AgentDeviceFailure>;
  next(
    member: string,
    input: { task: string; key: string; outcome: "passed" | "app_defect" | "infrastructure" },
  ): Effect.Effect<{ answer: DynamicRecord; session: ShiplySession | null }, AgentDeviceFailure>;
  stopSession(member: string, ref: ShiplySessionRef): Effect.Effect<ShiplyStopResult, AgentDeviceFailure>;
}
