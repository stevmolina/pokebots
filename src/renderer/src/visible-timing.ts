import { RENDERER_TIMING_LIMITS, type VisibleTiming } from "@pokebots/contracts/ipc";
import { createVisibleTimings, visibleTimingLines } from "@pokebots/team-client/visible-timing";

/** The frames that look for text after the last change that can show it. No frame runs without a wait. */
const FRAMES_AFTER_CHANGE = 60;
/** The natural style shows an answer after its end, when the page of the server came. A slow link takes seconds. */
const FRAMES_AFTER_TURN = 600;

/** The waits that main did not get yet. The web client has no main, so there it only holds the newest ones. */
let unsent: VisibleTiming[] = [];
/** The messages of the opened chat that this window has, and whether they are the current ones of the server. */
let content: { chat: string; ids: ReadonlySet<string>; fresh: boolean } | null = null;
let framesLeft = 0;
let watching = false;

const timings = createVisibleTimings({
  hidden: () => document.visibilityState === "hidden",
  report: (timing) => {
    unsent.push(timing);
    unsent = unsent.slice(-RENDERER_TIMING_LIMITS.visibleTimings);
  },
});

/** Whether a person can read one of these rows: in the visible part of the chat, with no loading screen over it. */
function readable(wanted: (id: string) => boolean): boolean {
  if (document.querySelector(".app-loading")) return false;
  for (const row of document.querySelectorAll(".conversation-scroll [data-chat-search-message]")) {
    if (!wanted(row.getAttribute("data-chat-search-message") ?? "") || !row.textContent?.trim()) continue;
    const area = row.closest(".conversation-scroll")?.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (!area || box.height === 0 || box.bottom <= area.top || box.top >= area.bottom) continue;
    if (row.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
  }
  return false;
}

/** Runs before the browser draws a frame, and notes what that frame shows after the browser finished it. */
function frame(): void {
  const { open, pending, answers } = timings.waiting();
  const shown = open !== null && content?.chat === open ? content : null;
  const waits = shown !== null || pending.length + answers.length > 0;
  if (!waits || (framesLeft <= 0 && !shown)) {
    framesLeft = 0;
    watching = false;
    return;
  }
  framesLeft -= 1;
  const openReadable = shown !== null && readable((id) => shown.ids.has(id));
  // The id of a pending row is a prefix and the id of its send.
  const pendingShown = pending.filter((send) => readable((id) => id.endsWith(send.clientMessageId)));
  const answersShown = answers.filter((send) => readable((id) => send.answerIds.has(id)));
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    if (openReadable && shown) {
      timings.openShown(shown.chat, shown.fresh);
      // Only the page of the server can bring the next stage, so no frame needs to look until it comes.
      if (content === shown) content = null;
    }
    for (const send of pendingShown) timings.sendPendingShown(send.clientMessageId);
    for (const send of answersShown) timings.answerShown(send.clientMessageId);
    requestAnimationFrame(frame);
  };
  channel.port2.postMessage(null);
}

function watchFrames(frames = FRAMES_AFTER_CHANGE): void {
  framesLeft = Math.max(framesLeft, frames);
  if (watching || document.visibilityState === "hidden") return;
  watching = true;
  requestAnimationFrame(frame);
}

if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    timings.appHidden();
    // A hidden page gets no frames, so the next wait starts them again.
    watching = false;
  });

/** The user asked for the chat of this agent. */
export function noteChatOpen(agentId: string): void {
  content = null;
  timings.openStarted(agentId);
}

/**
 * This window has these messages of the chat now: a kept copy, or with `fresh` the current page of the
 * server. Messages that come before the server answers and were not here at the click are a cache miss.
 */
export function noteChatContent(
  agentId: string,
  messages: readonly { id: string }[],
  source: "kept" | "early" | "fresh",
): void {
  if (timings.openStartedAt(agentId) === null) return;
  timings.openCache(agentId, source === "kept" ? "hit" : "miss");
  if (messages.length === 0) {
    if (source === "fresh") timings.openEmpty(agentId);
    return;
  }
  content = { chat: agentId, ids: new Set(messages.map((message) => message.id)), fresh: source === "fresh" };
  watchFrames();
}

export const noteChatOpenFailed = (agentId: string): void => timings.openFailed(agentId);

/** The user sent a message to the chat of this agent. The chat shows it as pending. */
export function noteSend(agentId: string, clientMessageId: string): void {
  timings.sendStarted(agentId, clientMessageId);
  watchFrames();
}

export const noteSendReceipt = (clientMessageId: string): void => timings.sendReceipt(clientMessageId);
export const noteSendFailed = (clientMessageId: string): void => timings.sendFailed(clientMessageId);

/** The events of agent chats, as this window gets them. */
export function noteAgentEvent(event: { type: string; agentId?: string; turnId?: string; messageId?: string }): void {
  const { type, agentId, turnId, messageId } = event;
  if (turnId === undefined || agentId === undefined) return;
  if (type === "turn-started") timings.turnStarted(agentId, turnId);
  else if (type === "conversation-delta" && messageId !== undefined) {
    timings.textReceived(turnId, messageId);
    if (timings.waiting().answers.length > 0) watchFrames();
  } else if (type === "turn-completed") {
    timings.turnCompleted(turnId);
    if (timings.waiting().answers.length > 0) watchFrames(FRAMES_AFTER_TURN);
  }
}

/** Takes the waits since the last call, for the log of main. */
export function takeVisibleTimings(): VisibleTiming[] {
  const taken = unsent;
  unsent = [];
  return taken;
}

/** The kept waits as text lines, for the connection log that a person can copy in the web client. */
export const visibleTimingLog = (): string[] => visibleTimingLines(timings.kept());
