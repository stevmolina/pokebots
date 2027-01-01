import {
  type AgentEvent,
  type AgentSummary,
  type AgentTurnCompletedEvent,
  CHANNEL_CHATS_CAPABILITY,
  type ChannelSummary,
  type ConversationMessage,
  type DirectMessage,
  latestTurnAnswer,
  type ServerNotificationLevel,
} from "@pokebots/contracts/ipc";
import type { LiveActivityRelayPush } from "@pokebots/contracts/live-activity-relay";
import {
  type AndroidNotificationRelayPush,
  NOTIFICATION_SEALED_LIMIT,
  type NotificationRelayPush,
  type NotificationSound,
  WEB_NOTIFICATION_TTL_LIMIT,
  type WebNotificationRelayPush,
} from "@pokebots/contracts/notification-relay";
import {
  MOBILE_MESSAGE_ALERTS_CAPABILITY,
  TEAM_CHANNEL_ATTENTION_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { PUSH_NOTIFICATION_DIRECT_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-direct-v1";
import { PUSH_NOTIFICATION_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-threads-v1";
import type { PushNotificationSound } from "@pokebots/contracts/team-protocol/push-notifications-v1";
import type { WebPushNotificationRegistration } from "@pokebots/contracts/team-protocol/push-notifications-web-v1";
import { type WebPushPayload, webPushOpenPath } from "@pokebots/contracts/web-push";
import { resolveLocale, translateFor } from "@pokebots/i18n";
import { redactText, toLogValue } from "@pokebots/logging";
import {
  type AgentNotificationChannel,
  agentEventCanNotify,
  agentEventRequestThread,
  agentNotificationLevel,
  notificationForAgentEvent,
  teammateTurnCompleted,
} from "@pokebots/team-client/agent-notifications";
import { channelReplyNotifications, newChannelReplies } from "@pokebots/team-client/channel-notifications";
import {
  decodeLiveActivityBytes,
  LIVE_ACTIVITY_NONCE_BYTES,
  LIVE_ACTIVITY_SECRET_BYTES,
} from "@pokebots/team-client/live-activity-seal";
import {
  type PushNotificationContent,
  type PushNotificationKeys,
  type PushNotificationKind,
  pushNotificationKeys,
  sealPushNotification,
} from "@pokebots/team-client/push-notification-seal";
import { Effect, Exit, Fiber, Result, Schema, Scope } from "effect";
import { isNoUpdateAnswer } from "../backend/agent/routine-quiet-runs";
import type { AgentService } from "../backend/agent-service";
import type { PushNotificationStore, PushTarget, StoredPushRegistration } from "./push-notification-store";
import { agentEventThread } from "./shared-room-events";
import type { TeamApiAgents } from "./team-api/dependencies";
import { markerExclusionsForCapabilities } from "./team-api/request-helpers";
import { decodeWebPushKeys, encryptWebPush } from "./web-push-encryption";

/** The answer of a turn is among the last messages of the conversation. */
const ANSWER_PAGE_SIZE = 20;
/** Recent desktop activity suppresses browser push only. */
export const DESKTOP_USE_MS = 30 * 1000;
/** Keep a bounded list while a browser tab appears visible. */
const HELD_EVENT_MS = 5 * 60 * 1000;
const HELD_EVENT_LIMIT = 20;
const HELD_FLUSH_DELAY_MS = 3_000;
/** A notification that the account service, Apple or Google did not take is sent again after these times. */
const RESEND_DELAYS_MS = [10_000, 60_000] as const;

/** One notification for the relay route of its platform. */
export type NotificationRelayRequest =
  | { platform: "ios"; push: NotificationRelayPush }
  | { platform: "android"; push: AndroidNotificationRelayPush }
  | { platform: "web"; push: WebNotificationRelayPush };

type PushNotificationAgents = Pick<
  TeamApiAgents,
  "on" | "off" | "listAgents" | "readConversationPageFor" | "getRuntimeSnapshot" | "listConversationReads"
> &
  Pick<AgentService, "readTask">;

interface PushNotificationOptions {
  /** Channels the member can read, with that member's unread counts. */
  listChannels?(memberId: string): readonly ChannelSummary[];
  agents: PushNotificationAgents;
  store: Pick<PushNotificationStore, "list" | "replace">;
  /** Sends one notification through the account service. `gone` means the phone gets no more. */
  send(request: NotificationRelayRequest): Effect.Effect<"sent" | "gone", PushNotificationSendFailure>;
  /** The agents that the member's phone with this protocol and these capabilities cannot see. */
  hiddenAgentIds(protocol: number, capabilities: ReadonlySet<string>, memberId: string): ReadonlySet<string>;
  /** Whether the member is still a member and not disabled. A removed member gets no more notifications. */
  memberActive(memberId: string): boolean;
  /** The last send, answer or typing of the member in a session other than this phone, or `null`. */
  lastUseElsewhere(memberId: string, sessionId: string): number | null;
  /** How long after the last use of the member elsewhere the browser notifies. `DESKTOP_USE_MS` when not set. */
  awayAfterMs?: number;
  /**
   * The levels that the member chose on this server for all of their devices
   * (`agent-notification-levels-v1`). The server level replaces the level of the phone's registration,
   * and the level of an agent replaces the server level for the events of that agent.
   */
  memberLevels?(memberId: string): {
    server: ServerNotificationLevel | null;
    agents: ReadonlyMap<string, ServerNotificationLevel>;
  };
  /**
   * Whether the member is at the computer of this host, where the desktop app shows the event. For a
   * side thread turn that is not a routine's, `event` is the `thread-turn-completed` event, as the
   * desktop gets it.
   */
  atHostComputer(memberId: string, event: AgentEvent): boolean;
  /**
   * Whether the session's phone shows a Live Activity of this host that shows this event, in place of
   * a notification. With `alert`, the activity lights up the screen and plays the sound.
   * `startedAt` is the start of the activity that the phone gives, in milliseconds, or `null`.
   */
  liveActivityShows(
    sessionId: string,
    subject: PushNotificationSubject,
    alert: LiveActivityRelayPush["alert"],
    startedAt: number | null,
  ): boolean;
  /** The channel whose execution thread `threadId` is, or `null` for an agent's own thread. */
  channelForThread?(threadId: string): AgentNotificationChannel | null;
  /** Whether the member must not hear about this thread: it works in a shared room of another person. */
  hiddenThread?(memberId: string, threadId: string): boolean;
  /**
   * How far the recipient has read the conversation with the sender, or 0 when nothing is read.
   * A throw means the host cannot know, and the alert still goes out.
   */
  directReadThrough?(recipientMemberId: string, senderMemberId: string): number;
  /** The name the recipient sees for the sender, or null when the host cannot name them. */
  memberLabel?(memberId: string): string | null;
  randomBytes(size: number): Uint8Array;
  now?: () => number;
  logger?: { warn(message: string, ...values: unknown[]): void };
}

/** What the phone of a member can see. */
interface PushNotificationViewer {
  memberId: string;
  protocol: number;
  capabilities: ReadonlySet<string>;
}

/** The agent and the kind of an event that can notify. */
export interface PushNotificationSubject {
  agentId: string;
  kind: PushNotificationKind;
  /**
   * `true` for the end of a turn in a side thread. The Live Activity shows the replies and the failed
   * turn of the agent's own chat only, so it does not show this event.
   */
  sideThread?: boolean;
}

interface HeldEvent {
  event: AgentEvent;
  at: number;
}

interface Registration {
  stored: StoredPushRegistration;
  capabilities: ReadonlySet<string>;
  /** The sealing keys of a phone. A web client has none: its notification is encrypted for the subscription. */
  keys: PushNotificationKeys | null;
  /** `false` after the connection of the session closed, as when iOS suspends the app. */
  connected: boolean;
  /** Events that came while the browser tab was visible, oldest first. */
  held: HeldEvent[];
  flushTimer: ReturnType<typeof setTimeout> | null;
}

/** One channel reply already decided, waiting to be sealed and sent. */
interface QueuedChannelReply {
  registration: Registration;
  content: PushNotificationContent;
  shortBody: string;
  channelId: string;
}

/**
 * Sends a notification to each registered iPhone, iPad, Android phone or web client of a member when
 * an agent that the member can see finishes, fails, cannot start a message, or waits for input, an
 * approval or a browser step. A phone that is on screen gets the same alert as one that is away, and
 * so does a phone while the member uses a Mac or another device.
 * It decides as the desktop does (`notificationForAgentEvent`): the member's level, the agent's own
 * switch, and no notification for a quiet routine run. A reply in the agent's own chat that the
 * member has already read sends nothing. No answer goes while an iPhone shows the Live Activity of
 * that same event. The agent name and the text are sealed for the phone, so the account service,
 * Apple and Google see the token, the time, and sealed bytes only. For a web client they are
 * encrypted for its push subscription (RFC 8291), so the account service and the push service see
 * the endpoint, the time, and encrypted bytes only.
 *
 * A settled agent reply in a channel notifies the same phones. The channel service consumes the
 * turn, so the host reads the channel list on `channels-changed` and sends when that reply is new.
 * The sealed thread is the channel thread of the replying agent, so a tap opens the channel.
 *
 * The end of a turn in a side thread notifies too, and the notification names that thread, so a tap
 * opens it. A routine thread notifies each phone, as a routine run in the agent's chat did. Another
 * side thread notifies only a phone that can open it (`push-notification-threads-v1`) and that did not
 * turn these notifications off.
 *
 * The phones are kept in a file, so they get notifications after this computer restarts, also when
 * they do not connect again. The account service sends nothing for a session that has ended.
 *
 * A direct message alerts only the recipient's phones that advertise `push-notification-direct-v1`.
 * The sender and other members get none. The seal names the sender and leaves the agent empty, so a
 * tap does not open an agent. A mute, a level of nothing, and a message the recipient already read
 * send nothing. The side-thread choice and the Live Activity do not apply.
 */
export class PushNotificationService {
  readonly #options: PushNotificationOptions;
  readonly #now: () => number;
  readonly #registrations = new Map<string, Registration>();
  /** The last input on the computer of each desktop session (`computer-activity-v1`). Older entries go. */
  readonly #computerInput = new Map<string, { memberId: string; at: number }>();
  readonly #awayAfterMs: number;
  readonly #channelBaselines = new Map<string, readonly ChannelSummary[]>();
  /** Direct messages already alerted in this process, so a republish does not alert twice. */
  readonly #directNotified = new Set<string>();
  readonly #listener = (event: AgentEvent) => {
    if (event.type === "channels-changed") {
      Effect.runFork(this.#deliverChannelReplies().pipe(Effect.forkIn(this.#scope, { startImmediately: true })));
      return;
    }
    this.#releaseAnswered(event);
    Effect.runFork(this.#deliver(event).pipe(Effect.forkIn(this.#scope, { startImmediately: true })));
  };
  #scope = Scope.makeUnsafe();
  #listening = false;
  /** Between `start` and `dispose`. A request that comes later must not save a list without the other phones. */
  #running = false;
  /** Saves finish before `dispose` returns, so the file has the last list. */
  readonly #saves = new Set<Fiber.Fiber<void>>();

  constructor(options: PushNotificationOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#awayAfterMs = options.awayAfterMs ?? DESKTOP_USE_MS;
  }

  /**
   * The desktop app of a session says that its computer had input `idleSeconds` ago. Answers whether
   * a phone of the member gets notifications from this host, so the app knows whether to tell more.
   */
  computerInput(sessionId: string, memberId: string, idleSeconds: number): boolean {
    const now = this.#now();
    for (const [other, input] of this.#computerInput) {
      if (now - input.at >= this.#awayAfterMs) this.#computerInput.delete(other);
    }
    const at = now - idleSeconds * 1_000;
    if (now - at < this.#awayAfterMs) this.#computerInput.set(sessionId, { memberId, at });
    else this.#computerInput.delete(sessionId);
    return [...this.#registrations.values()].some((registration) => registration.stored.memberId === memberId);
  }

  /** The last use of the member in a session other than `sessionId`: a send, an answer, typing or computer input. */
  #lastUseElsewhere(memberId: string, sessionId: string): number | null {
    let last = this.#options.lastUseElsewhere(memberId, sessionId);
    for (const [other, input] of this.#computerInput) {
      if (other !== sessionId && input.memberId === memberId && (last === null || input.at > last)) last = input.at;
    }
    return last;
  }

  /** Reads the saved phones when the host starts. They count as away until they connect again. */
  start(): void {
    this.#running = true;
    for (const stored of this.#options.store.list()) {
      if (!this.#registrations.has(stored.sessionId)) this.#add(stored, false);
    }
    this.#listen();
  }

  register(sessionId: string, viewer: PushNotificationViewer, target: PushTarget): void {
    // The phone registers again when it connects to the next runtime.
    if (!this.#running) return;
    const { memberId, protocol, capabilities } = viewer;
    const previous = this.#registrations.get(sessionId);
    // The request came over the connection of this session, so it is open.
    // The frozen registration does not carry the thread choice, so a phone that registers again keeps it.
    const threadReplies = previous?.stored.threadReplies;
    const threadChoice = threadReplies === undefined ? {} : { threadReplies };
    const stored = { sessionId, memberId, protocol, capabilities: [...capabilities], ...threadChoice, ...target };
    if (!this.#add(stored, true, previous)) throw new Error("The notification secret is not valid.");
    const registration = this.#registrations.get(sessionId);
    // The app on screen showed the kept events. A phone that goes away gets those it did not see.
    if (registration && target.value.away) this.#scheduleFlush(registration);
    else if (registration) this.#dropHeld(registration);
    // A phone that signs in again gets a new session. The old one would notify it a second time. A web
    // client gets a new session after a sign-in too, and after it opens another server in the same tab.
    const device = deviceAddress(stored);
    for (const [other, registration] of this.#registrations) {
      if (other !== sessionId && device !== null && deviceAddress(registration.stored) === device) {
        this.#registrations.delete(other);
      }
    }
    this.#listen();
    this.#save();
  }

  /**
   * The phone of the session says whether it takes a notification for the end of a turn in a side
   * thread (`push-notification-threads-v1`). The choice stays with the registration of the session. A
   * session without a registration has nothing to keep.
   */
  setThreadReplies(sessionId: string, replies: boolean): void {
    const registration = this.#registrations.get(sessionId);
    if (!this.#running || !registration) return;
    if (registration.stored.threadReplies === replies) return;
    registration.stored = { ...registration.stored, threadReplies: replies };
    this.#save();
  }

  /**
   * Alerts the recipient's phones about one direct message. A failure here does not change the
   * answer of the message. The sender and other members are not alerted.
   */
  notifyDirectMessage(message: DirectMessage): void {
    try {
      if (!this.#running) return;
      if (message.senderMemberId === message.recipientMemberId) return;
      if (!message.text.trim()) return;
      const key = `${message.recipientMemberId}:${message.id}`;
      if (!this.#rememberDirect(key)) return;
      Effect.runFork(
        this.#deliverDirect(message).pipe(
          Effect.catch(() => Effect.void),
          Effect.forkIn(this.#scope, { startImmediately: true }),
        ),
      );
    } catch (error) {
      this.#options.logger?.warn("Direct message notification was not sent:", toLogValue(error));
    }
  }

  /** The connection of the session closed. The phone can still come back on the same session. */
  disconnected(sessionId: string): void {
    const registration = this.#registrations.get(sessionId);
    if (!registration) return;
    registration.connected = false;
    this.#scheduleFlush(registration);
  }

  /** The path of the session came back, as when the phone app runs again. The app shows events itself. */
  reconnected(sessionId: string): void {
    const registration = this.#registrations.get(sessionId);
    if (!registration) return;
    registration.connected = true;
    if (!registration.stored.value.away) this.#dropHeld(registration);
  }

  /** The phone turned notifications off, signed out, or the session ended. */
  remove(sessionId: string): void {
    this.#computerInput.delete(sessionId);
    const registration = this.#registrations.get(sessionId);
    if (!this.#running || !registration) return;
    this.#dropHeld(registration);
    this.#registrations.delete(sessionId);
    const memberId = registration.stored.memberId;
    if (
      ![...this.#registrations.values()].some(
        (item) => item.stored.memberId === memberId && item.stored.platform !== "web",
      )
    ) {
      this.#channelBaselines.delete(memberId);
    }
    this.#save();
  }

  /** The saved phones stay in the file for the next start. */
  readonly dispose = Effect.fn("PushNotifications.dispose")(function* (this: PushNotificationService) {
    this.#running = false;
    if (this.#listening) this.#options.agents.off("event", this.#listener);
    this.#listening = false;
    for (const registration of this.#registrations.values()) this.#dropHeld(registration);
    this.#registrations.clear();
    this.#channelBaselines.clear();
    this.#computerInput.clear();
    this.#directNotified.clear();
    yield* Fiber.awaitAll([...this.#saves]);
    yield* Scope.close(this.#scope, Exit.void);
    this.#scope = Scope.makeUnsafe();
  }, Effect.uninterruptible);

  #add(stored: StoredPushRegistration, connected: boolean, previous?: Registration): boolean {
    let keys: PushNotificationKeys | null = null;
    if (stored.platform === "web") {
      if (!decodeWebPushKeys(stored.value)) return false;
    } else {
      const secret = decodeLiveActivityBytes(stored.value.secret);
      if (secret?.length !== LIVE_ACTIVITY_SECRET_BYTES) return false;
      keys = pushNotificationKeys(secret);
    }
    if (
      stored.platform !== "web" &&
      stored.capabilities.includes(MOBILE_MESSAGE_ALERTS_CAPABILITY) &&
      !this.#channelBaselines.has(stored.memberId) &&
      this.#options.listChannels
    ) {
      try {
        this.#channelBaselines.set(stored.memberId, this.#options.listChannels(stored.memberId).slice());
      } catch {
        // If the host is still starting, the first available list establishes the baseline.
      }
    }
    if (previous) this.#clearFlush(previous);
    this.#registrations.set(stored.sessionId, {
      stored,
      capabilities: new Set(stored.capabilities),
      keys,
      connected,
      held: previous?.held ?? [],
      flushTimer: null,
    });
    return true;
  }

  /**
   * Send to every eligible phone. A held browser event targets only its original registration.
   */
  #deliver = Effect.fn("PushNotifications.deliver")(function* (
    this: PushNotificationService,
    received: AgentEvent,
    only?: Registration,
  ) {
    // Work between agents stays in the chat and does not call the user, as on desktop.
    if (teammateTurnCompleted(received)) return;
    // A side thread's turn notifies as a turn of the chat does. Its answer is in that thread.
    const thread = received.type === "thread-turn-completed" ? received : null;
    const event = thread ? thread.turn : received;
    const subject = eventSubject(event, thread !== null);
    if (!subject) return;
    const now = this.#now();
    // The desktop notifies about a routine thread turn as about a turn of the chat. It does not notify
    // about the turn of another side thread.
    const desktopNotifies = !thread || thread.routine;
    const targets = (only ? [only] : [...this.#registrations.values()]).filter((registration) => {
      const { value, memberId, protocol, sessionId } = registration.stored;
      // A routine run notified from the agent's chat before each routine had a thread, so each phone
      // still gets it. A phone gets the turns of the other side threads only when a tap can open the
      // thread, and while the member did not turn them off on that phone. Such a turn is not kept
      // either: it would take the place of an event that the phone can get.
      if (
        thread &&
        !thread.routine &&
        (!registration.capabilities.has(PUSH_NOTIFICATION_THREADS_CAPABILITY) ||
          registration.stored.threadReplies === false)
      )
        return false;
      // While the app is on screen, it shows the event itself.
      if (
        (registration.stored.platform === "web" || !registration.capabilities.has(MOBILE_MESSAGE_ALERTS_CAPABILITY)) &&
        !value.away &&
        registration.connected
      ) {
        if (!only) this.#hold(registration, received, now);
        return false;
      }
      if (value.mutedUntil !== null && value.mutedUntil * 1_000 > now) return false;
      if (!this.#options.memberActive(memberId)) {
        this.remove(sessionId);
        return false;
      }
      if (this.#options.hiddenAgentIds(protocol, registration.capabilities, memberId).has(subject.agentId))
        return false;
      const threadId = agentEventThread(received);
      if (threadId !== null && this.#options.hiddenThread?.(memberId, threadId)) return false;
      if (registration.stored.platform !== "web") return true;
      // A member at a desktop app sees the event there, and browser push would only repeat it. No desktop
      // notifies about a side thread turn that is not a routine's. So for it, input on the computer in
      // another app does not count: only the use of Pokebots does, and the host computer gets the
      // event as its desktop gets it, which shows it only in a window with focus.
      const used = desktopNotifies
        ? this.#lastUseElsewhere(memberId, sessionId)
        : this.#options.lastUseElsewhere(memberId, sessionId);
      return !(
        (used !== null && now - used < this.#awayAfterMs) ||
        this.#options.atHostComputer(memberId, desktopNotifies ? event : received)
      );
    });
    if (!targets.length) return;
    const agents = this.#options.agents.listAgents();
    // An agent that the user hid notifies only when it waits for the user, as on desktop.
    const userHidden = agents.some((agent) => agent.id === subject.agentId && agent.hiddenAt !== undefined);
    // A prompt, an approval or a takeover on a channel thread names the channel, as on desktop.
    const requestThread = agentEventRequestThread(event);
    const channel = requestThread ? (this.#options.channelForThread?.(requestThread) ?? null) : null;
    let answer: string | null | undefined;
    for (const registration of targets) {
      const { stored } = registration;
      const { value, memberId, sessionId } = stored;
      const translate = translateFor(resolveLocale("system", value.locale));
      const chosen = this.#options.memberLevels?.(memberId);
      const level = agentNotificationLevel(
        chosen?.server ?? value.level,
        chosen?.agents ?? null,
        subject.agentId,
        userHidden,
      );
      // A phone from before channel-attention-v1 has no channel view, so its title names the agent only.
      const eventChannel = registration.capabilities.has(TEAM_CHANNEL_ATTENTION_CAPABILITY) ? channel : null;
      // The fixed text, as the desktop shows it without a preview.
      const fixed = notificationForAgentEvent(event, agents, translate, level, null, eventChannel);
      if (!fixed) continue;
      if (stored.platform !== "web" && this.#ownChatReplyRead(event, registration, agents)) continue;
      // The Live Activity of an iPhone shows the event, and a notification would repeat it. With a
      // sound, the activity also lights up the screen and plays it; without one, it updates silently.
      // A message that did not start has no turn, so the activity does not show it.
      if (stored.platform === undefined) {
        const sound = soundOf(stored.value);
        const startedAt =
          stored.value.liveActivityStartedAt === null ? null : stored.value.liveActivityStartedAt * 1_000;
        if (
          event.type !== "error" &&
          this.#options.liveActivityShows(sessionId, subject, sound ? { sound } : null, startedAt)
        )
          continue;
        // An iPhone with notifications off registers for the sound of the Live Activity only.
        if (stored.value.token === null) continue;
      }
      if (value.preview && subject.kind === "reply" && event.type === "turn-completed" && answer === undefined) {
        answer = yield* this.#answer(event, memberId, agents, thread?.taskId ?? null);
      }
      // The desktop builds the same preview: the answer, the question, or the action to approve,
      // with its secrets redacted.
      const notice = value.preview
        ? (notificationForAgentEvent(
            event,
            agents,
            translate,
            level,
            { reply: answer ?? null, redact: redactText },
            eventChannel,
          ) ?? fixed)
        : fixed;
      const content: PushNotificationContent = {
        serverId: value.serverId,
        agentId: notice.agentId,
        threadId: notice.threadId,
        kind: subject.kind,
        title: notice.title,
        body: notice.body,
      };
      // A failed send waits before it goes again, so each send has its own fiber: the other phones
      // do not wait for it.
      yield* this.#send(registration, content, fixed.body, notice.channelId ?? null).pipe(
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
    }
  });

  /** The answer of a turn in the agent's own chat or in a side thread, or `null` when it has none. */
  #answer = Effect.fn("PushNotifications.answer")(function* (
    this: PushNotificationService,
    event: AgentTurnCompletedEvent,
    memberId: string,
    agents: readonly AgentSummary[],
    taskId: string | null,
  ) {
    let messages: ConversationMessage[] | null = null;
    if (taskId) {
      messages = yield* Effect.try(() => this.#options.agents.readTask(event.agentId, taskId).messages).pipe(
        // The thread was deleted after the turn, as when its routine was deleted.
        Effect.catch(() => Effect.succeed(null)),
      );
    } else if (agents.find((agent) => agent.id === event.agentId)?.threadId === event.threadId) {
      const page = yield* this.#options.agents
        .readConversationPageFor(event.agentId, memberId, undefined, ANSWER_PAGE_SIZE)
        .pipe(Effect.catch(() => Effect.succeed(null)));
      messages = page?.messages ?? null;
    }
    const text = messages ? latestTurnAnswer(messages, event.turnId)?.text : undefined;
    // A routine Test run shows the no-update marker in the chat, but it is not news.
    return text && !isNoUpdateAnswer(text) ? text : null;
  });

  /** One sealed alert for each of the recipient's phones that can open a direct message. */
  #deliverDirect = Effect.fn("PushNotifications.direct")(function* (
    this: PushNotificationService,
    message: DirectMessage,
  ) {
    const now = this.#now();
    let readThrough = 0;
    let readKnown = true;
    try {
      readThrough = this.#options.directReadThrough?.(message.recipientMemberId, message.senderMemberId) ?? 0;
    } catch {
      readKnown = false;
    }
    // A read of 0 means nothing is read. A sequence of 0 is not a read cursor.
    if (readKnown && message.sequence > 0 && readThrough >= message.sequence) return;
    const targets = [...this.#registrations.values()].filter((registration) => {
      const { stored } = registration;
      if (stored.memberId !== message.recipientMemberId) return false;
      // A disabled or removed member loses every phone, including one that is muted or cannot open
      // this alert. Otherwise that phone would still hear about an agent.
      if (!this.#options.memberActive(stored.memberId)) {
        this.remove(stored.sessionId);
        return false;
      }
      if (stored.platform === "web" || !registration.capabilities.has(PUSH_NOTIFICATION_DIRECT_CAPABILITY))
        return false;
      if (stored.value.mutedUntil !== null && stored.value.mutedUntil * 1_000 > now) return false;
      // An iPhone with notifications off registers for the Live Activity sound only.
      if (stored.platform === undefined && stored.value.token === null) return false;
      const chosen = this.#options.memberLevels?.(stored.memberId);
      const level = chosen?.server ?? stored.value.level;
      return level !== "nothing";
    });
    let label: string | null = null;
    try {
      label = this.#options.memberLabel?.(message.senderMemberId)?.trim() || null;
    } catch {
      label = null;
    }
    for (const registration of targets) {
      const { value } = registration.stored;
      const translate = translateFor(resolveLocale("system", value.locale));
      const fixedBody = translate("notification.directBody");
      const content: PushNotificationContent = {
        serverId: value.serverId,
        agentId: "",
        threadId: null,
        kind: "direct",
        title: value.preview && label ? redactText(label) : translate("notification.directTitle"),
        body: value.preview ? redactText(message.text) : fixedBody,
        directMemberId: message.senderMemberId,
      };
      yield* this.#send(registration, content, fixedBody, null).pipe(
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
    }
  });

  #send = Effect.fn("PushNotifications.send")(function* (
    this: PushNotificationService,
    registration: Registration,
    content: PushNotificationContent,
    shortBody: string,
    channelId: string | null,
  ) {
    const { stored, keys } = registration;
    const timestamp = Math.floor(this.#now() / 1_000);
    let request: NotificationRelayRequest | null = null;
    if (stored.platform === "web") request = webRelayRequest(stored, content, shortBody, channelId, timestamp);
    else if (keys) {
      let sealed = sealPushNotification(content, keys, this.#options.randomBytes(LIVE_ACTIVITY_NONCE_BYTES));
      // A long agent name and a preview of wide characters can pass the 4 KB limit of Apple and Google.
      if (sealed.length > NOTIFICATION_SEALED_LIMIT) {
        const short = { ...content, title: content.title.slice(0, 64), body: shortBody };
        sealed = sealPushNotification(short, keys, this.#options.randomBytes(LIVE_ACTIVITY_NONCE_BYTES));
      }
      request = relayRequest(stored, sealed, timestamp);
    }
    if (!request) return;
    // A Mac that wakes before its network, or a short fault at Apple or Google, refuses one send.
    for (let attempt = 0; ; attempt += 1) {
      const result = yield* Effect.result(this.#options.send(request));
      if (Result.isSuccess(result)) {
        // The session ended, the app was removed, or Apple or Google refused the token.
        if (result.success === "gone" && this.#registrations.get(stored.sessionId) === registration) {
          this.remove(stored.sessionId);
        }
        return;
      }
      const delay = RESEND_DELAYS_MS[attempt];
      if (delay === undefined) {
        this.#options.logger?.warn("Push notification was not sent:", toLogValue(result.failure.cause));
        return;
      }
      yield* Effect.sleep(delay);
      // The phone removed the registration or registered again, and that registration gets the next events.
      if (this.#registrations.get(stored.sessionId) !== registration) return;
    }
  });

  /** Keeps an event for a phone that looks on screen, in case iOS suspended it before it said so. */
  #hold(registration: Registration, event: AgentEvent, now: number): void {
    const held = registration.held.filter((item) => now - item.at < HELD_EVENT_MS);
    held.push({ event, at: now });
    registration.held = held.slice(-HELD_EVENT_LIMIT);
  }

  #dropHeld(registration: Registration): void {
    this.#clearFlush(registration);
    registration.held = [];
  }

  #clearFlush(registration: Registration): void {
    if (registration.flushTimer) clearTimeout(registration.flushTimer);
    registration.flushTimer = null;
  }

  /** An answer from any device ends the wait for a request, so a kept notification of it is old. */
  #releaseAnswered(event: AgentEvent): void {
    const answered =
      event.type === "agent-input-resolved" || event.type === "browser-takeover-resolved"
        ? { agentId: event.agentId, requestId: event.requestId }
        : null;
    if (!answered) return;
    for (const registration of this.#registrations.values()) {
      registration.held = registration.held.filter(({ event: held }) => {
        const request = heldRequest(held);
        return !request || request.agentId !== answered.agentId || request.requestId !== answered.requestId;
      });
    }
  }

  /** Sends the kept events of a phone that is away, after a short wait for the phone to say that it is back. */
  #scheduleFlush(registration: Registration): void {
    if (!registration.held.length || registration.flushTimer) return;
    registration.flushTimer = setTimeout(() => {
      registration.flushTimer = null;
      if (this.#registrations.get(registration.stored.sessionId) !== registration) return;
      Effect.runFork(this.#flush(registration).pipe(Effect.forkIn(this.#scope, { startImmediately: true })));
    }, HELD_FLUSH_DELAY_MS);
  }

  #flush = Effect.fn("PushNotifications.flush")(function* (this: PushNotificationService, registration: Registration) {
    const { value, memberId } = registration.stored;
    if (
      (registration.stored.platform === "web" || !registration.capabilities.has(MOBILE_MESSAGE_ALERTS_CAPABILITY)) &&
      !value.away &&
      registration.connected
    )
      return;
    const now = this.#now();
    const held = registration.held.filter((item) => now - item.at < HELD_EVENT_MS);
    registration.held = [];
    if (!held.length) return;
    const snapshot = this.#options.agents.getRuntimeSnapshot();
    const reads = this.#options.agents.listConversationReads(
      memberId,
      markerExclusionsForCapabilities(registration.capabilities),
    );
    const agents = this.#options.agents.listAgents();
    // A phone that said that it goes away over an open connection was on screen until then, so it
    // gets only the events that it surely did not see. After a lost connection, iOS can have
    // suspended the app before it showed them, so the events that the host cannot judge go out too.
    const sawScreen = registration.connected;
    for (const { event } of held) {
      const unseen = heldEventUnseen(event, snapshot, reads, agents);
      if (unseen === false || (unseen === null && sawScreen)) continue;
      yield* this.#deliver(event, registration);
    }
  });

  /**
   * Whether a completed reply in the agent's own chat is already read. False when the host cannot
   * know, or when the read fails, so the alert still goes out.
   */
  #ownChatReplyRead(event: AgentEvent, registration: Registration, agents: readonly AgentSummary[]): boolean {
    if (event.type !== "turn-completed" || event.status !== "completed") return false;
    if (agents.find((agent) => agent.id === event.agentId)?.threadId !== event.threadId) return false;
    try {
      const reads = this.#options.agents.listConversationReads(
        registration.stored.memberId,
        markerExclusionsForCapabilities(registration.capabilities),
      );
      return reads[event.agentId]?.unreadCount === 0;
    } catch {
      return false;
    }
  }

  /**
   * Sends each new settled agent reply in a channel to every registered phone of the member who has
   * not read it. The baseline is saved before any send, so the same reply is not sent twice.
   */
  #deliverChannelReplies = Effect.fn("PushNotifications.channelReplies")(function* (this: PushNotificationService) {
    const queued = this.#queueChannelReplies();
    for (const item of queued) {
      yield* this.#send(item.registration, item.content, item.shortBody, item.channelId).pipe(
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
    }
  });

  #queueChannelReplies(): QueuedChannelReply[] {
    const listChannels = this.#options.listChannels;
    if (!listChannels) return [];
    const now = this.#now();
    const byMember = new Map<string, Registration[]>();
    for (const registration of this.#registrations.values()) {
      if (
        registration.stored.platform === "web" ||
        !registration.capabilities.has(MOBILE_MESSAGE_ALERTS_CAPABILITY) ||
        !registration.capabilities.has(CHANNEL_CHATS_CAPABILITY) ||
        !registration.capabilities.has(TEAM_CHANNEL_ATTENTION_CAPABILITY)
      )
        continue;
      const group = byMember.get(registration.stored.memberId);
      if (group) group.push(registration);
      else byMember.set(registration.stored.memberId, [registration]);
    }
    const agents = this.#options.agents.listAgents();
    const queued: QueuedChannelReply[] = [];
    for (const [memberId, registrations] of byMember) {
      let next: readonly ChannelSummary[];
      try {
        next = listChannels(memberId);
      } catch {
        continue;
      }
      const previous = this.#channelBaselines.get(memberId) ?? null;
      // Keep the last settled reply through task updates. A later list can supply a missing thread.
      const prior = new Map(previous?.map((channel) => [channel.id, channel]));
      const deferred = new Set<string>();
      for (const { channel, reply } of newChannelReplies(previous, next)) {
        const threadId = channel.threads?.find((thread) => thread.agentId === reply.author.id)?.threadId ?? null;
        // A missing execution thread cannot be checked for access or opened by a notification tap.
        if (!threadId) {
          deferred.add(channel.id);
          continue;
        }
        for (const registration of registrations) {
          const notice = this.#channelNotice(registration, previous, channel, reply, agents, threadId, now);
          if (notice) queued.push({ registration, ...notice });
        }
      }
      this.#channelBaselines.set(
        memberId,
        next.flatMap((channel) => {
          const earlier = prior.get(channel.id);
          if (deferred.has(channel.id)) return earlier ? [earlier] : [];
          if (earlier && (channel.openTasks ?? channel.activeTasks) > 0 && channel.unreadCount > 0 && !channel.archived)
            return [earlier];
          return [channel];
        }),
      );
    }
    return queued;
  }

  /**
   * The sealed channel reply for one phone, or null when the level, the mute, the agent switch or a
   * hidden agent or thread keeps it quiet. A Live Activity of another chat does not hide it.
   */
  #channelNotice(
    registration: Registration,
    previous: readonly ChannelSummary[] | null,
    channel: ChannelSummary,
    reply: { author: { id: string }; status?: string; text: string },
    agents: readonly AgentSummary[],
    threadId: string,
    now: number,
  ): Omit<QueuedChannelReply, "registration"> | null {
    const { stored } = registration;
    const { value, memberId, sessionId, protocol } = stored;
    if (value.mutedUntil !== null && value.mutedUntil * 1_000 > now) return null;
    if (!this.#options.memberActive(memberId)) {
      this.remove(sessionId);
      return null;
    }
    if (this.#options.hiddenAgentIds(protocol, registration.capabilities, memberId).has(reply.author.id)) return null;
    if (this.#options.hiddenThread?.(memberId, threadId)) return null;
    if (stored.platform === undefined && stored.value.token === null) return null;
    const translate = translateFor(resolveLocale("system", value.locale));
    const chosen = this.#options.memberLevels?.(memberId);
    const hidden = agents.some((agent) => agent.id === reply.author.id && agent.hiddenAt !== undefined);
    const level = agentNotificationLevel(
      chosen?.server ?? value.level,
      chosen?.agents ?? null,
      reply.author.id,
      hidden,
    );
    const plain = channelReplyNotifications(previous, [channel], {
      agents,
      translate,
      level,
      redact: null,
    }).find((notice) => notice.channelId === channel.id);
    if (!plain) return null;
    const shown = value.preview
      ? (channelReplyNotifications(previous, [channel], {
          agents,
          translate,
          level,
          redact: redactText,
        }).find((notice) => notice.channelId === channel.id) ?? plain)
      : plain;
    return {
      content: {
        serverId: value.serverId,
        agentId: shown.agentId,
        channelId: channel.id,
        threadId,
        kind: reply.status === "failed" ? "failed" : "reply",
        title: shown.title,
        body: shown.body,
      },
      shortBody: plain.body,
      channelId: shown.channelId,
    };
  }

  /** True the first time this message is alerted. The set stays bounded for the life of the process. */
  #rememberDirect(key: string): boolean {
    if (this.#directNotified.has(key)) return false;
    this.#directNotified.add(key);
    if (this.#directNotified.size > 500) {
      const oldest = this.#directNotified.values().next().value;
      if (oldest !== undefined) this.#directNotified.delete(oldest);
    }
    return true;
  }

  #save(): void {
    const registrations = [...this.#registrations.values()].map((registration) => registration.stored);
    const save = Effect.runFork(
      this.#options.store
        .replace(registrations)
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              this.#options.logger?.warn("Push notification phones were not saved:", toLogValue(error.cause)),
            ),
          ),
        ),
    );
    this.#saves.add(save);
    save.addObserver(() => this.#saves.delete(save));
  }

  #listen(): void {
    if (this.#listening) return;
    this.#options.agents.on("event", this.#listener);
    this.#listening = true;
  }
}

function soundOf(value: { sound: PushNotificationSound }): NotificationSound | null {
  return value.sound === "none" ? null : value.sound;
}

/** What one device is reached by: the push token of a phone, or the endpoint of a web client. */
function deviceAddress(stored: StoredPushRegistration): string | null {
  return stored.platform === "web" ? stored.value.endpoint : stored.value.token;
}

/** The relay request of the platform of the phone, or `null` for an iPhone without a token or a web client. */
function relayRequest(
  stored: StoredPushRegistration,
  sealed: string,
  timestamp: number,
): NotificationRelayRequest | null {
  const { sessionId } = stored;
  if (stored.platform === "web") return null;
  if (stored.platform === "android") {
    const sound = soundOf(stored.value);
    return { platform: "android", push: { token: stored.value.token, sessionId, sealed, sound, timestamp } };
  }
  const { token, environment } = stored.value;
  const sound = soundOf(stored.value);
  return token === null ? null : { platform: "ios", push: { token, environment, sessionId, sealed, sound, timestamp } };
}

/** An event that waits for the member reaches a browser at once, also when it saves power. */
const URGENT_KINDS: ReadonlySet<PushNotificationKind> = new Set(["input", "approval", "browser"]);

/**
 * The relay request of a web client: the payload of `web-push.ts`, encrypted for its subscription. A
 * click opens the agent, or the channel of a channel thread, on this server. Replies and failures of
 * one agent share a tag, so the newest replaces the one before; each request keeps its own. `null`
 * when the keys are not valid, which `#add` has checked.
 */
function webRelayRequest(
  stored: { sessionId: string; value: WebPushNotificationRegistration },
  content: PushNotificationContent,
  shortBody: string,
  channelId: string | null,
  timestamp: number,
): NotificationRelayRequest | null {
  const path = webPushOpenPath({ serverId: content.serverId, agentId: content.agentId, channelId });
  const tag = URGENT_KINDS.has(content.kind) ? {} : { tag: `${content.serverId}:${content.agentId}` };
  const encrypt = (title: string, body: string) => {
    const payload: WebPushPayload = { v: 1, title, body, ...tag, path };
    return encryptWebPush(new TextEncoder().encode(JSON.stringify(payload)), stored.value);
  };
  // A long agent name and a preview of wide characters can pass the 4 KB limit of push services.
  const body = encrypt(content.title, content.body) ?? encrypt(content.title.slice(0, 64), shortBody);
  if (!body) return null;
  return {
    platform: "web",
    push: {
      endpoint: stored.value.endpoint,
      sessionId: stored.sessionId,
      body: Buffer.from(body).toString("base64url"),
      ttl: WEB_NOTIFICATION_TTL_LIMIT,
      urgency: URGENT_KINDS.has(content.kind) ? "high" : "normal",
      timestamp,
    },
  };
}

/**
 * Whether the member still has to see a kept event: the reply in the agent's own chat is unread, the
 * turn still shows as failed, or the request still waits (an answered one left the list when its
 * answer came). `null` when the host cannot know: a reply in another thread, or a message that did
 * not start.
 */
function heldEventUnseen(
  event: AgentEvent,
  snapshot: ReturnType<PushNotificationAgents["getRuntimeSnapshot"]>,
  reads: ReturnType<PushNotificationAgents["listConversationReads"]>,
  agents: readonly AgentSummary[],
): boolean | null {
  // As for a reply in another thread of the chat below.
  if (event.type === "error" || event.type === "thread-turn-completed") return null;
  if (event.type !== "turn-completed") return true;
  if (event.status !== "completed") {
    return snapshot.failedTurns.some((failed) => failed.agentId === event.agentId && failed.turnId === event.turnId);
  }
  // The read state counts the agent's own chat only. A reply in another thread is not known as read.
  if (agents.find((agent) => agent.id === event.agentId)?.threadId !== event.threadId) return null;
  return (reads[event.agentId]?.unreadCount ?? 0) > 0;
}

/** The request that a kept event waits for, or `null` for an event that waits for nothing. */
function heldRequest(event: AgentEvent): { agentId: string; requestId: string | number } | null {
  switch (event.type) {
    case "prompt":
      return { agentId: event.agentId, requestId: event.requestId };
    case "approval":
      return { agentId: event.approval.agentId, requestId: event.approval.requestId };
    case "browser-takeover-requested":
      return { agentId: event.request.agentId, requestId: event.request.requestId };
    default:
      return null;
  }
}

/**
 * The agent and the kind of an event that can notify. `notificationForAgentEvent` decides the rest.
 * `sideThread` is true for the turn of a `thread-turn-completed` event.
 */
function eventSubject(event: AgentEvent, sideThread: boolean): PushNotificationSubject | null {
  if (!agentEventCanNotify(event)) return null;
  switch (event.type) {
    case "turn-completed":
      return { agentId: event.agentId, kind: event.status === "completed" ? "reply" : "failed", sideThread };
    case "prompt":
      return { agentId: event.agentId, kind: "input" };
    case "approval":
      return { agentId: event.approval.agentId, kind: "approval" };
    case "browser-takeover-requested":
      return { agentId: event.request.agentId, kind: "browser" };
    // A message or a routine run that did not start failed as a turn does.
    case "error":
      return event.agentId ? { agentId: event.agentId, kind: "failed" } : null;
    default:
      return null;
  }
}

export class PushNotificationSendFailure extends Schema.TaggedError<PushNotificationSendFailure>()(
  "PushNotificationSendFailure",
  { cause: Schema.Defect() },
) {}
