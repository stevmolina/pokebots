// The live updates of Shiply: one event stream for each linked member who uses devices or has an
// active session. An event says that something changed, never the data. A broken stream retries with
// a longer wait each time, and a slow poll of the sessions takes its place while it is broken.

import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { ShiplySession } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import { type ShiplyWait, waitFor } from "./shiply-accounts";
import { ShiplyFailed } from "./shiply-api";
import type { ShiplyService } from "./shiply-service";

const logger = createPokebotsLogger("shiply-live");
/** How long after the last use the stream of a member stays open. */
const INTEREST_MS = 5 * 60_000;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 60_000;
const SLOW_POLL_MS = 30_000;
const POLL_AFTER_FAILURES = 3;
const MAX_LINE_CHARS = 64 * 1024;

interface Reader {
  abort: AbortController;
  usedAt: number;
  /** Sessions that run, with the time at which each ends at the latest. */
  active: Map<string, number>;
  since: number | null;
  digest: string | null;
}

export interface ShiplyLiveOptions {
  service: ShiplyService;
  wait?: ShiplyWait | undefined;
  now?: () => number;
  interestMs?: number;
}

export class ShiplyLive {
  readonly #options: ShiplyLiveOptions;
  readonly #readers = new Map<string, Reader>();
  #stopped = false;

  constructor(options: ShiplyLiveOptions) {
    this.#options = options;
    options.service.onUsed((member) => this.#touch(member));
    options.service.onSessionSeen((member, session) => this.#session(member, session));
    options.service.accounts.onChanged((member) => {
      if (!options.service.accounts.canUse(member)) this.#end(member);
    });
  }

  readonly stop = (): void => {
    this.#stopped = true;
    for (const member of [...this.#readers.keys()]) this.#end(member);
  };

  #touch(member: string): Reader | null {
    if (this.#stopped || !this.#options.service.accounts.canUse(member)) return null;
    let reader = this.#readers.get(member);
    if (!reader) {
      reader = { abort: new AbortController(), usedAt: this.#now(), active: new Map(), since: null, digest: null };
      this.#readers.set(member, reader);
      void this.#run(member, reader);
    }
    reader.usedAt = this.#now();
    return reader;
  }

  #session(member: string, session: ShiplySession): void {
    const running = session.state === "starting" || session.state === "ready" || session.state === "stopping";
    const reader = running ? this.#touch(member) : this.#readers.get(member);
    if (!reader) return;
    if (running) reader.active.set(session.lease, session.until || this.#now() + INTEREST_MS);
    else reader.active.delete(session.lease);
  }

  #wanted(reader: Reader): boolean {
    const now = this.#now();
    for (const [lease, until] of reader.active) if (until + 60_000 < now) reader.active.delete(lease);
    return reader.active.size > 0 || now - reader.usedAt < (this.#options.interestMs ?? INTEREST_MS);
  }

  #end(member: string): void {
    this.#readers.get(member)?.abort.abort();
    this.#readers.delete(member);
  }

  async #run(member: string, reader: Reader): Promise<void> {
    const wait = this.#options.wait ?? waitFor;
    const signal = reader.abort.signal;
    let failures = 0;
    while (!signal.aborted && this.#wanted(reader)) {
      // A stream that nobody needs any more closes even while it is quiet.
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      signal.addEventListener("abort", stop, { once: true });
      const idle = setInterval(() => {
        if (!this.#wanted(reader)) attempt.abort();
      }, this.#options.interestMs ?? INTEREST_MS);
      idle.unref?.();
      try {
        await this.#read(member, reader, attempt.signal, () => {
          failures = 0;
        });
      } catch (error) {
        if (
          error instanceof ShiplyFailed &&
          (error.status === 401 || error.code === "INCLUDED_DISABLED" || error.code === "INCLUDED_ACCOUNT_AGE")
        )
          break;
        if (!attempt.signal.aborted) logger.info("The Shiply event stream stopped.");
      } finally {
        clearInterval(idle);
        signal.removeEventListener("abort", stop);
      }
      if (signal.aborted || !this.#wanted(reader)) break;
      failures += 1;
      if (failures >= POLL_AFTER_FAILURES) await this.#poll(member, reader);
      const backoff = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(failures - 1, 6));
      const base = failures >= POLL_AFTER_FAILURES ? Math.max(SLOW_POLL_MS, backoff) : backoff;
      await wait(base * (0.8 + Math.random() * 0.4), signal);
    }
    if (this.#readers.get(member) === reader) this.#readers.delete(member);
  }

  async #read(member: string, reader: Reader, signal: AbortSignal, received: () => void): Promise<void> {
    const response = await this.#options.service.accounts.open(member, {
      path: reader.since === null ? "/api/v1/events" : `/api/v1/events?since=${reader.since}`,
      signal,
    });
    const body = response.body?.getReader();
    if (!body) return;
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const chunk = await body.read();
        if (chunk.done) return;
        buffer += decoder.decode(chunk.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        if (buffer.length > MAX_LINE_CHARS) return;
        let changed = false;
        for (const line of lines) {
          if (line.startsWith("id:")) {
            const id = line.slice(3).trim();
            if (/^\d+$/u.test(id) && Number.isSafeInteger(Number(id))) reader.since = Number(id);
          }
          if (!line.startsWith("data:")) continue;
          const event = parse(line.slice(5));
          if (!event) continue;
          if (typeof event.seq === "number" && Number.isSafeInteger(event.seq)) reader.since = event.seq;
          else if (event.type === "reset") reader.since = null;
          changed = true;
          received();
        }
        // One notice for one batch of events.
        if (changed) this.#options.service.notify(member);
      }
    } finally {
      await body.cancel().catch(() => undefined);
    }
  }

  async #poll(member: string, reader: Reader): Promise<void> {
    const used = reader.usedAt;
    const list = await Effect.runPromise(this.#options.service.sessions(member).pipe(Effect.orElseSucceed(() => null)));
    // A poll of the host itself is not a use by a person.
    reader.usedAt = used;
    if (!list) return;
    const digest = JSON.stringify(list.sessions.map((s) => [s.lease, s.state, s.control, s.replay.state]));
    if (reader.digest !== null && reader.digest !== digest) this.#options.service.notify(member);
    reader.digest = digest;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}

function parse(text: string): DynamicRecord | null {
  try {
    const value = JSON.parse(text);
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}
