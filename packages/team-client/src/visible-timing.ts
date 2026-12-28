import type { VisibleTiming } from "@pokebots/contracts/ipc";

/** The samples that a device keeps. Older ones go first. */
const KEPT_TIMINGS = 200;
/** The sends that a device follows at the same time. */
const OPEN_SENDS = 8;
/** A wait that no person sees the end of, such as a chat that a channel then covers. */
const ACTION_TIMEOUT_MS = 60_000;

/**
 * The id that joins the timings of one send on two devices: a short hash of the random
 * `clientMessageId`, which the host already gets. So no wire field is new, and the log has no message id.
 */
export function sendActionId(clientMessageId: string): string {
  // FNV-1a, 32 bits.
  let hash = 0x811c9dc5;
  for (let index = 0; index < clientMessageId.length; index += 1)
    hash = Math.imul(hash ^ clientMessageId.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** One log line. It has fixed names, milliseconds and the action id only. */
export function formatVisibleTiming(timing: VisibleTiming): string {
  const stages = Object.entries(timing.stagesMs).map(([stage, ms]) => `${stage}=${ms}ms`);
  return [
    timing.kind,
    timing.action,
    timing.outcome,
    ...(timing.cache ? [`cache=${timing.cache}`] : []),
    ...stages,
  ].join(" ");
}

type Stage = keyof VisibleTiming["stagesMs"];

interface PendingAction {
  timing: VisibleTiming;
  /** Kept in memory only. */
  chat: string;
  startedAt: number;
}

interface PendingSend extends PendingAction {
  clientMessageId: string;
  turnId: string | null;
  answerIds: Set<string>;
}

export interface VisibleTimingOptions {
  /** The monotonic clock of this device. */
  now?: () => number;
  /** True while no person can see the app. */
  hidden: () => boolean;
  report: (timing: VisibleTiming) => void;
}

/**
 * Follows what a person waits for on this device: the open of a chat, and each send. The caller says when
 * a frame showed something; this keeps the times, and marks a wait that nobody finished as not measured.
 */
export function createVisibleTimings(options: VisibleTimingOptions) {
  const now = options.now ?? (() => performance.now());
  const kept: VisibleTiming[] = [];
  let open: PendingAction | null = null;
  const sends = new Map<string, PendingSend>();

  function mark(action: PendingAction, stage: Stage): void {
    action.timing.stagesMs[stage] ??= Math.max(0, Math.round(now() - action.startedAt));
  }

  function finish(action: PendingAction, outcome: VisibleTiming["outcome"]): void {
    if (action === open) open = null;
    else if ("clientMessageId" in action && typeof action.clientMessageId === "string")
      sends.delete(action.clientMessageId);
    const timing = { ...action.timing, outcome };
    kept.push(timing);
    if (kept.length > KEPT_TIMINGS) kept.shift();
    options.report(timing);
  }

  function expire(): void {
    for (const action of [open, ...sends.values()])
      if (action && now() - action.startedAt > ACTION_TIMEOUT_MS) finish(action, "timeout");
  }

  function endOpenWhenShown(): void {
    if (open?.timing.stagesMs.readable !== undefined && open.timing.stagesMs.fresh !== undefined) finish(open, "done");
  }

  const openOf = (chat: string) => (open?.chat === chat ? open : null);

  return {
    /** The person asked for a chat. An open that did not finish, and the sends of another chat, end here. */
    openStarted(chat: string, startedAt = now()): void {
      expire();
      if (open) finish(open, "superseded");
      for (const send of sends.values()) if (send.chat !== chat) finish(send, "superseded");
      open = {
        chat,
        startedAt,
        timing: {
          kind: "chat-open",
          action: Math.floor(Math.random() * 0x1_0000_0000)
            .toString(16)
            .padStart(8, "0"),
          outcome: "done",
          stagesMs: {},
        },
      };
      if (options.hidden()) finish(open, "hidden");
    },
    /** Null when the last open was of another chat, or ended. */
    openStartedAt: (chat: string): number | null => openOf(chat)?.startedAt ?? null,
    /** The first answer counts: a copy that comes later was not there at the click. */
    openCache(chat: string, cache: "hit" | "miss"): void {
      const action = openOf(chat);
      if (action) action.timing.cache ??= cache;
    },
    /** A finished frame showed messages of the chat. `fresh`: the current data of the server was in place. */
    openShown(chat: string, fresh: boolean): void {
      const action = openOf(chat);
      if (!action) return;
      mark(action, "readable");
      if (fresh) mark(action, "fresh");
      endOpenWhenShown();
    },
    /** The server has no message in this chat, so there is nothing to read. */
    openEmpty(chat: string): void {
      const action = openOf(chat);
      if (action) finish(action, "empty");
    },
    openFailed(chat: string): void {
      const action = openOf(chat);
      if (action) finish(action, "failed");
    },

    sendStarted(chat: string, clientMessageId: string): void {
      expire();
      if (sends.has(clientMessageId)) return;
      const oldest = sends.size >= OPEN_SENDS ? sends.values().next().value : undefined;
      if (oldest) finish(oldest, "timeout");
      const send: PendingSend = {
        chat,
        clientMessageId,
        startedAt: now(),
        turnId: null,
        answerIds: new Set(),
        timing: { kind: "send", action: sendActionId(clientMessageId), outcome: "done", stagesMs: {} },
      };
      sends.set(clientMessageId, send);
      if (options.hidden()) finish(send, "hidden");
    },
    sendPendingShown(clientMessageId: string): void {
      const send = sends.get(clientMessageId);
      if (send) mark(send, "pending");
    },
    sendReceipt(clientMessageId: string): void {
      const send = sends.get(clientMessageId);
      if (send) mark(send, "receipt");
    },
    sendFailed(clientMessageId: string): void {
      const send = sends.get(clientMessageId);
      if (send) finish(send, "failed");
    },
    /** The next turn of a chat takes its oldest send. A send into a turn that already runs gets no turn. */
    turnStarted(chat: string, turnId: string): void {
      for (const send of sends.values()) if (send.turnId === turnId) return;
      for (const send of sends.values())
        if (send.chat === chat && send.turnId === null) {
          send.turnId = turnId;
          return;
        }
    },
    /** Text of an answer came. Returns true for the first text of a message that a send waits for. */
    textReceived(turnId: string, messageId: string): boolean {
      for (const send of sends.values()) {
        if (send.turnId !== turnId) continue;
        mark(send, "firstText");
        const first = !send.answerIds.has(messageId);
        send.answerIds.add(messageId);
        return first;
      }
      return false;
    },
    /** A turn that ends with no text on its way, such as one with only a reaction, has no answer to show. */
    turnCompleted(turnId: string): void {
      for (const send of sends.values())
        if (send.turnId === turnId && send.timing.stagesMs.firstText === undefined) finish(send, "no-text");
    },
    answerShown(clientMessageId: string): void {
      const send = sends.get(clientMessageId);
      if (!send) return;
      mark(send, "answer");
      finish(send, "done");
    },

    /** The app went to the background: no frame can show the end of these waits. */
    appHidden(): void {
      for (const action of [open, ...sends.values()]) if (action) finish(action, "hidden");
    },
    /** What the caller must look for in the next frames. Empty when nobody waits. */
    waiting() {
      expire();
      return {
        open: open?.chat ?? null,
        pending: [...sends.values()].filter((send) => send.timing.stagesMs.pending === undefined),
        answers: [...sends.values()].filter((send) => send.answerIds.size > 0),
      };
    },
    kept: (): readonly VisibleTiming[] => kept,
  };
}

/** Each kept wait as a line, and one line for each kind with the 50th and 95th percentile of the measured ones. */
export function visibleTimingLines(timings: readonly VisibleTiming[]): string[] {
  const lines = timings.map(formatVisibleTiming);
  for (const [kind, stage] of [
    ["chat-open", "readable"],
    ["chat-open", "fresh"],
    ["send", "pending"],
    ["send", "receipt"],
    ["send", "answer"],
  ] as const) {
    const values = timings
      .filter((timing) => timing.kind === kind && timing.outcome === "done")
      .flatMap((timing) => timing.stagesMs[stage] ?? [])
      .sort((a, b) => a - b);
    if (values.length === 0) continue;
    const at = (share: number) => values[Math.max(0, Math.ceil(values.length * share) - 1)];
    lines.push(`${kind} ${stage}: count=${values.length} p50=${at(0.5)}ms p95=${at(0.95)}ms`);
  }
  return lines;
}
