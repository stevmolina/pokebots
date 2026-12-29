import type { AgentTaskReadState, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import {
  AGENT_TASKS_SUMMARIES_LIMIT,
  AGENT_TASKS_SUMMARIES_ROUTES,
  type AgentTasksSummaries,
  type AgentTasksSummariesRequest,
  decodeAgentTasksSummaries,
  mergeAgentTasksSummariesEntry,
} from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import { sourceText } from "@pokebots/i18n/source";
import { readAgentThreadAccounts, type TeamApiRequest } from "./team-api-requests";

/** The agents that change in this time go in one request. */
const COLLECT_MS = 30;
/** How long the read marks of a list wait for the caller that asks for them after the list. */
const READS_KEPT_MS = 5_000;

export interface AgentThreadListRoutes {
  /** The host serves `agent-tasks-summaries-v1`. Read at each request. */
  paged(): boolean;
  /** The older route of the list also gives the read marks. Read at each request. */
  readsWithList(): boolean;
  /**
   * The caller asks for the read marks after it has the list, so the marks of the list wait for it. A caller
   * that asks for both together leaves this out: its later question is then always a new read.
   */
  readsAfterList?: boolean;
  /** One page of `agent-tasks-summaries-v1`. */
  page(request: AgentTasksSummariesRequest): Promise<AgentTasksSummaries>;
  /** The list of one agent on the older routes, with the read marks when the answer has them. */
  list(agentId: string): Promise<{ snapshot: AgentTasksSnapshot; reads?: readonly AgentTaskReadState[] }>;
  /**
   * The request for the accounts that threads chose, or null when the host does not serve
   * `agent-thread-account-v1` or this member is no owner or admin. Read at each request.
   */
  accounts?(): TeamApiRequest | null;
  /** The read marks of one agent on their own route. */
  reads(agentId: string): Promise<readonly AgentTaskReadState[]>;
}

/** One page. Send it only to a host that serves `agent-tasks-summaries-v1`. */
export function readAgentTasksSummaries(
  request: TeamApiRequest,
  { agentIds, cursor }: AgentTasksSummariesRequest,
): Promise<AgentTasksSummaries> {
  return request("POST", AGENT_TASKS_SUMMARIES_ROUTES.list, decodeAgentTasksSummaries, {
    ...(agentIds && { agentIds }),
    ...(cursor !== undefined && { cursor }),
  });
}

type ThreadList = Awaited<ReturnType<AgentThreadListRoutes["list"]>>;

interface Answer {
  snapshot?: AgentTasksSnapshot;
  reads?: readonly AgentTaskReadState[] | undefined;
}

/** One read of an agent, for each caller that asked before it went out. */
class AgentRead {
  /** A caller wants the list, not only the read marks. */
  listed = false;
  /** A caller waits for the read marks, so they are not kept for a later one. */
  readsWanted = false;
  /** The person moved a read mark after this read went out, so its marks can be old. */
  marked = false;
  readonly answer: Promise<Answer>;
  settle!: (answer: Answer | Promise<Answer>) => void;
  fail!: (error: unknown) => void;

  constructor() {
    this.answer = new Promise((resolve, reject) => {
      this.settle = resolve;
      this.fail = reject;
    });
  }
}

/**
 * The side-thread lists and read marks of the agents of one host. A sidebar asks for each agent on its own.
 * On a host with `agent-tasks-summaries-v1`, the calls go out together: one page after the other, and an
 * agent that changed meanwhile goes to the front of the next page. A call never gets an answer that the
 * host was asked for before the call. On an older host, each agent has its own request as before, and the
 * marks that come with a list answer the next question for them.
 *
 * It keeps no list. The caller drops an answer that is late, as it did for one request for each agent.
 */
export class AgentThreadLists {
  readonly #routes: AgentThreadListRoutes;
  /** The reads that did not go out, the next one first. */
  #waiting = new Map<string, AgentRead>();
  readonly #out = new Map<string, Set<AgentRead>>();
  readonly #keptReads = new Map<string, { reads: readonly AgentTaskReadState[]; until: number }>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #paging = false;

  constructor(routes: AgentThreadListRoutes) {
    this.#routes = routes;
  }

  async listTasks(agentId: string): Promise<AgentTasksSnapshot> {
    const read = this.#ask(agentId);
    read.listed = true;
    const { snapshot } = await read.answer;
    if (!snapshot) throw new Error(sourceText("error.team.agentNotFound"));
    return snapshot;
  }

  async listTaskReads(agentId: string): Promise<readonly AgentTaskReadState[]> {
    const kept = this.#keptReads.get(agentId);
    this.#keptReads.delete(agentId);
    // A newer list that waits also gives newer marks.
    if (kept && Date.now() <= kept.until && !this.#waiting.has(agentId)) return kept.reads;
    if (!this.#routes.paged() && !this.#routes.readsWithList()) return this.#routes.reads(agentId);
    const read = this.#ask(agentId);
    read.readsWanted = true;
    const { reads } = await read.answer;
    return reads ?? this.#routes.reads(agentId);
  }

  /** Runs a change of the read marks or threads of an agent. The marks read before its end are not used. */
  async change<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    this.#dropReads(agentId);
    try {
      return await run();
    } finally {
      this.#dropReads(agentId);
    }
  }

  #dropReads(agentId: string): void {
    this.#keptReads.delete(agentId);
    for (const read of this.#out.get(agentId) ?? []) read.marked = true;
  }

  #ask(agentId: string): AgentRead {
    const waiting = this.#waiting.get(agentId);
    if (waiting) return waiting;
    const read = new AgentRead();
    this.#waiting.set(agentId, read);
    this.#timer ??= setTimeout(
      () => {
        this.#timer = undefined;
        this.#send();
      },
      this.#routes.paged() ? COLLECT_MS : 0,
    );
    return read;
  }

  #send(): void {
    // The page that is out takes the new reads with it when it ends.
    if (this.#paging) return;
    if (this.#routes.paged()) void this.#sendPages();
    else this.#sendEach();
  }

  #sendEach(): void {
    const reads = this.#waiting;
    this.#waiting = new Map();
    for (const [agentId, read] of reads) this.#sendOne(agentId, read);
  }

  #sendOne(agentId: string, read: AgentRead): void {
    this.#started(agentId, read);
    const answer: Promise<Answer> = read.listed
      ? this.#routes.list(agentId).then(async (list) => (await this.#withAccounts([list]))[0] ?? list)
      : this.#routes.reads(agentId).then((reads) => ({ reads }));
    answer.then(
      (value) => this.#finish(agentId, read, value),
      (error) => this.#fail(agentId, read, error),
    );
  }

  async #sendPages(): Promise<void> {
    this.#paging = true;
    let cursor: string | undefined;
    while (this.#waiting.size > 0 && this.#routes.paged()) {
      const sent = new Map([...this.#waiting].slice(0, AGENT_TASKS_SUMMARIES_LIMIT - 1));
      for (const agentId of sent.keys()) this.#waiting.delete(agentId);
      const [only] = sent;
      // The marks of one agent are a small answer, and its list is not.
      if (sent.size === 1 && only && !only[1].listed) {
        this.#sendOne(...only);
        continue;
      }
      for (const [agentId, read] of sent) this.#started(agentId, read);
      // The page starts after the cursor, so the cursor goes before the agents that still wait.
      const after = cursor !== undefined && !sent.has(cursor) ? cursor : undefined;
      try {
        const page = await this.#routes.page({
          agentIds: [...(after === undefined ? [] : [after]), ...sent.keys()],
          ...(after === undefined ? {} : { cursor: after }),
        });
        this.#takePage(sent, page, await this.#withAccounts(page.agents.map(mergeAgentTasksSummariesEntry)));
        cursor = page.nextCursor;
      } catch (error) {
        for (const [agentId, read] of sent) this.#fail(agentId, read, error);
        cursor = undefined;
      }
    }
    this.#paging = false;
    if (this.#waiting.size > 0) this.#sendEach();
  }

  /** Takes the agents of a page out of `sent`. The agents after the page wait again, behind the new reads. */
  #takePage(sent: Map<string, AgentRead>, page: AgentTasksSummaries, lists: readonly ThreadList[]): void {
    const covered = [...sent.keys()];
    const end = page.nextCursor === undefined ? covered.length : covered.indexOf(page.nextCursor) + 1;
    if (end === 0) throw new Error(sourceText("error.remote.invalidData"));
    for (const list of lists) {
      const { agentId } = list.snapshot;
      const read = sent.get(agentId);
      if (!read) continue;
      sent.delete(agentId);
      this.#finish(agentId, read, list);
    }
    for (const agentId of page.omitted) {
      const read = sent.get(agentId);
      if (!read) continue;
      sent.delete(agentId);
      this.#ended(agentId, read);
      this.#sendOne(agentId, read);
    }
    // The host does not name an agent that this member cannot see.
    for (const agentId of covered.slice(0, end)) {
      const read = sent.get(agentId);
      if (!read) continue;
      sent.delete(agentId);
      this.#fail(agentId, read, new Error(sourceText("error.team.agentNotFound")));
    }
    for (const [agentId, read] of sent) {
      this.#ended(agentId, read);
      const newer = this.#waiting.get(agentId);
      if (newer) {
        newer.listed ||= read.listed;
        newer.readsWanted ||= read.readsWanted;
        read.settle(newer.answer);
      } else {
        read.marked = false;
        this.#waiting.set(agentId, read);
      }
    }
    sent.clear();
  }

  /** The lists with the accounts that threads chose. Without them, the threads still show. */
  async #withAccounts<List extends ThreadList>(lists: readonly List[]): Promise<readonly List[]> {
    const request = this.#routes.accounts?.();
    if (!request) return lists;
    try {
      return await readAgentThreadAccounts(request, lists);
    } catch {
      return lists;
    }
  }

  #started(agentId: string, read: AgentRead): void {
    const out = this.#out.get(agentId);
    if (out) out.add(read);
    else this.#out.set(agentId, new Set([read]));
  }

  #ended(agentId: string, read: AgentRead): void {
    const out = this.#out.get(agentId);
    out?.delete(read);
    if (out?.size === 0) this.#out.delete(agentId);
  }

  #finish(agentId: string, read: AgentRead, answer: Answer): void {
    this.#ended(agentId, read);
    const reads = read.marked ? undefined : answer.reads;
    if (reads && !read.readsWanted && this.#routes.readsAfterList)
      this.#keptReads.set(agentId, { reads, until: Date.now() + READS_KEPT_MS });
    read.settle({ ...answer, reads });
  }

  #fail(agentId: string, read: AgentRead, error: unknown): void {
    this.#ended(agentId, read);
    read.fail(error);
  }
}
