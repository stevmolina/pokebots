import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";

import type { AgentService } from "../backend/agent-service";
import type { PullRequestRef } from "../backend/agent-tasks/thread-pull-requests";
import type { PullRequestDetails } from "./thread-auto-archive";

type ReleaseFact = {
  agentId: string;
  threadId: string;
  storageThreadId: string;
  parentStorageId?: string | undefined;
  activityAt: number;
  userAt: number;
  launchedAt?: number | undefined;
};
const VERIFIED_WORK_TYPES = ["ship-feature", "verify-deployment", "recover-failure", "deliver-proof"] as const;
type WorkType = (typeof VERIFIED_WORK_TYPES)[number];
type WorkState = "pending" | "failed" | "verified" | "waiting" | "approval" | "canceled";
type Work = {
  workflow: string;
  type: WorkType;
  ownerAgent: string;
  ownerTask: string;
  workerAgent: string;
  workerTask: string;
  build: string;
  target: string;
  run: string;
  started: number;
  updated: number;
  state: WorkState;
  retries: number;
  events: string[];
  wakes: string[];
  delivered: string[];
  waited: number;
  handoffs: number;
  reopens: number;
  pullRequest: "none" | "open" | "merged" | "closed";
  humanAnswers?: string[];
  automatic?: boolean;
  proof?: string;
  installed?: number;
  successfulFlow?: number;
  finished?: number;
  waitingSince?: number;
};
type Data = { version: 1; jobs: Work[]; enabledAt?: Record<string, number>; policy: Record<string, boolean> };
const id = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const revision = /^[a-f0-9]{9}(?:[a-f0-9]{31})?$/;
const minute = 60_000;

function isWorkType(value: string): value is WorkType {
  return VERIFIED_WORK_TYPES.some((type) => type === value);
}

function isPullRequestState(value: string): value is Work["pullRequest"] {
  return value === "open" || value === "merged" || value === "closed";
}

function isData(value: unknown): value is Data {
  return (
    isDynamicRecord(value) &&
    value.version === 1 &&
    Array.isArray(value.jobs) &&
    value.jobs.every(
      (job) =>
        isDynamicRecord(job) &&
        typeof job.workflow === "string" &&
        typeof job.ownerAgent === "string" &&
        typeof job.ownerTask === "string" &&
        typeof job.run === "string" &&
        typeof job.state === "string" &&
        Array.isArray(job.events),
    ) &&
    isDynamicRecord(value.policy) &&
    Object.values(value.policy).every((enabled) => typeof enabled === "boolean")
  );
}

function parseData(text: string): Data {
  const value = JSON.parse(text);
  if (!isData(value)) throw new Error("Invalid verified work store");
  return value;
}

