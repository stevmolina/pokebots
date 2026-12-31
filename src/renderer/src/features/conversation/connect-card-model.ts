import { type AgentProviderId, agentProviderName, type ProviderSignInFailure } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import type { AgentMessage } from "@pokebots/ui/data";

/** A dead sign-in that a chat reports: on the home server, or on the machine that runs the session. */
export type SignInFailure = { kind: "home" } | { kind: "runner"; machine: string };

/** The name of a provider in sign-in text. */
export function signInName(provider: AgentProviderId): string {
  return provider === "antigravity" ? "Antigravity" : agentProviderName(provider);
}

/** Stands in for the machine name, so the text around it can be compared. */
const MACHINE_SLOT = "\u0007machine\u0007";

/**
 * The failure that the host's note states. The machine's name is only shown: it comes from the chat's
 * list of machines, or, while that list loads, from the note's own sentence.
 */
export function statedSignInFailure(
  failure: ProviderSignInFailure,
  note: string,
  machines: readonly { id: string; name: string }[],
  localize: (text: string) => string,
): SignInFailure {
  if (failure.scope === "home") return { kind: "home" };
  const listed = machines.find((machine) => machine.id === failure.machineId)?.name;
  const written = legacySignInFailure(note, failure.provider, localize);
  return {
    kind: "runner",
    machine: listed ?? (written?.kind === "runner" ? written.machine : (failure.machineId ?? "")),
  };
}

/**
 * The legacy fallback: reads the sentence of a failure that comes with no value, such as the error of a
 * send or of a host before the sign-in note. Only the sign-in sentences of the host match, as source
 * text or in the reader's language. Do not add cases: the host states a new failure in its note.
 */
export function legacySignInFailure(
  error: string | null | undefined,
  provider: AgentProviderId,
  localize: (text: string) => string,
): SignInFailure | null {
  if (!error) return null;
  const name = agentProviderName(provider);
  const matches = (text: string) => error === text || error === localize(text);
  if (
    matches(sourceText("error.provider.signInExpired", { provider: name })) ||
    (provider === "antigravity" && matches(sourceText("error.provider.antigravitySignIn")))
  )
    return { kind: "home" };
  const runner = sourceText("error.agent.runnerSignInExpired", { machine: MACHINE_SLOT, provider: name });
  for (const template of [runner, localize(runner)]) {
    const [before, after, rest] = template.split(MACHINE_SLOT);
    if (before === undefined || after === undefined || rest !== undefined) continue;
    if (error.length <= before.length + after.length || !error.startsWith(before) || !error.endsWith(after)) continue;
    return { kind: "runner", machine: error.slice(before.length, error.length - after.length) };
  }
  return null;
}

/**
 * True when the sign-in card states this failure, so the chat shows no second error for it. A home
 * sign-in does not help a session on another computer, so that error stays.
 */
export function cardStatesFailure(
  error: string | null | undefined,
  provider: AgentProviderId | undefined,
  onRunner: boolean,
  localize: (text: string) => string,
  /** The agent runs on another account of the provider, and this window has no sign-in for it. */
  noAccountSignIn = false,
): boolean {
  if (!provider || provider === "opencode") return false;
  const failure = legacySignInFailure(error, provider, localize);
  return failure !== null && (failure.kind === "runner" || (!onRunner && !noAccountSignIn));
}

/** The message that a successful connect can run again. */
export type ResendSubject =
  /** A send that the host refused. Its retry keeps its own `clientMessageId`. */
  | { kind: "pending"; id: string }
  /** A stored message whose turn failed before the agent did anything. */
  | { kind: "message"; id: string; text: string; replyToMessageId: string | null };

export interface ResendInput {
  /** The stored messages of the chat, without the unsent rows. */
  messages: readonly AgentMessage[];
  /** The unsent rows of the chat, oldest first. */
  pending: readonly { clientMessageId: string; state: string; deliveryUnconfirmed?: boolean | undefined }[];
  /** A turn runs, a message waits in the queue, or the newest messages are not loaded. */
  blocked: boolean;
  isOwn: (senderId: string) => boolean;
}

/**
 * The failed message of a chat, or null when running it again could repeat work or send something the
 * person did not just try: the agent answered or worked, a newer message exists, the message has files,
 * or another person or a routine sent it.
 */
export function resendSubject(input: ResendInput): ResendSubject | null {
  if (input.blocked) return null;
  const unsent = input.pending[0];
  if (unsent) {
    return input.pending.length === 1 && unsent.state === "failed" && !unsent.deliveryUnconfirmed
      ? { kind: "pending", id: unsent.clientMessageId }
      : null;
  }
  for (let index = input.messages.length - 1; index >= 0; index -= 1) {
    const message = input.messages[index];
    if (!message) return null;
    if (message.actionMarker?.kind === "sign-in-failure") continue;
    if (message.author !== "you" || message.actionMarker || message.exchange || message.routine) return null;
    if (message.partial || message.attachments?.length || message.voiceRecording || !message.body.trim()) return null;
    if (message.senderMember && !input.isOwn(message.senderMember.id)) return null;
    if (resendClientMessageId(message.id) === null) return null;
    return {
      kind: "message",
      id: message.id,
      text: message.body,
      replyToMessageId: message.replyToMessageId ?? null,
    };
  }
  return null;
}

/**
 * The same id for every window and device of one person, the phone included, so the host stores one
 * message when two of them send the same failed message again. Null when the host would refuse the id.
 */
export function resendClientMessageId(messageId: string): string | null {
  const id = `sign-in-resend-${messageId}`;
  return /^[a-zA-Z0-9_-]{1,128}$/u.test(id) ? id : null;
}
