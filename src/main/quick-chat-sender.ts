// Sends a Quick Chat message. The picked parts of the screen go along as pictures, and their text goes as
// screen quotes before the words of the user, so a joined server needs no new capability for them.

import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AttachmentDataInput } from "@pokebots/contracts/ipc";
import { screenPickFileName, serializeScreenContext } from "@pokebots/contracts/screen-context";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger, type Logger, toLogValue } from "@pokebots/logging";
import { Effect, Exit } from "effect";
import { QuickChatFailed, type QuickChatSendAction, toQuickChatFailed } from "./quick-chat-window";
import type { ScreenPick } from "./screen-picker/screen-picker-controller";

const logger = createOpenBotLogger("quick-chat-sender");

/** A host reads at most two uploads at a time. */
const UPLOADS_AT_ONCE = 2;

interface Failure {
  readonly cause: unknown;
}

export interface QuickChatMessage {
  serverId: string;
  agentId: string;
  text: string;
  clientMessageId: string;
  attachmentDraftIds: string[];
}

export interface QuickChatSenderOptions {
  /** The pictures and the text of the picks. Waits for a picture that is still being made. */
  takePicks: (pickIds: readonly string[]) => Effect.Effect<ScreenPick[], Failure>;
  /** Puts one picture on the server of the agent, as a draft of a message. */
  prepareDraft: (serverId: string, picture: AttachmentDataInput) => Effect.Effect<{ id: string }, Failure>;
  discardDraft: (serverId: string, draftId: string) => Effect.Effect<void, Failure>;
  /** The host gives one message for one `clientMessageId`, also when it comes twice. */
  send: (message: QuickChatMessage) => Effect.Effect<void, Failure>;
  logger?: Logger;
}

/** A message whose pictures are ready, or on their way. */
interface Prepared {
  key: string;
  serverId: string;
  text: string;
  pictures: AttachmentDataInput[];
  /** The draft of each picture. A retry sends only the pictures that have none. */
  draftIds: (string | null)[];
  running: boolean;
}

export class QuickChatSender {
  readonly #options: QuickChatSenderOptions;
  /** The last message that did not go out. Its next try uses the same drafts. */
  #prepared: Prepared | null = null;

  constructor(options: QuickChatSenderOptions) {
    this.#options = options;
  }

  readonly send = Effect.fn("QuickChatSender.send")(function* (
    this: QuickChatSender,
    action: QuickChatSendAction,
  ): Effect.fn.Return<void, QuickChatFailed> {
    const { serverId, agentId, clientMessageId } = action;
    const key = JSON.stringify([serverId, agentId, clientMessageId, action.pickIds]);
    if (this.#prepared?.key !== key) this.giveUp();
    if (action.pickIds.length === 0) {
      yield* this.#options
        .send({ serverId, agentId, text: action.text, clientMessageId, attachmentDraftIds: [] })
        .pipe(toQuickChatFailed);
      return;
    }
    const last = this.#prepared;
    const prepared = last?.key === key ? last : yield* this.#prepare(key, action);
    this.#prepared = prepared;
    prepared.running = true;
    yield* Effect.gen({ self: this }, function* () {
      const attachmentDraftIds = yield* this.#upload(prepared);
      yield* this.#options.send({ serverId, agentId, text: prepared.text, clientMessageId, attachmentDraftIds });
      if (this.#prepared === prepared) this.#prepared = null;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          prepared.running = false;
        }),
      ),
      toQuickChatFailed,
    );
  }).bind(this);

  /**
   * The user closed the bar or wrote another message, so the pictures of the failed one leave the server.
   * A later try sends them again.
   */
  giveUp(): void {
    const prepared = this.#prepared;
    if (!prepared || prepared.running) return;
    this.#prepared = null;
    const drafts = prepared.draftIds.filter((id) => id !== null);
    Effect.runFork(
      Effect.forEach(
        drafts,
        (id) =>
          this.#options
            .discardDraft(prepared.serverId, id)
            .pipe(
              Effect.catch(({ cause }) =>
                Effect.sync(() => this.#logger.warn("Unable to discard a picture of Quick Chat:", toLogValue(cause))),
              ),
            ),
        { discard: true },
      ),
    );
  }

  #prepare(key: string, action: QuickChatSendAction): Effect.Effect<Prepared, QuickChatFailed> {
    return Effect.gen({ self: this }, function* () {
      const picks = yield* this.#options.takePicks(action.pickIds).pipe(toQuickChatFailed);
      const contexts = picks.map(({ context }) => context);
      const names = contexts.map(screenPickFileName);
      const text = `${serializeScreenContext(contexts, names)}${action.text}`.trim();
      if (text.length > INPUT_LIMITS.messageText) {
        return yield* new QuickChatFailed({ cause: new Error(sourceText("error.agent.messageTooLong")) });
      }
      return {
        key,
        serverId: action.serverId,
        text,
        pictures: picks.map(({ png }, index) => ({
          name: names[index] ?? "screen.png",
          mimeType: "image/png",
          bytes: png,
        })),
        draftIds: picks.map(() => null),
        running: false,
      };
    });
  }

  /** Each picture ends before this fails, so a retry knows the draft of each one that arrived. */
  #upload(prepared: Prepared): Effect.Effect<string[], Failure> {
    return Effect.forEach(
      prepared.pictures,
      (picture, index) => {
        const known = prepared.draftIds[index];
        if (known) return Effect.succeed(Exit.succeed(known));
        return this.#options.prepareDraft(prepared.serverId, picture).pipe(
          Effect.map(({ id }) => {
            prepared.draftIds[index] = id;
            return id;
          }),
          Effect.exit,
        );
      },
      { concurrency: UPLOADS_AT_ONCE },
    ).pipe(Effect.flatMap((uploads) => Effect.all(uploads)));
  }

  get #logger(): Logger {
    return this.#options.logger ?? logger;
  }
}
