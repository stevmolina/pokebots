import { Effect } from "effect";
import type { CodingPersonText } from "./person-text";
import type { CodingCriteria, CodingGitHub, CodingHost, CodingWork } from "./types";

export interface CodingLimits {
  /** Wakes without progress before a person is asked. */
  attempts: number;
  /** Wakes since the last message of a person, also with progress. */
  wakesPerMessage: number;
  checksMs: number;
  unreadableMs: number;
  /** How long one GitHub read or one wake call may take. */
  callMs: number;
}

export interface CodingCompletionOptions {
  file: string;
  github: CodingGitHub;
  host: CodingHost;
  /** Text for the person. Default: the English messages of `person-text.ts`. */
  text?: CodingPersonText;
  now?: () => number;
  /** The wait after the last turn before each wake. Default 30 s, 5 min, 15 min. */
  wakeDelaysMs?: readonly number[];
  limits?: Partial<CodingLimits>;
}

export interface CodingPersonMessage {
  agentId: string;
  taskId: string | null;
  requestId: string;
  text: string;
}

export interface CodingEnrollment {
  agentId: string;
  taskId: string | null;
  /** The oldest `openedAt` of the pull requests that no work has yet. */
  openedAt: number;
  /** The last message of the person, or null when the host does not have it. */
  text: string | null;
}

/** `error` is one plain sentence that the agent can act on. */
export type CodingToolResult = { ok: true; work: CodingWork } | { ok: false; error: string };

/** Owns the coding requests that the host holds open. It imports no host and no GitHub client. */
export class CodingCompletion {
  constructor(_options: CodingCompletionOptions) {}

  /** Synchronous and durable before it returns. Null when the chat has no unfinished work after it. */
  personMessage(_message: CodingPersonMessage): CodingWork | null {
    return null;
  }

  /** Starts work for a chat that a person started and that opened a pull request without a coding request. */
  enroll(_input: CodingEnrollment): CodingWork | null {
    return null;
  }

  /** A person pressed Stop. */
  personStopped(_agentId: string, _taskId: string | null): void {}

  /** The chats that must not read as done: `open` and `reporting`. */
  openChats(): { agentId: string; taskId: string | null; since: number }[] {
    return [];
  }

  /** The newest unfinished work of the chat. */
  get(_agentId: string, _taskId: string | null): CodingWork | undefined {
    return undefined;
  }

  /** All records, newest first. */
  status(): CodingWork[] {
    return [];
  }

  /** The work whose block (`codingBrief`) belongs in the next turn of this chat. */
  needsBrief(_agentId: string, _taskId: string | null): CodingWork | undefined {
    return undefined;
  }

  addPullRequest(_agentId: string, _taskId: string | null, _url: string): Effect.Effect<CodingToolResult> {
    return Effect.succeed({ ok: false, error: "" });
  }

  /** Drops a closed pull request when another required one remains. */
  replacePullRequest(_agentId: string, _taskId: string | null, _url: string): Effect.Effect<CodingToolResult> {
    return Effect.succeed({ ok: false, error: "" });
  }

  /** The agent says that the request needs no code. */
  release(_agentId: string, _taskId: string | null, _reason: string): CodingToolResult {
    return { ok: false, error: "" };
  }

  needsPerson(
    _agentId: string,
    _taskId: string | null,
    _question: string,
    _options: readonly string[],
  ): CodingToolResult {
    return { ok: false, error: "" };
  }

  deploymentEvidence(_agentId: string, _taskId: string | null, _url: string): CodingToolResult {
    return { ok: false, error: "" };
  }

  /** The caller already verified that a person of this chat wrote `quote`. */
  rescope(
    _agentId: string,
    _taskId: string | null,
    _change: Partial<CodingCriteria>,
    _quote: string,
  ): CodingToolResult {
    return { ok: false, error: "" };
  }

  /** One pass over all unfinished work. A call during a pass makes that pass run once more. */
  reconcile(): Effect.Effect<void> {
    return Effect.void;
  }
}
