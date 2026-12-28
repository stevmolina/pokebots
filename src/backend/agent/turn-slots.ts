import type { QueueDelivery } from "@pokebots/contracts/ipc";

/** The turns that may run at the same time. A background turn is one that no person's message started. */
export interface TurnBudget {
  /** The most turns of every kind. */
  total: number;
  /** The most background turns. The rest of `total` is kept free for messages from people. */
  background: number;
  /** The share of `background` that one agent can use. */
  backgroundPerAgent: number;
  /** The most background turns that load their provider at the same time. */
  startsAtOnce: number;
  /** The background numbers count only the turns on this server, as its pressure does. */
  homeOnly: boolean;
}

/** The machine of a lane's next turn: null is this server, a string a runner, undefined none now. */
export type LaneMachine = string | null | undefined;

/** A background turn that starts right now loads its provider, so only this many start together. */
const BACKGROUND_STARTS_AT_ONCE = 2;

/** The slots of `total` that only a person's message can use: a quarter, and at least one of two. */
function personTurnReserve(total: number): number {
  return total < 2 ? 0 : Math.max(1, Math.floor(total / 4));
}

/** The budget of a total that an owner or admin set. */
export function turnBudget(total: number): TurnBudget {
  const share = total - personTurnReserve(total);
  return {
    total,
    background: share,
    backgroundPerAgent: Math.ceil(share / 2),
    startsAtOnce: BACKGROUND_STARTS_AT_ONCE,
    homeOnly: false,
  };
}

/** No count of turns: only the resources of each machine hold a lane. */
export const NO_TURN_BUDGET: TurnBudget = {
  total: Number.POSITIVE_INFINITY,
  background: Number.POSITIVE_INFINITY,
  backgroundPerAgent: Number.POSITIVE_INFINITY,
  startsAtOnce: Number.POSITIVE_INFINITY,
  homeOnly: true,
};

/** Automatic on a server. `pressureLimit` is the most background turns that its load allows, or null. */
export function automaticBudget(pressureLimit: number | null): TurnBudget {
  return {
    ...NO_TURN_BUDGET,
    background: pressureLimit ?? Number.POSITIVE_INFINITY,
    startsAtOnce: BACKGROUND_STARTS_AT_ONCE,
  };
}