/** Local operator state. A caller can report facts, but cannot assert that a flow passed. */
export class VerifiedWork {
  private snapshot: Data;
  private delayed = false;
  private get data(): Data {
    if (this.delayed && existsSync(this.file)) {
      this.snapshot = parseData(readFileSync(this.file, "utf8"));
      this.delayed = false;
    }
    return this.snapshot;
  }
  private required = new Map<string, string>();
  private delivering = false;
  constructor(
    private file: string,
    private target: string,
    private runningRevision: string,
    private now = Date.now,
  ) {
    if (!id.test(target) || !revision.test(runningRevision)) throw new Error("Invalid verified work environment");
    const index = `${file}.required`;
    if (existsSync(index)) {
      const saved = JSON.parse(readFileSync(index, "utf8"));
      if (!isDynamicRecord(saved)) throw new Error("Invalid task requirements");
      for (const [key, value] of Object.entries(saved)) {
        if (typeof value !== "string") throw new Error("Invalid task requirement");
        this.required.set(key, value);
      }
    }
    this.delayed = this.required.size > 0 && !existsSync(file);
    this.snapshot = existsSync(file) ? parseData(readFileSync(file, "utf8")) : { version: 1, jobs: [], policy: {} };
  }
  private save(next: Data): void {
    if (this.delayed) throw new Error("Verification store unavailable");
    // Write membership first. A crash before the matching run arrives keeps this task open.
    const required = new Map(this.required);
    for (const job of next.jobs.slice(this.data.jobs.length))
      required.set(`${job.ownerAgent}:${job.ownerTask}`, job.run);
    if ([...required].some(([key, value]) => this.required.get(key) !== value)) {
      this.persist(`${this.file}.required`, Object.fromEntries(required));
      this.required = required;
    }
    this.persist(this.file, next);
    this.snapshot = next;
  }
  private persist(file: string, next: unknown): void {
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: "wx" });
    const descriptor = openSync(temporary, "r");
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, file);
    const directory = openSync(dirname(this.file), "r");
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  }
  settlementFact<T extends { agentId: string; threadId: string }>(fact: T) {
    return { ...fact, verification: this.status(fact.agentId, fact.threadId) };
  }
  status(agent: string, task: string): "pending" | "failed" | "verified" | undefined {
    const work = this.data.jobs.findLast((job) => job.ownerAgent === agent && job.ownerTask === task);
    const expected = this.required.get(`${agent}:${task}`);
    if (expected && work?.run !== expected) return "pending";
    if (!work || work.state === "canceled") return undefined;
    if (work.state === "verified" && work.build === this.runningRevision && work.target === this.target)
      return "verified";
    return work.state === "failed" ? "failed" : "pending";
  }
  observeApproval(service: AgentService, approval: Parameters<NonNullable<AgentService["onHumanApproval"]>>[0]) {
    const task = service
      .threadSettlementFacts(new Set([approval.agentId]))
      .find((f) => f.storageThreadId === approval.threadId)?.threadId;
    if (task) this.observeHumanAnswer(approval.agentId, task, `${approval.turnId}:${approval.requestId}`);
  }
  observeHumanAnswer(agent: string, task: string, key: string) {
    const next = structuredClone(this.data);
    const job = next.jobs.findLast(
      (j) =>
        !j.finished &&
        ((j.ownerAgent === agent && j.ownerTask === task) || (j.workerAgent === agent && j.workerTask === task)),
    );
    if (!job || job.humanAnswers?.includes(key)) return;
    job.humanAnswers ??= [];
    job.humanAnswers.push(key);
    this.save(next);
  }
  releaseSince(agent: string) {
    const key = [`${agent}:release`, `${agent}:default`, "default:release", "default:default"].find((k) =>
      Object.hasOwn(this.data.policy, k),
    );
    return key && this.data.policy[key] ? this.data.enabledAt?.[key] : undefined;
  }
  enrollRelease(agent: string, task: string, openedAt: number) {
    const since = this.releaseSince(agent);
    if (since === undefined || openedAt < since) return;
    if (this.required.has(`${agent}:${task}`)) {
      const previous = this.data.jobs.findLast((j) => j.ownerAgent === agent && j.ownerTask === task);
      if (!previous?.finished || openedAt <= previous.finished) return;
    }
    this.apply(
      new URLSearchParams({
        agent,
        task,
        action: "start",
        workflow: "release",
        type: "ship-feature",
        target: this.target,
        build: this.runningRevision,
        event: `pr-open-${openedAt}`,
      }),
      true,
    );
  }
  releases(
    facts: readonly ReleaseFact[],
    read: (id: string, at: number) => PullRequestRef[] | null,
    repository = "stevmolina/pokebots",
  ) {
    const roots = new Map<string, { agent: string; task: string; refs: PullRequestRef[] }>();
    const byId = new Map(facts.map((f) => [f.storageThreadId, f]));
    for (const fact of facts) {
      const since = this.releaseSince(fact.agentId);
      if (since === undefined || fact.activityAt < since) continue;
      let root = fact;
      const seen = new Set<string>();
      while (root.parentStorageId && !seen.has(root.storageThreadId)) {
        seen.add(root.storageThreadId);
        const parent = byId.get(root.parentStorageId);
        if (!parent || parent.agentId !== root.agentId || root.userAt > 0 || (root.launchedAt ?? 0) < parent.userAt)
          break;
        root = parent;
      }
      const refs = (read(fact.storageThreadId, fact.activityAt) ?? []).filter(
        (r) =>
          r.openedAt !== undefined &&
          r.openedAt >= Math.max(since, root.userAt, fact.userAt) &&
          `${r.owner}/${r.repo}`.toLowerCase() === repository,
      );
      if (!refs.length) continue;
      const group = roots.get(root.storageThreadId) ?? { agent: root.agentId, task: root.threadId, refs: [] };
      group.refs.push(...refs);
      roots.set(root.storageThreadId, group);
    }
    for (const { agent, task, refs } of roots.values())
      this.enrollRelease(agent, task, Math.max(...refs.map((r) => r.openedAt ?? 0)));
    return [...roots.values()];
  }
  async syncRelease(
    group: { agent: string; task: string; refs: PullRequestRef[] },
    read: (ref: PullRequestRef) => Promise<PullRequestDetails>,
  ) {
    const { agent, task, refs } = group;
    if (!this.requiresPullRequest(agent, task)) return;
    const details = await Promise.all(refs.map(read));
    if (!details.length || details.some((d) => d.state === "unknown")) return;
    const state = details.some((d) => d.state === "open")
      ? "open"
      : details.every((d) => d.state === "merged")
        ? "merged"
        : "closed";
    const latest = details.sort((a, b) => (b.mergedAt ?? 0) - (a.mergedAt ?? 0))[0];
    this.observePullRequest(agent, task, state, `pr-${state}-${latest?.mergedAt ?? 0}-${refs.length}`);
    if (state === "merged" && latest?.mergeSha) this.observeInstallation(agent, task, latest.mergeSha);
  }
  observeInstallation(agent: string, task: string, sha: string) {
    const job = this.data.jobs.findLast((j) => j.ownerAgent === agent && j.ownerTask === task);
    if (
      job?.state !== "pending" ||
      job.pullRequest !== "merged" ||
      job.installed ||
      !/^[a-f0-9]{40}$/.test(sha) ||
      !sha.startsWith(this.runningRevision)
    )
      return;
    if (!job.automatic && job.build !== this.runningRevision) return;
    const next = structuredClone(this.data);
    const row = next.jobs.find((j) => j.run === job.run);
    if (!row) return;
    row.build = this.runningRevision;
    row.installed = row.updated = this.now();
    row.wakes.push(`installed-${sha}-${row.retries}`);
    this.save(next);
  }
  /** Takes a durable result from the real task runtime and routes it to the root owner. */
  observeTaskOutcome(
    agent: string,
    task: string,
    outcome: "completed" | "failed" | "interrupted",
    event: string,
  ): void {
    const work = this.data.jobs.findLast(
      (job) =>
        !job.finished &&
        job.workerAgent === agent &&
        job.workerTask === task &&
        !["waiting", "approval"].includes(job.state),
    );
    if (work?.state !== "pending" || (outcome === "completed" && (!work.installed || work.successfulFlow))) return;
    this.apply(
      new URLSearchParams({
        action: outcome === "completed" ? "flow-succeeded" : "failed",
        agent: work.ownerAgent,
        task: work.ownerTask,
        workflow: work.workflow,
        run: work.run,
        event,
      }),
    );
  }
  requiresPullRequest(agent: string, task: string): boolean {
    return this.data.jobs.some(
      (job) => !job.finished && job.ownerAgent === agent && job.ownerTask === task && job.type === "ship-feature",
    );
  }
  /** Takes a state read from the host's GitHub adapter. */
  observePullRequest(agent: string, task: string, state: "open" | "merged" | "closed", event: string): void {
    const work = this.data.jobs.findLast(
      (job) => !job.finished && job.ownerAgent === agent && job.ownerTask === task && job.type === "ship-feature",
    );
    if (work?.state !== "pending" || work.pullRequest === state) return;
    this.apply(
      new URLSearchParams({
        action: "pull-request",
        agent,
        task,
        workflow: work.workflow,
        run: work.run,
        event,
        state,
      }),
    );
  }
  async tick(
    state: (agent: string, task: string) => string | undefined,
    deliver: (agent: string, task: string, event: string, text: string) => Promise<void>,
  ): Promise<void> {
    if (this.delivering) return;
    this.delivering = true;
    try {
      for (const row of this.data.jobs.filter((job) => !job.finished)) {
        if (["waiting", "approval", "canceled"].includes(row.state)) continue;
        const status = state(row.ownerAgent, row.ownerTask);
        if (!status || ["busy", "needs-user", "limited", "interrupted"].includes(status)) continue;
        if (
          row.state === "pending" &&
          this.now() - row.updated >= 15 * minute &&
          row.wakes.every((event) => row.delivered.includes(event))
        )
          this.apply(
            new URLSearchParams({
              action: "stall",
              agent: row.ownerAgent,
              task: row.ownerTask,
              workflow: row.workflow,
              run: row.run,
              event: `stall-${Math.floor(this.now() / (15 * minute))}`,
            }),
          );
        const current = this.data.jobs.find((job) => job.run === row.run);
        const event = current?.wakes.find((candidate) => !current.delivered.includes(candidate));
        if (!current || !event) continue;
        const text = event.startsWith("installed-")
          ? `Running build ${current.build} matches the merge. Run verify-deployment and deliver-proof for run ${current.run}.`
          : current.state === "failed"
            ? current.retries >= 3
              ? "Retry limit reached. Report the unresolved issue."
              : "Verification failed or stalled. Use recover-failure. Check the cause before a safe retry."
            : "A worker returned. Review the result. Then verify the deployment and deliver proof.";
        await deliver(current.ownerAgent, current.ownerTask, `${current.run}-${event}`, text);
        const next = structuredClone(this.data);
        const saved = next.jobs.find((job) => job.run === current.run);
        if (saved && !saved.delivered.includes(event)) {
          saved.delivered.push(event);
          this.save(next);
        }
      }
    } finally {
      this.delivering = false;
    }
  }
  report(): Record<string, number | string> {
    const now = this.now(),
      jobs = this.data.jobs,
      active = jobs.filter((job) => !job.finished);
    const done = jobs.filter((job) => job.state === "verified"),
      week = jobs.filter((job) => now - job.updated < 7 * 24 * 60 * minute);
    return {
      verifiedOutcomes: done.length,
      unresolved: active.length,
      dailyUnresolved: active.filter((job) => now - job.started >= 24 * 60 * minute).length,
      weeklyRepeatedFailures: week.filter((job) => job.retries >= 2).length,
      weeklyOverlap: week.filter((job, index) =>
        week
          .slice(0, index)
          .some(
            (other) =>
              other.workflow === job.workflow && other.target === job.target && (other.finished ?? now) > job.started,
          ),
      ).length,
      cycleMs: done.reduce((total, job) => total + (job.finished ?? now) - job.started, 0),
      waitMs: jobs.reduce((total, job) => total + job.waited + (job.waitingSince ? now - job.waitingSince : 0), 0),
      interventions: jobs.reduce((n, j) => n + (j.humanAnswers?.length ?? 0), 0),
      retries: jobs.reduce((total, job) => total + job.retries, 0),
      handoffs: jobs.reduce((total, job) => total + job.handoffs, 0),
      reopens: jobs.reduce((total, job) => total + job.reopens, 0),
      attentionTime: "unavailable",
    };
  }
  apply(input: URLSearchParams, automatic = false): Record<string, string> {
    const get = (key: string) => {
      const value = input.get(key);
      if (!value || !id.test(value)) throw new Error(`Invalid ${key}`);
      return value;
    };
    const action = get("action"),
      now = this.now(),
      next = structuredClone(this.data);
    const agent = get("agent"),
      workflow = get("workflow"),
      policyKey = `${agent}:${workflow}`;
    if (action === "policy") {
      const enabled = get("enabled");
      if (!["yes", "no"].includes(enabled)) throw new Error("Use yes or no");
      if (enabled === "yes" && !next.policy[policyKey]) {
        next.enabledAt ??= {};
        next.enabledAt[policyKey] = now;
      }
      next.policy[policyKey] = enabled === "yes";
      this.save(next);
      return { enabled };
    }
    const task = get("task"),
      event = get("event");
    let job = next.jobs.findLast((candidate) => candidate.ownerAgent === agent && candidate.ownerTask === task);
    if (action === "start") {
      const enabled =
        next.policy[policyKey] ??
        next.policy[`${agent}:default`] ??
        next.policy[`default:${workflow}`] ??
        next.policy["default:default"] ??
        false;
      if (!enabled) throw new Error("Workflow disabled");
      if (job?.events.includes(event)) return { run: job.run, state: job.state };
      if (job && !job.finished) throw new Error("Already running");
      const build = get("build"),
        type = get("type");
      if (!revision.test(build) || !isWorkType(type) || get("target") !== this.target)
        throw new Error("Invalid work start");
      job = {
        workflow,
        type,
        automatic,
        ownerAgent: agent,
        ownerTask: task,
        workerAgent: agent,
        workerTask: task,
        build,
        target: this.target,
        run: randomUUID(),
        started: now,
        updated: now,
        state: "pending",
        retries: 0,
        events: [event],
        wakes: [],
        delivered: [],
        waited: 0,
        handoffs: 0,
        reopens: 0,
        pullRequest: "none",
        humanAnswers: [],
      };
      next.jobs.push(job);
    } else {
      if (!job || job.workflow !== workflow || get("run") !== job.run) throw new Error("No current run");
      if (job.events.includes(event)) return { run: job.run, state: job.state };
      if (job.finished && !(action === "reopen" && job.state === "verified")) throw new Error("Run ended");
      if (["waiting", "approval"].includes(job.state) && !["resume", "cancel"].includes(action))
        throw new Error("Work is paused");
      if (job.state === "failed" && ["wait", "approval"].includes(action)) throw new Error("Retry required");
      if (job.waitingSince !== undefined) {
        job.waited += now - job.waitingSince;
        delete job.waitingSince;
      }
      switch (action) {
        case "cancel":
          job.state = "canceled";
          job.finished = now;
          job.wakes = [];
          break;
        case "wait":
        case "approval":
          job.state = action === "wait" ? "waiting" : "approval";
          job.waitingSince = now;
          break;
        case "resume":
          if (!["waiting", "approval"].includes(job.state)) throw new Error("Work is not paused");
          job.state = "pending";
          break;
        case "reopen":
          if (job.state !== "verified") throw new Error("Work is not verified");
          delete job.finished;
          delete job.proof;
          delete job.installed;
          delete job.successfulFlow;
          job.pullRequest = "none";
          job.reopens++;
          job.state = "pending";
          break;
        case "installed":
          if (
            job.automatic ||
            job.state !== "pending" ||
            this.runningRevision !== job.build ||
            job.target !== this.target
          )
            throw new Error("Wrong running build");
          job.installed = now;
          delete job.successfulFlow;
          break;
        case "delegate":
          job.workerAgent = get("workerAgent");
          job.workerTask = get("workerTask");
          job.handoffs++;
          break;
        case "return":
          job.workerAgent = job.ownerAgent;
          job.workerTask = job.ownerTask;
          job.wakes.push(event);
          break;
        case "pull-request": {
          const state = get("state");
          if (!isPullRequestState(state)) throw new Error("Invalid pull request state");
          job.pullRequest = state;
          if (state !== "open") job.wakes.push(event);
          break;
        }
        case "flow-succeeded":
          if (!job.installed || job.installed < job.started || job.state !== "pending")
            throw new Error("No matching installation");
          job.successfulFlow = now;
          job.wakes.push(event);
          break;
        case "failed":
        case "stall":
          job.state = "failed";
          delete job.installed;
          delete job.successfulFlow;
          job.wakes.push(event);
          break;
        case "retry":
          if (job.state !== "failed" || job.retries >= 3 || get("safe") !== "yes") throw new Error("Retry denied");
          job.retries++;
          job.state = "pending";
          delete job.installed;
          delete job.successfulFlow;
          break;
        case "verify": {
          if (
            !job.installed ||
            !job.successfulFlow ||
            job.successfulFlow < job.installed ||
            job.state !== "pending" ||
            this.runningRevision !== job.build ||
            job.target !== this.target ||
            (job.type === "ship-feature" && job.pullRequest !== "merged")
          )
            throw new Error("Current installed flow is incomplete");
          const proof = get("proof");
          const proofPath = `${this.file}.${proof}.json`;
          const proofFile = lstatSync(proofPath);
          if (!proofFile.isFile() || proofFile.size > 64 * 1024 || (proofFile.mode & 0o077) !== 0)
            throw new Error("Unsafe flow evidence");
          const report = JSON.parse(readFileSync(proofPath, "utf8"));
          if (
            report.run !== job.run ||
            report.agent !== agent ||
            report.task !== task ||
            report.target !== job.target ||
            report.build !== job.build ||
            report.workflow !== workflow ||
            !Number.isSafeInteger(report.at) ||
            report.at < job.successfulFlow ||
            report.at > now ||
            report.exitCode !== 0 ||
            !Array.isArray(report.checks) ||
            report.checks.length === 0 ||
            !report.checks.every(
              (check: { name?: unknown; passed?: unknown }) =>
                typeof check.name === "string" && id.test(check.name) && check.passed === true,
            )
          )
            throw new Error("Missing successful flow evidence");
          job.proof = proof;
          job.state = "verified";
          job.finished = now;
          job.wakes = [];
          break;
        }
        default:
          throw new Error("Unknown action");
      }
      job.updated = now;
      job.events.push(event);
    }
    this.save(next);
    return { run: job.run, state: job.state };
  }
}
