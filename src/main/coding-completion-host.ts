import { join } from "node:path";
import type { AppTranslate } from "@pokebots/i18n";
import { createOpenBotLogger } from "@pokebots/logging";
import { Effect, Fiber } from "effect";
import type { AgentService } from "../backend/agent-service";
import { CodingCompletion } from "../backend/coding-completion/coding-completion";
import type { CodingPersonText } from "../backend/coding-completion/person-text";
import type { CodingGitHub, CodingHost } from "../backend/coding-completion/types";
import { homeSkillRoot } from "../backend/home-skills";

const logger = createOpenBotLogger("coding-completion");

const SWEEP_MS = 60_000;
const EVENT_DELAY_MS = 500;
const STATE_FILE = "coding-completion-v1.json";

export interface CodingCompletionHostOptions {
  service: AgentService;
  userData: string;
  github: CodingGitHub;
  translate: AppTranslate;
  verification?: CodingHost["verification"] | undefined;
  enabled: boolean;
  /** Test only. */
  sweepMs?: number | null;
  /** Test only: the wait before each wake. */
  wakeDelayMs?: number | null;
}

/**
 * Runs the coding completion engine on this host: it connects it to the chats, and reads GitHub after each
 * turn and each minute. Made before the agent service starts, so no request is missed; `start` runs after
 * it, because an agent that is not loaded yet reads as deleted.
 */
export class CodingCompletionHost {
  readonly #options: CodingCompletionHostOptions;
  readonly #engine: CodingCompletion | null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #soon: ReturnType<typeof setTimeout> | null = null;
  #running: Fiber.Fiber<void> | null = null;
  #again = false;
  #closed = false;

  constructor(options: CodingCompletionHostOptions) {
    this.#options = options;
    const { service, userData, github, translate, wakeDelayMs } = options;
    if (!options.enabled) {
      service.useCodingCompletion(null);
      this.#engine = null;
      return;
    }
    this.#engine = new CodingCompletion({
      file: join(userData, STATE_FILE),
      github,
      host: service.codingHost,
      text: personText(translate),
      ...(wakeDelayMs == null ? {} : { wakeDelaysMs: [wakeDelayMs, wakeDelayMs, wakeDelayMs] }),
    });
    service.useCodingCompletion({
      port: this.#engine,
      skillFolders: (agentId) => {
        const workspace = service.listAgents().find(({ id }) => id === agentId)?.workspacePath;
        return [
          ...(workspace ? [join(workspace, ".agents/skills"), join(workspace, ".claude/skills")] : []),
          homeSkillRoot(),
        ];
      },
      senderName: () => translate("status.coding.sender"),
      verification: options.verification ?? (() => undefined),
    });
  }

  start(): void {
    if (!this.#engine || this.#closed || this.#timer) return;
    this.#options.service.on("event", this.#onEvent);
    this.#timer = setInterval(() => this.#sweep(), this.#options.sweepMs ?? SWEEP_MS);
    this.#timer.unref();
    this.#sweep();
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#options.service.off("event", this.#onEvent);
    if (this.#timer) clearInterval(this.#timer);
    if (this.#soon) clearTimeout(this.#soon);
    if (this.#running) await Effect.runPromise(Fiber.interrupt(this.#running));
  }

  readonly #onEvent = (event: { type: string }): void => {
    if (event.type !== "turn-completed" || this.#soon || this.#closed) return;
    this.#soon = setTimeout(() => {
      this.#soon = null;
      this.#sweep();
    }, EVENT_DELAY_MS);
    this.#soon.unref();
  };

  #sweep(): void {
    const engine = this.#engine;
    if (!engine || this.#closed) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    const sweep = Effect.sync(() => this.#options.service.enrollOpenedPullRequests()).pipe(
      Effect.andThen(engine.reconcile()),
      Effect.catchCause((cause) =>
        Effect.sync(() => logger.warn("Could not check the open coding work.", { cause: String(cause) })),
      ),
    );
    const fiber = Effect.runFork(sweep);
    this.#running = fiber;
    fiber.addObserver(() => {
      this.#running = null;
      if (!this.#again) return;
      this.#again = false;
      this.#sweep();
    });
  }
}

/** The engine's messages in the language of this computer. Clients show a question as the host wrote it. */
export function personText(translate: AppTranslate): CodingPersonText {
  return (key, { pullRequests, base, attempts, hours, minutes }) => {
    switch (key) {
      case "coding.ask.noPullRequest":
        return translate("status.coding.ask.noPullRequest", { attempts });
      case "coding.ask.notMerged":
        return translate("status.coding.ask.notMerged", { pullRequests, base, attempts });
      case "coding.ask.draft":
        return translate("status.coding.ask.draft", { pullRequests, attempts });
      case "coding.ask.checksFailed":
        return translate("status.coding.ask.checksFailed", { pullRequests, attempts });
      case "coding.ask.conflict":
        return translate("status.coding.ask.conflict", { pullRequests, attempts });
      case "coding.ask.changesRequested":
        return translate("status.coding.ask.changesRequested", { pullRequests, attempts });
      case "coding.ask.closed":
        return translate("status.coding.ask.closed", { pullRequests });
      case "coding.ask.wrongBase":
        return translate("status.coding.ask.wrongBase", { pullRequests, base });
      case "coding.ask.waitingChecks":
        return translate("status.coding.ask.waitingChecks", { pullRequests, hours });
      case "coding.ask.waitingReview":
        return translate("status.coding.ask.waitingReview", { pullRequests });
      case "coding.ask.githubUnreadable":
        return translate("status.coding.ask.githubUnreadable", { pullRequests, minutes });
      case "coding.ask.deployment":
        return translate("status.coding.ask.deployment", { pullRequests });
      case "coding.ask.report":
        return translate("status.coding.ask.report", { pullRequests });
      case "coding.ask.tooManyTurns":
        return translate("status.coding.ask.tooManyTurns", { attempts, pullRequests });
      case "coding.answer.tryAgain":
        return translate("status.coding.answer.tryAgain");
      case "coding.answer.checkAgain":
        return translate("status.coding.answer.checkAgain");
      case "coding.answer.leaveOpen":
        return translate("status.coding.answer.leaveOpen");
      case "coding.answer.cancel":
        return translate("status.coding.answer.cancel");
      case "coding.answer.itIsLive":
        return translate("status.coding.answer.itIsLive");
      case "coding.answer.markDone":
        return translate("status.coding.answer.markDone");
      case "coding.value.defaultBranch":
        return translate("status.coding.value.defaultBranch");
      case "coding.value.noPullRequest":
        return translate("status.coding.value.noPullRequest");
    }
  };
}
