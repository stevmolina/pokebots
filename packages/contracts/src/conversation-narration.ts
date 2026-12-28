import type { AgentProviderRef } from "./agent-providers";
import type { AgentExchangeSummary } from "./ipc";

/**
 * The ids of the text an agent writes between its steps (its narration), beside its thinking:
 * Claude `<turn>:narration:<n>`, the ACP agents `<turn>:assistant` and `<turn>:assistant:<n>`, and
 * Pi `<message>:text:<n>`. An id that is not one of these, such as a thinking id, stays in the
 * steps, so no thinking shows as a message. Grok thoughts (`<turn>:thought:<n>`) are its reasoning,
 * such as tests of a shell error, so they also stay there.
 */
const NARRATION_ITEM_ID = /:(?:narration:\d+|assistant(?::\d+)?|text:\d+)$/u;

/**
 * Codex sends its reasoning and its short messages to the user both as commentary. Only the
 * Responses item id tells them apart: `rs_<hex>` is reasoning, `msg_<hex>` is a message.
 */
const CODEX_MESSAGE_ITEM_ID = /^msg_[0-9a-f]+$/u;

/** Whether a commentary item is the agent's narration, which a person can read, not its thinking. */
export function isNarrationItemId(id: string | undefined, provider: AgentProviderRef | undefined): boolean {
  if (id === undefined) return false;
  if (NARRATION_ITEM_ID.test(id)) return true;
  return provider === "codex" && CODEX_MESSAGE_ITEM_ID.test(id);
}

/** The letters and digits of a text; spaces, marks and symbols are not content. */
const CONTENT_CHARACTER = /[\p{L}\p{N}]/gu;

/**
 * Whether a finished note of a turn shows as a progress update. A note with fewer than two letters or
 * digits is filler: a model wrote "x" before each step of a routine run, and the chat filled with them
 * (#10567). A note that repeats the text of a note the turn already showed adds nothing either.
 * `shown` holds the texts that the turn showed: keep one set for each turn. A note that shows is
 * added to it. A note that does not show stays in the turn's steps.
 */
export function showsNarration(text: string, shown: Set<string>): boolean {
  const key = text.replace(/\s+/gu, " ").trim();
  if ((key.match(CONTENT_CHARACTER)?.length ?? 0) < 2 || shown.has(key)) return false;
  shown.add(key);
  return true;
}

/** The ids of a turn's thinking: Codex `rs_<hex>`, Claude `<turn>:reasoning`, and the ACP agents and Pi. */
const THINKING_ITEM_ID = /^rs_|:(?:reasoning|thought(?::\d+)?|thinking:\d+)$/u;

/** Whether an item is the agent's thinking, which never shows as a message. */
export function isThinkingItemId(id: string): boolean {
  return THINKING_ITEM_ID.test(id);
}

/** The whole answers that tell the host to show nothing, in small letters. The host removes them when they end. */
const SILENT_ANSWERS = ["no_reply", "[[no-update]]", "[silent]"];

/**
 * Whether the start of an answer can still become one that the host does not show: a silent marker, or
 * a placeholder with no letter or digit. An answer that goes on in another way shows from then on.
 */
export function mayBecomeSilentAnswer(text: string): boolean {
  const start = text.trim().toLowerCase();
  if (SILENT_ANSWERS.some((marker) => marker.startsWith(start))) return true;
  return start.search(CONTENT_CHARACTER) < 0;
}

/**
 * Whether the text of a streaming agent message waits until the message is complete. An answer shows as
 * it arrives. This text waits:
 * - A progress note, which enters as one message.
 * - A message with no `itemType`. A text event has none, so until a page describes the message, it can be
 *   thinking or a note.
 * - The start of an answer that the host can still remove.
 * - With `holdProvisional`, text of a provider that names a note only when the next step starts (Pi,
 *   OpenCode and Antigravity). It has the id of a note and no `commentary` type yet. If it showed, a note
 *   would show as an answer and then move.
 */
export function streamingAnswerWaits(
  message: { id: string; itemType?: string | undefined; text: string },
  holdProvisional: boolean,
): boolean {
  return (
    message.itemType === undefined ||
    message.itemType === "commentary" ||
    (holdProvisional && isNarrationItemId(message.id, undefined)) ||
    mayBecomeSilentAnswer(message.text)
  );
}

/**
 * The turns whose answer the host can still make quiet: only a routine run or a teammate started them,
 * and no message from a person joined. Their answers fold under the row that started the turn, so the
 * text waits until the turn ends. A teammate's reply to this agent is for the person who asked, except
 * when the request came from a turn of this kind.
 */
export function possiblyQuietTurns<
  Message extends {
    turnId?: string | undefined;
    routine?: object | undefined;
    exchange?: AgentExchangeSummary | undefined;
  },
>(messages: readonly Message[], fromPerson: (message: Message) => boolean): Set<string> {
  const quiet = new Set<string>();
  const forPerson = new Set<string>();
  const requestTurns = new Map<string, string>();
  for (const message of messages) {
    const { turnId, exchange } = message;
    if (!turnId) continue;
    if (message.routine) quiet.add(turnId);
    else if (exchange?.direction === "outgoing") requestTurns.set(exchange.messageId, turnId);
    else if (exchange) {
      const requestTurn = exchange.replyToMessageId ? requestTurns.get(exchange.replyToMessageId) : undefined;
      const fromQuietTurn = requestTurn !== undefined && quiet.has(requestTurn) && !forPerson.has(requestTurn);
      if (!exchange.replyToMessageId || fromQuietTurn) quiet.add(turnId);
      else forPerson.add(turnId);
    } else if (fromPerson(message)) forPerson.add(turnId);
  }
  for (const turnId of forPerson) quiet.delete(turnId);
  return quiet;
}
