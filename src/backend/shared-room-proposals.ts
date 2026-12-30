/**
 * What an agent proposes to do after a message of another person of a shared room. The owner of this
 * server gets one approval with the exact action, and nothing runs before it. The approved text then
 * runs as a task beside the agent's chats, without the messages of the room. Its result goes to the
 * owner in a second approval, and only that answer posts it in the room.
 *
 * Proposals live in memory: a restart of the server drops those that wait. A running task keeps its
 * room in the mark of its launch, so its result still finds the owner after a restart.
 */
import { randomUUID } from "node:crypto";
import { BRIDGED_TEXT_LIMIT } from "@pokebots/contracts/channel-bridge";
import { expandChatTagReferences } from "@pokebots/contracts/chat-tag-references";
import type { AgentApproval, AgentSummary } from "@pokebots/contracts/ipc";
import { SHARED_ROOM_ACTION_REQUEST, SHARED_ROOM_RESULT_REQUEST } from "@pokebots/contracts/shared-room-approvals";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import { SHARED_ROOM_ACTION_LIMIT, visibleLines, visibleText } from "./shared-room-decision";

export interface SharedRoomOwnerPort {
  /** Shows the owner an approval that no Full access answers. "cancel" when nobody answered it. */
  approve(approval: AgentApproval): Effect.Effect<"accept" | "decline" | "cancel">;
  cancel(requestId: string): void;
  /** Starts a task of the agent with this text only. False when it could not start. */
  start(agentId: string, mark: string, action: string): Effect.Effect<boolean, unknown>;
}

/**
 * Who asked, as the account of the message proves it: another person, an agent of another person, or an
 * agent of this server that follows a message of another person.
 */
export type SharedRoomAsker =
  | { kind: "person"; person: string }
  | { kind: "agent"; bot: string; person: string }
  | { kind: "mine"; bot: string };

export interface SharedRoomProposalsPort {
  owner: SharedRoomOwnerPort;
  /** The thread of the agent in the room: only the owner reads the approvals of it. */
  thread(channelId: string, agentId: string): string;
  /** The agent, while it may still act for other people in this room. */
  member(channelId: string, agentId: string): AgentSummary | null;
  roomName(channelId: string): string;
  agentName(agentId: string): string;
  /** A line that only this server shows. */
  note(channelId: string, text: string, threadRootId: string | undefined): void;
  /** Posts the result in the room, once for each id. */
  share(
    channelId: string,
    agent: AgentSummary,
    id: string,
    text: string,
    threadRootId: string | undefined,
  ): Effect.Effect<void, unknown>;
  /** For tests. */
  expiresAfter?: number;
}

const ROOM_LIMIT = 3;
const EXPIRES_MS = 24 * 60 * 60_000;
const NAME_LIMIT = 60;
/** The most that the owner reads and shares, so the room gets all of it. A longer result stays whole in its task. */
const RESULT_LIMIT = BRIDGED_TEXT_LIMIT - 100;
const LAUNCH_MARK = "shared-room-action:";

export interface SharedRoomLaunchMark {
  id: string;
  channelId: string;
  /** The thread of the room that the request came from. Absent for the main chat. */
  threadRootId?: string | undefined;
}

/** The mark on the launch of an approved action: its id, the thread of the request, and its room. */
export const sharedRoomLaunchMark = ({ id, channelId, threadRootId }: SharedRoomLaunchMark) =>
  `${LAUNCH_MARK}${id}${threadRootId === undefined ? "" : `/${encodeURIComponent(threadRootId)}`}:${channelId}`;

export function readSharedRoomLaunchMark(mark: string | undefined): SharedRoomLaunchMark | null {
  const parts = /^([^/:]+)(?:\/([^/:]+))?:(.+)$/su.exec(
    mark?.startsWith(LAUNCH_MARK) ? mark.slice(LAUNCH_MARK.length) : "",
  );
  const [, id, thread, channelId] = parts ?? [];
  if (!id || !channelId) return null;
  return { id, channelId, ...(thread ? { threadRootId: decodeURIComponent(thread) } : {}) };
}

/** The words of an action. Null when a chat tag is left, because the task would read it as more than its words. */
function actionText(text: string): string | null {
  // Hidden characters go first: they can split a tag, which then becomes a live tag without them.
  let words = visibleText(text);
  for (let pass = 0; pass < 5; pass += 1) {
    const next = expandChatTagReferences(words);
    if (next === words) return words;
    words = next;
  }
  return null;
}

const shortName = (name: string) => visibleText(name).slice(0, NAME_LIMIT);

interface Waiting {
  channelId: string;
  agentId: string;
  kind: "action" | "result";
}

export class SharedRoomProposals {
  readonly #waiting = new Map<string, Waiting>();

  constructor(private readonly port: SharedRoomProposalsPort) {}

