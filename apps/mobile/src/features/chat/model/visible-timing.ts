import type { VisibleTiming } from "@pokebots/contracts/ipc";
import { createVisibleTimings, formatVisibleTiming } from "@pokebots/team-client/visible-timing";
import { AppState } from "react-native";
import { supportLog } from "@/features/support/model/support-log";

/** A press opens its chat in this time. A chat that opens later, such as from a notice, has no press. */
const PRESS_WINDOW_MS = 1000;

/** How long the person waits for a chat and for an answer, in the support log of this phone only. */
const timings = createVisibleTimings({
  hidden: () => AppState.currentState !== "active",
  report: (timing: VisibleTiming) => supportLog.add("info", "app", formatVisibleTiming(timing)),
});
AppState.addEventListener("change", (state) => {
  if (state === "background") timings.appHidden();
});

let touchEndedAt = Number.NEGATIVE_INFINITY;
/** The opened chat: whether its messages are on the screen, and whether they are the current ones of the server. */
let opened = { chat: "", visible: false, fresh: false };

/** The screen draws a change after this frame, so the next frame starts when the change is visible. */
function afterFrame(run: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(run));
}

export function noteTouchEnd(): void {
  touchEndedAt = performance.now();
}

export function noteChatOpened(agentId: string, kept: boolean): void {
  const now = performance.now();
  opened = { chat: agentId, visible: false, fresh: false };
  timings.openStarted(agentId, now - touchEndedAt < PRESS_WINDOW_MS ? touchEndedAt : now);
  timings.openCache(agentId, kept ? "hit" : "miss");
}

function noteShown(agentId: string): void {
  if (opened.chat !== agentId || !opened.visible) return;
  const { fresh } = opened;
  afterFrame(() => timings.openShown(agentId, fresh));
}

/** The list of the chat shows its messages. */
export function noteChatVisible(agentId: string): void {
  if (opened.chat !== agentId) return;
  opened.visible = true;
  noteShown(agentId);
}

/** The chat has the current page of the server. */
export function noteChatFresh(agentId: string, empty: boolean): void {
  if (opened.chat !== agentId) return;
  opened.fresh = true;
  if (empty) timings.openEmpty(agentId);
  else noteShown(agentId);
}

export const noteChatOpenFailed = (agentId: string): void => timings.openFailed(agentId);
export const noteSend = (agentId: string, clientMessageId: string): void =>
  timings.sendStarted(agentId, clientMessageId);
export const noteSendReceipt = (clientMessageId: string): void => timings.sendReceipt(clientMessageId);

/** The chat drew these rows: the messages that wait for the server, and the answers of the agent. */
export function noteChatRows(pendingIds: readonly string[], answerIds: readonly string[]): void {
  const waiting = timings.waiting();
  const pending = waiting.pending.filter((send) => pendingIds.includes(send.clientMessageId));
  const answers = waiting.answers.filter((send) => answerIds.some((id) => send.answerIds.has(id)));
  if (pending.length + answers.length === 0) return;
  afterFrame(() => {
    for (const send of pending) timings.sendPendingShown(send.clientMessageId);
    for (const send of answers) timings.answerShown(send.clientMessageId);
  });
}

/** The events of agent chats, as this phone gets them. */
export function noteAgentEvent(event: { type: string; agentId?: string; turnId?: string; messageId?: string }): void {
  const { type, agentId, turnId, messageId } = event;
  if (agentId === undefined || turnId === undefined) return;
  if (type === "turn-started") timings.turnStarted(agentId, turnId);
  else if (type === "conversation-delta" && messageId !== undefined) timings.textReceived(turnId, messageId);
  else if (type === "turn-completed") timings.turnCompleted(turnId);
}
