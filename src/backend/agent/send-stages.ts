import { createPokebotsLogger } from "@pokebots/logging";
import { sendActionId } from "@pokebots/team-client/visible-timing";

/** The messages that wait for a reply and that this host follows. Older ones go first. */
const SEND_LIMIT = 64;
const logger = createPokebotsLogger("slow-call");

interface SendStage {
  action: string;
  deliveryId: string;
  turnId: string | null;
  /** On the monotonic clock of this host. */
  receivedAt: number;
  stagesMs: { stored: number; pickedUp?: number; providerStart?: number; firstOutput?: number; firstText?: number };
}

/**
 * How long each user message waited on this host: stored, taken from the queue, the turn of the provider,
 * its first output and its first answer text. Each time counts from the receipt of the message. The log
 * line has the `sendActionId` that the client logs for the same send, so no wire field and no clock is
 * shared. A message that joins a turn that already runs has no line.
 */
export class SendStages {
  readonly #sends = new Map<string, SendStage>();

  stored(clientMessageId: string, deliveryId: string, receivedAt: number): void {
    this.#sends.set(deliveryId, {
      action: sendActionId(clientMessageId),
      deliveryId,
      turnId: null,
      receivedAt,
      stagesMs: { stored: Math.round(performance.now() - receivedAt) },
    });
    for (const oldest of this.#sends.keys()) {
      if (this.#sends.size <= SEND_LIMIT) break;
      this.#sends.delete(oldest);
    }
  }

  pickedUp(deliveryIds: readonly string[]): void {
    for (const id of deliveryIds) this.#mark(this.#sends.get(id), "pickedUp");
  }

  turnStarted(deliveryId: string, turnId: string): void {
    const send = this.#sends.get(deliveryId);
    if (!send) return;
    send.turnId = turnId;
    this.#mark(send, "providerStart");
  }

  firstOutput(turnId: string): void {
    this.#mark(this.#ofTurn(turnId), "firstOutput");
  }

  firstText(turnId: string): void {
    const send = this.#ofTurn(turnId);
    this.#mark(send, "firstOutput");
    this.#mark(send, "firstText");
    if (send) this.#finish(send);
  }

  /** A turn with no answer text, such as one with only a reaction, still shows how far it came. */
  turnEnded(turnId: string): void {
    const send = this.#ofTurn(turnId);
    if (send) this.#finish(send);
  }

  #ofTurn(turnId: string): SendStage | undefined {
    // Text streams through here for each delta, and there is no send to find for most of it.
    if (this.#sends.size === 0) return undefined;
    for (const send of this.#sends.values()) if (send.turnId === turnId) return send;
    return undefined;
  }

  #mark(send: SendStage | undefined, stage: keyof SendStage["stagesMs"]): void {
    if (send) send.stagesMs[stage] ??= Math.round(performance.now() - send.receivedAt);
  }

  #finish(send: SendStage): void {
    this.#sends.delete(send.deliveryId);
    logger.info("User message stages.", { action: send.action, ...send.stagesMs });
  }
}