export interface TurnSlotsOptions {
  budget(): TurnBudget;
  /** The machine of the lane's next turn, or of the turn that it runs. No side effects. */
  machine(lane: string): LaneMachine;
  /** How many more turns can start on this machine now: see `HostMemory.startRoom`. */
  room(runOn: string | null): number;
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
 * Owns the turn slot clause of the queue drain. A turn needs room on its machine (memory, CPU and disk),
 * and a free slot when an owner set a total. No count of chats holds a turn otherwise. When not all can
 * start, the waiting lanes go in this order: a lane where a person waits first, then routine runs and
 * teammate messages, and the oldest first in each group. A delivery that waits stays queued. It never imports the service.
 *
 * Background work never takes the last slots, or the last place of a machine that runs a turn: priority
 * in the queue helps only when one frees, and a long background turn can hold it for many minutes. A lane
 * that its agent's share, the start limit or its machine holds back does not hold the lanes of others.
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
    this.#round = { running: null, waiting: null, machines: new Map() };
    try {
      return check();
    } finally {
      this.#round = null;
    }
  }

  /** Whether the background share of its agent, and not the server, holds this lane back. */
  agentShareFull(lane: string): boolean {
    const budget = this.#options.budget();
    if (this.#options.personWaitsSince(lane) !== null) return false;
    const used = this.#backgroundCounted(budget).ofAgent.get(this.#options.agentId(lane)) ?? 0;
    return used >= budget.backgroundPerAgent;
  }

  mayStart(lane: string): boolean {
    // One read of each lane for this answer too.
    return this.round(() => this.#mayStart(lane));
  }

  #mayStart(lane: string): boolean {
    const budget = this.#options.budget();
    // Nothing to share out, as on a desktop computer: no read of the other lanes (#11710).
    if (budget === NO_TURN_BUDGET) {
      if (!this.#options.head(lane)) return true;
      const only = this.#machine(lane);
      const room = only === undefined ? 0 : this.#options.room(only);
      if (room <= 0) return false;
      if (room === Number.POSITIVE_INFINITY) return true;
    }
    const running = this.#running();
    let free = budget.total - running.lanes.size;
    // A full server and an empty queue are the usual answers, so they come before the read of the
    // other queues: that read costs more with each agent and each message (#11710).
    if (free <= 0) return false;
    // A lane with nothing to start uses no slot: its drain only does the work of an empty queue.
    if (!this.#options.head(lane)) return true;
    const machine = this.#machine(lane);
    if (machine === undefined || this.#options.room(machine) <= 0) return false;
    const waiting = this.#waiting(running.lanes);
    const asked = waiting.get(lane) ?? this.#waitingLane(lane);
    if (!asked) return true;
    const busy = this.#backgroundCounted(budget);
    const ofAgent = new Map(busy.ofAgent);
    let backgroundFree = Math.min(budget.background - busy.background, budget.startsAtOnce - busy.backgroundStarts);
    /** The places of each machine that the lanes ahead take. */
    const taken = new Map<string | null, number>();
    const ordered = [...waiting.values(), ...(waiting.has(lane) ? [] : [asked])].sort((left, right) =>
      startsBefore(left, right) ? -1 : 1,
    );
    for (const candidate of ordered) {
      if (free <= 0) return false;
      const at = candidate.machine;
      const ahead = at === undefined ? 0 : (taken.get(at) ?? 0);
      // Background work leaves the last place of a machine that runs a turn for a person.
      const room = at === undefined ? 0 : this.#options.room(at) - ahead;
      const needed =
        candidate.person || room === Number.POSITIVE_INFINITY || (ahead === 0 && !this.#runsOn(at)) ? 1 : 2;
      const counted = !candidate.person && (!budget.homeOnly || at === null);
      const agent = this.#options.agentId(candidate.lane);
      const used = ofAgent.get(agent) ?? 0;
      if (
        at === undefined ||
        room < needed ||
        (counted && (backgroundFree <= 0 || used >= budget.backgroundPerAgent))
      ) {
        if (candidate === asked) return false;
        continue;
      }
      if (candidate === asked) return true;
      if (counted) {
        backgroundFree -= 1;
        ofAgent.set(agent, used + 1);
      }
      taken.set(at, ahead + 1);
      free -= 1;
    }
    return false;
  }

  /** The background turns that run and count against the budget. */
  #backgroundCounted(budget: TurnBudget): BackgroundTurns {
    const running = this.#running();
    // With no number to reach, the machine of each running lane needs no read.
    if (!budget.homeOnly || budget.startsAtOnce === Number.POSITIVE_INFINITY) return running;
    if (this.#round?.homeBackground) return this.#round.homeBackground;
    const read: BackgroundTurns = { background: 0, backgroundStarts: 0, ofAgent: new Map() };
    for (const lane of running.lanes) {
      if (this.#options.runsForPerson(lane) || this.#machine(lane) !== null) continue;
      this.#count(read, lane);
    }
    if (this.#round) this.#round.homeBackground = read;
    return read;
  }

  #count(into: BackgroundTurns, lane: string): void {
    into.background += 1;
    if (this.#options.isStarting(lane)) into.backgroundStarts += 1;
    const agent = this.#options.agentId(lane);
    into.ofAgent.set(agent, (into.ofAgent.get(agent) ?? 0) + 1);
  }

  #machine(lane: string): LaneMachine {
    const read = this.#round?.machines;
    if (read?.has(lane)) return read.get(lane);
    const machine = this.#options.machine(lane);
    read?.set(lane, machine);
    return machine;
  }

  #runsOn(machine: LaneMachine): boolean {
    const round = this.#round;
    const busy = round?.busyMachines ?? new Set([...this.#running().lanes].map((lane) => this.#machine(lane)));
    if (round) round.busyMachines = busy;
    return busy.has(machine);
  }

  #running(): RunningLanes {
    if (this.#round?.running) return this.#round.running;
    const { isRunning, lanes, runsForPerson } = this.#options;
    const read: RunningLanes = { lanes: new Set(), background: 0, backgroundStarts: 0, ofAgent: new Map() };
    for (const lane of lanes()) {
      if (!isRunning(lane)) continue;
      read.lanes.add(lane);
      if (!runsForPerson(lane)) this.#count(read, lane);
    }
    if (this.#round) this.#round.running = read;
    return read;
  }

  #waiting(running: ReadonlySet<string>): Map<string, WaitingLane> {
    if (this.#round?.waiting) return this.#round.waiting;
    const read = new Map<string, WaitingLane>();
    for (const lane of this.#options.lanes()) {
      if (running.has(lane) || !this.#options.isWaiting(lane)) continue;
      const waiting = this.#waitingLane(lane);
      if (waiting) read.set(lane, waiting);
    }
    if (this.#round) this.#round.waiting = read;
    return read;
  }

  #waitingLane(lane: string): WaitingLane | null {
    const delivery = this.#options.head(lane);
    if (!delivery) return null;
    const personSince = this.#options.personWaitsSince(lane);
    return {
      lane,
      person: personSince !== null,
      since: personSince ?? delivery.createdAt,
      machine: this.#machine(lane),
    };
  }
}

interface WaitingLane {
  lane: string;
  person: boolean;
  /** The time that gives the lane its place among the lanes of its group. */
  since: string;
  machine: LaneMachine;
}

interface BackgroundTurns {
  background: number;
  backgroundStarts: number;
  ofAgent: Map<string, number>;
}

interface RunningLanes extends BackgroundTurns {
  lanes: Set<string>;
}

interface RoundReads {
  running: RunningLanes | null;
  waiting: Map<string, WaitingLane> | null;
  homeBackground?: BackgroundTurns;
  machines: Map<string, LaneMachine>;
  busyMachines?: Set<LaneMachine>;
}

function startsBefore(left: WaitingLane, right: WaitingLane): boolean {
  if (left.person !== right.person) return left.person;
  if (left.since !== right.since) return left.since < right.since;
  return left.lane < right.lane;
}
