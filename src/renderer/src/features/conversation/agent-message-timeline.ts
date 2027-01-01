import { ROUTINE_QUIET_ANSWER_ITEM_TYPE } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { dayMarkerLabel } from "@pokebots/ui/features/conversation/chat-day-markers";

/**
 * Sets on the marker of each agent message that has text or quiet answers whether they show under
 * the marker. `open` holds the exchange ids of the open messages, and `answers` the quiet answers by
 * exchange id (`teammateTurnAnswers`). A message with neither gets no toggle.
 */
export function markOpenAgentMessages(
  messages: readonly AgentMessage[],
  open: ReadonlySet<string>,
  answers: ReadonlyMap<string, readonly AgentMessage[]>,
): AgentMessage[] {
  return messages.map((message) => {
    const marker = message.actionMarker;
    if (marker?.kind !== "agent-message") return message;
    if (message.body.trim() === "" && !answers.has(marker.messageId)) return message;
    return { ...message, actionMarker: { ...marker, expanded: open.has(marker.messageId) } };
  });
}

/**
 * The quiet answers of each turn that teammate updates or requests started, by the exchange id of the
 * last such message of the turn. An update wants no answer, and a request got its answer with the
 * agent's own reply, so when nothing in the turn was for the user, Pokebots kept the agent's text as
 * quiet answers (#6821, #7465). They show under the marker of that message, which starts closed, as
 * the answers of a quiet routine run show under its run. A reply to this agent's message is never
 * quiet. A turn with no such message keeps its quiet answers in place.
 */
export function teammateTurnAnswers(messages: readonly AgentMessage[]): Map<string, AgentMessage[]> {
  const updateByTurn = new Map<string, string>();
  for (const message of messages) {
    const exchange = message.exchange;
    if (
      message.turnId &&
      exchange?.direction === "incoming" &&
      (exchange.expectsReply === false || !exchange.replyToMessageId)
    )
      updateByTurn.set(message.turnId, exchange.messageId);
  }
  const answers = new Map<string, AgentMessage[]>();
  if (updateByTurn.size === 0) return answers;
  for (const message of messages) {
    const exchangeId = message.turnId && updateByTurn.get(message.turnId);
    if (!exchangeId || message.itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE) continue;
    const turnAnswers = answers.get(exchangeId) ?? [];
    turnAnswers.push(message);
    answers.set(exchangeId, turnAnswers);
  }
  return answers;
}

/** Whether a message falls on a new day after the previous one, so a day separator comes between them. */
export function startsDay(previous: AgentMessage, current: AgentMessage): boolean {
  return current.createdAt !== undefined && dayMarkerLabel(previous.createdAt, current.createdAt) !== null;
}

/**
 * The ids of the messages in a group row, separated by spaces, so a search or focus request finds the row.
 */
export function groupedMessageIds(message: AgentMessage | undefined): string | undefined {
  const marker = message?.actionMarker;
  if (marker?.kind === "agent-message-group") return marker.messages.map((entry) => entry.id).join(" ");
  if (marker?.kind === "routine-run-group") return marker.runs.map((entry) => entry.id).join(" ");
  if (marker?.kind === "day-summary") return marker.entries.map((entry) => entry.id).join(" ");
  if (marker?.kind === "skill-lifecycle") return marker.installMessageIds?.join(" ");
  return undefined;
}
