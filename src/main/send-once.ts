import { Deferred, Effect } from "effect";

/**
 * One send per draft in the windows above the other apps. A page that retries a draft while its first
 * send still runs waits for that send, so the message does not go twice.
 */
export class SendOnce<E> {
  readonly #running = new Map<string, Deferred.Deferred<void, E>>();

  run(key: readonly string[], send: Effect.Effect<void, E>): Effect.Effect<void, E> {
    return Effect.suspend(() => {
      const id = key.join("\u0000");
      const existing = this.#running.get(id);
      if (existing) return Deferred.await(existing);
      const done = Deferred.makeUnsafe<void, E>();
      this.#running.set(id, done);
      return send.pipe(
        Effect.onExit((exit) => {
          if (this.#running.get(id) === done) this.#running.delete(id);
          return Deferred.done(done, exit);
        }),
      );
    });
  }
}