  /**
   * Asks the owner. The returned effect waits for the answer and starts the action, so the caller runs
   * it beside its other work. Null when this agent or this room has enough open proposals.
   */
  propose(
    channelId: string,
    agent: AgentSummary,
    asker: SharedRoomAsker,
    text: string,
    threadRootId?: string,
  ): Effect.Effect<void, unknown> | null {
    const open = [...this.#waiting.values()].filter((item) => item.channelId === channelId && item.kind === "action");
    if (open.length >= ROOM_LIMIT || open.some((item) => item.agentId === agent.id)) return null;
    // A chat tag reads as its words, so the text that runs is the text that the owner sees.
    const action = actionText(text);
    if (!action || action.length > SHARED_ROOM_ACTION_LIMIT) return null;
    const id = randomUUID();
    const names = { agent: shortName(agent.name), room: shortName(this.port.roomName(channelId)) };
    const asked = this.#ask({ channelId, agentId: agent.id, kind: "action" }, `${SHARED_ROOM_ACTION_REQUEST}${id}`, {
      text: action,
      reason:
        asker.kind === "person"
          ? sourceText("status.agent.sharedRoomAction", { ...names, person: shortName(asker.person) })
          : asker.kind === "agent"
            ? sourceText("status.agent.sharedRoomActionFromBot", {
                ...names,
                bot: shortName(asker.bot),
                person: shortName(asker.person),
              })
            : sourceText("status.agent.sharedRoomActionFromMine", { ...names, bot: shortName(asker.bot) }),
    });
    return Effect.gen({ self: this }, function* () {
      if (!(yield* asked)) return;
      const started = this.port.member(channelId, agent.id)
        ? yield* this.port.owner
            .start(agent.id, sharedRoomLaunchMark({ id, channelId, threadRootId }), action)
            .pipe(Effect.orElseSucceed(() => false))
        : false;
      const by = { agent: names.agent };
      this.port.note(
        channelId,
        started
          ? sourceText("status.host.sharedRoomActionStarted", by)
          : sourceText("status.host.sharedRoomActionNotStarted", by),
        threadRootId,
      );
    });
  }

  /** The end of an approved action. The owner reads the result and decides if the room gets it. */
  readonly result = Effect.fn("SharedRoomProposals.result")(function* (
    this: SharedRoomProposals,
    mark: SharedRoomLaunchMark,
    agentId: string,
    result: { completed: boolean; text: string },
  ) {
    const { channelId, threadRootId } = mark;
    const requestId = `${SHARED_ROOM_RESULT_REQUEST}${mark.id}`;
    if (this.#waiting.has(requestId)) return;
    const by = { agent: shortName(this.port.agentName(agentId)) };
    const text = visibleLines(result.text);
    if (!result.completed || !text) {
      this.port.note(channelId, sourceText("status.host.sharedRoomActionFailed", by), threadRootId);
      return;
    }
    // A paused or closed room gets nothing. The result stays in the task of the agent.
    if (!this.port.member(channelId, agentId)) {
      this.port.note(channelId, sourceText("status.host.sharedRoomActionKept", by), threadRootId);
      return;
    }
    const shown = text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}…` : text;
    const shared = yield* this.#ask({ channelId, agentId, kind: "result" }, requestId, {
      text: shown,
      reason: sourceText("status.agent.sharedRoomResult", {
        ...by,
        room: shortName(this.port.roomName(channelId)),
      }),
    });
    const current = this.port.member(channelId, agentId);
    if (shared && current) yield* this.port.share(channelId, current, mark.id, shown, threadRootId);
  });

  /** Drops what waits for the owner in a room: paused, closed, or revoked for specific bots. */
  drop(channelId: string, agentIds?: ReadonlySet<string>): void {
    for (const [requestId, item] of this.#waiting) {
      if (item.channelId === channelId && (!agentIds || agentIds.has(item.agentId))) this.#cancel(requestId);
    }
  }

  /** The entry goes first: an answer that arrives at the same time then finds no proposal. */
  #cancel(requestId: string): void {
    this.#waiting.delete(requestId);
    this.port.owner.cancel(requestId);
  }

  /** True when the owner accepted it while it was still open. It counts as open from this call on. */
  #ask(item: Waiting, requestId: string, card: { text: string; reason: string }): Effect.Effect<boolean> {
    this.#waiting.set(requestId, item);
    const expired = Effect.sleep(this.port.expiresAfter ?? EXPIRES_MS).pipe(
      Effect.andThen(Effect.sync(() => this.#cancel(requestId))),
      Effect.andThen(Effect.never),
    );
    const answered = this.port.owner
      .approve({
        requestId,
        agentId: item.agentId,
        threadId: this.port.thread(item.channelId, item.agentId),
        turnId: requestId,
        kind: "permissions",
        command: card.text,
        cwd: null,
        reason: card.reason,
        grantRoot: null,
        permissions: null,
      })
      .pipe(
        Effect.raceFirst(expired),
        Effect.map((decision) => decision === "accept" && this.#waiting.has(requestId)),
        Effect.ensuring(Effect.sync(() => this.#cancel(requestId))),
      );
    // A pause can come before the card opens.
    return Effect.suspend(() => (this.#waiting.has(requestId) ? answered : Effect.succeed(false)));
  }
}
