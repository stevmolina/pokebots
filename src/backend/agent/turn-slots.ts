import type { QueueDelivery } from "@pokebots/contracts/ipc";

/** The turns that may run at the same time. A background turn is one that no person's message started. */
export interface TurnBudget {
  /** The most turns of every kind. */
  total: number;
  /** The most background turns. The rest of `total` is kept free for messages from people. */
  background: number;
  /** The share of `background` that one agent can use. */
  backgroundPerAgent: number;
}

/** A background turn that starts right now loads its provider, so only this many start together. */
const BACKGROUND_STARTS_AT_ONCE = 2;

/** The slots of `total` that only a person's message can use: a quarter, and at least one of two. */
export function personTurnReserve(total: number): number {
  return total < 2 ? 0 : Math.max(1, Math.floor(total / 4));
}

/** `pressureLimit` is the most background turns that the load of the computer allows, or null. */
export function turnBudget(total: number, pressureLimit: number | null): TurnBudget {
  const share = total - personTurnReserve(total);
  return {
    total,
    background: pressureLimit === null ? share : Math.min(share, pressureLimit),
    backgroundPerAgent: Math.ceil(share / 2),
  };
}

export interface TurnSlotsOptions {
  /** The turns that can run at the same time, or null for no limit. */
  budget(): TurnBudget | null;
  /**
   * The key of each queue that runs one turn at a time: an agent's own chat, and each of its tasks.
   * A lane key sorts as its agent id does, so a tie in age goes the same way as before tasks.
   */
  lanes(): readonly string[];
  agentId(lane: string): string;
  /** Whether the lane runs a turn, starts one, or compacts its context. Each one uses a slot. */
  isRunning(lane: string): boolean;
  /** Whether a person's message is in the turn that this lane runs. */
  runsForPerson(lane: string): boolean;
  /** Whether the turn of this lane is starting its provider. A start that hangs stops counting. */
  isStarting(lane: string): boolean;
  /** Whether the lane has a delivery that could start now, if a slot were free. */
  isWaiting(lane: string): boolean;
  /** The delivery at the head of the lane's queue. */
  head(lane: string): QueueDelivery | null;
  /**
   * When the oldest message from a person in the lane's queue was sent, or null. The queue keeps its
   * order, so background work ahead of that message starts first, with the priority of the person.
   */
  personWaitsSince(lane: string): string | null;
}

/**
 * Owns the turn slot clause of the queue drain: on a hosted server only a fixed number of turns run
 * at the same time, and each task of an agent uses a slot of its own. When the slots are full, the
 * waiting lanes go in this order: a lane where a person waits first, then routine runs and
 * teammate messages, and the oldest first in each group. A delivery that waits stays queued. It never imports the service.
 *
 * Background work never takes the last slots: priority in the queue helps only when a slot frees,
 * and a long background turn can hold one for many minutes. A lane that its agent's share or the
 * start limit holds back does not hold the lanes behind it.
 *
 * No slot waits on another slot: a teammate request ends the turn that sends it, and the answer
 * arrives as a new delivery.
 */
export class TurnSlots {
  readonly #options: TurnSlotsOptions;
  #round: RoundReads | null = null;

  constructor(options: TurnSlotsOptions) {
    this.#options = options;
  }

  /**
   * Runs `check` with one read of each lane. Use it only for synchronous work that starts no turn:
   * a drain starts in a later microtask and asks `mayStart` again outside the round, so a read of
   * the round never uses too many slots. A hook in the round, such as a usage-limit move, can change
   * a lane after the round read it. Then the lane waits for a slot until the next drain ends or the
   * next memory sample. Without a round, each `mayStart` of a retry reads all lanes of all agents
   * again, and a server with many agents and threads holds its main thread for minutes (#11710).
   */
  round<T>(check: () => T): T {
    if (this.#round) return check();
    this.#round = { grants: null };
    try {
      return check();
    } finally {
      this.#round = null;
    }
  }

  mayStart(lane: string): boolean {
    const budget = this.#options.budget();
    if (budget === null) return true;
    let grants = this.#round?.grants ?? null;
    if (!grants) {
      grants = this.#grants(budget, this.#round ? null : lane);
      if (this.#round) this.#round.grants = grants;
    }
    if (!grants.free) return false;
    if (grants.started.has(lane)) return true;
    // A lane with nothing to start uses no slot: its drain only does the work of an empty queue.
    if (!this.#options.head(lane)) return true;
    // The round read this lane before it could start.
    return !grants.considered.has(lane) && this.#grants(budget, lane).started.has(lane);
  }

  /** The waiting lanes that get the free slots now, in queue order. `asked` counts as waiting. */
  #grants(budget: TurnBudget, asked: string | null): SlotGrants {
    const { agentId, head, isRunning, isStarting, isWaiting, lanes, personWaitsSince, runsForPerson } = this.#options;
    const waiting: WaitingLane[] = [];
    const ofAgent = new Map<string, number>();
    const count = (lane: string) => ofAgent.set(agentId(lane), (ofAgent.get(agentId(lane)) ?? 0) + 1);
    let running = 0;
    let background = 0;
    let starting = 0;
    for (const lane of new Set(asked === null ? lanes() : [...lanes(), asked])) {
      if (isRunning(lane)) {
        running += 1;
        if (runsForPerson(lane)) continue;
        background += 1;
        if (isStarting(lane)) starting += 1;
        count(lane);
        continue;
      }
      const delivery = lane === asked || isWaiting(lane) ? head(lane) : null;
      if (!delivery) continue;
      const personSince = personWaitsSince(lane);
      waiting.push({ lane, person: personSince !== null, since: personSince ?? delivery.createdAt });
    }
    let free = budget.total - running;
    const grants: SlotGrants = {
      free: free > 0,
      started: new Set(),
      considered: new Set(waiting.map(({ lane }) => lane)),
    };
    let backgroundFree = Math.min(budget.background - background, BACKGROUND_STARTS_AT_ONCE - starting);
    waiting.sort((left, right) => (startsBefore(left, right) ? -1 : 1));
    for (const { lane, person } of waiting) {
      if (free <= 0) break;
      if (!person) {
        const agent = agentId(lane);
        if (backgroundFree <= 0 || (ofAgent.get(agent) ?? 0) >= budget.backgroundPerAgent) continue;
        backgroundFree -= 1;
        count(lane);
      }
      free -= 1;
      grants.started.add(lane);
    }
    return grants;
  }
}

interface WaitingLane {
  lane: string;
  person: boolean;
  /** The time that gives the lane its place among the lanes of its group. */
  since: string;
}

interface SlotGrants {
  free: boolean;
  started: Set<string>;
  considered: Set<string>;
}

interface RoundReads {
  grants: SlotGrants | null;
}

function startsBefore(left: WaitingLane, right: WaitingLane): boolean {
  if (left.person !== right.person) return left.person;
  if (left.since !== right.since) return left.since < right.since;
  return left.lane < right.lane;
}
