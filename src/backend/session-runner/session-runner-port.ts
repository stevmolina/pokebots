import type { SessionWorkFetched, SessionWorkPushed } from "@pokebots/contracts/team-protocol/session-runner-v1";
import type { Effect } from "effect";
import type { AgentProvider } from "../agent-client";
import type { RemoteSessionClient } from "./remote-session-client";

/**
 * What a runner answers to `turn/start` when it runs as many turns as its owner allows. Released runners
 * send this exact text with the kind "refused", so the home reads it to queue the turn again.
 */
export const RUNNER_FULL_MESSAGE = "This computer runs as many threads as it allows.";

/** The `exit` of an idle session that a runner closed to free memory. The next turn opens it again. */
export const RUNNER_IDLE_CLOSED_MESSAGE = "This computer closed an idle session to free memory.";

export interface AutoPlacementRequest {
  memberId: string | null;
  agentId: string;
  provider: AgentProvider;
  /** The work needs the files, folders or account of the home. */
  homeOnly: boolean;
  homeReason?: "folders" | "attachments" | "account";
  needsAttachments?: boolean;
  needsGitHub: boolean;
}

export type AutoPlacement =
  /** Null is the home. */
  | { state: "ready"; runOn: string | null }
  /** A machine that may run this turn exists, and each one is under pressure. */
  | { state: "busy" }
  /** Only a machine that is offline now could run it. */
  | { state: "offline" }
  /** No machine is signed in to the provider, or none can reach what the work needs. */
  | { state: "unavailable" };

/**
 * What the agent service needs from the host's runners (`session-runner-v1`). The host owns the runners
 * and the access rules; the service asks before each turn and keeps nothing of its own.
 */
export interface SessionRunnerPort {
  /**
   * Where the first turn of an Auto chat can start now. The drain asks again for each try, so the answer
   * follows the access, the sign-ins and the load of this moment. No side effects.
   */
  autoPlacement?(request: AutoPlacementRequest): AutoPlacement;
  /**
   * How many more turns can start on this runner now: 0 while its CPU, memory or disk is under pressure,
   * or while it runs as many turns as its owner allows. Infinity when nothing is known to limit it, so a
   * missing or old reading never holds a session that a person put on that machine.
   */
  startRoom?(runOn: string): number;
  /**
   * Counts a turn that starts now on this machine (null is the home) until its load shows in the
   * readings. Returns the release, for a start that ends with no turn.
   */
  reserveTurn?(runOn: string | null): () => void;
  /** The runner answered `RUNNER_FULL_MESSAGE`: `startRoom` is 0 for a short time, so the turn waits. */
  turnRefusedAsFull?(runOn: string): void;
  /**
   * Null when `runOn` may run a session of `agentId` now. Otherwise the sentence for the person: the
   * runner is unknown, offline, or its member may not run this agent (not the only enabled member, or
   * no longer manages the agent).
   */
  refusal(runOn: string, agentId: string): string | null;
  /** The name that the person gave this machine. */
  machineName?(runOn: string): string;
  /**
   * Null when `runOn` has `provider` on, installed and signed in, or is offline (`refusal` says that).
   * Otherwise the sentence for the person. It reads the last report of the runner, so it is for the
   * choice of a machine or a model. A turn asks the runner itself.
   */
  providerRefusal(runOn: string, provider: AgentProvider): string | null;
  /** Waits a limited time for a runner that this server lost when it restarted into an update. */
  expect?(runOn: string): void;
  /** Whether `runOn` restarts into an update, so a turn of `provider` on it waits in place of failing. */
  awaits?(runOn: string, provider: AgentProvider): boolean;
  /** Told when a runner that turns wait for came back or did not come back in time. */
  onAwaitedChanged?(listener: () => void): () => void;
  /** The open client of this session on this runner, or null. */
  client(runOn: string, session: string): RemoteSessionClient | null;
  /** Opens the session on the runner, or returns the client that is already open. */
  open(
    runOn: string,
    input: {
      session: string;
      agentId: string;
      agentName: string;
      threadId: string;
      title: string;
      provider: AgentProvider;
    },
  ): Effect.Effect<RemoteSessionClient, Error>;
  /** Stops the session's process on the runner, when one runs. */
  close(runOn: string, session: string): Effect.Effect<void>;
  /**
   * Saves the work of a session to `branch` of its git remote. `runOn` null is this server, where
   * `folder` is the agent's workspace; on a runner the runner finds the session's work folder itself.
   */
  pushWork(
    runOn: string | null,
    input: { agentId: string; threadId: string; folder: string; branch: string },
  ): Effect.Effect<SessionWorkPushed, Error>;
  /** Brings `branch` into the work folder of the session on the target machine. */
  fetchWork(
    runOn: string | null,
    input: { agentId: string; threadId: string; folder: string; remoteUrl: string; branch: string },
  ): Effect.Effect<SessionWorkFetched, Error>;
  /** Local turn count of this server, so a runner knows whether this server is busy. */
  setLocalActiveTurnCounter?(count: (runOn?: string | null) => number): void;
}
