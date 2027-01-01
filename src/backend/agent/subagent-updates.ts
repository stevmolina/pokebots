import {
  CONVERSATION_SUBAGENT_STEP_LIMIT,
  type ConversationSubagent,
  type ConversationSubagentStatus,
  type ConversationSubagentStep,
  type ConversationSubagentStepKind,
  clampConversationSubagents,
  isConversationSubagents,
} from "@pokebots/contracts/ipc";
import { type DynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import { isRecord } from "../protocol";

/**
 * The notification that carries the subagents of a turn:
 * `{ threadId, turnId, subagents: ConversationSubagent[] }`, always the full list of that turn.
 * A background subagent can end after its turn, so an update can name a turn that has ended.
 */
export const SUBAGENTS_UPDATED_METHOD = "turn/subagents/updated";

/** The subagents in a `turn/subagents/updated` notification, or null. */
export function subagentsFromNotification(params: unknown): ConversationSubagent[] | null {
  if (!isRecord(params) || !isConversationSubagents(params.subagents)) return null;
  return clampConversationSubagents(params.subagents);
}

/** The step that a subagent's tool call shows: the kind gives the icon, the text is the target. */
function subagentToolStep(name: string, input: unknown): { kind: ConversationSubagentStepKind; text: string } {
  const fields = isRecord(input) ? input : {};
  const field = (key: string) => (isString(fields[key]) ? fields[key] : "");
  switch (name) {
    case "Read":
    case "NotebookRead":
      return { kind: "read", text: field("file_path") || field("notebook_path") };
    case "Grep":
    case "Glob":
      return { kind: "search", text: field("pattern") };
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit":
      return { kind: "edit", text: field("file_path") || field("notebook_path") };
    case "Bash":
      return { kind: "command", text: field("command") };
    case "WebSearch":
      return { kind: "web", text: field("query") };
    case "WebFetch":
      return { kind: "web", text: field("url") };
    default:
      return { kind: "tool", text: name };
  }
}

/**
 * Adds a step, or replaces the step with the same id, and keeps only the newest steps, so a long
 * run holds bounded memory. Returns false for a blank step, which is not added.
 */
export function pushSubagentStep(subagent: ConversationSubagent, step: ConversationSubagentStep): boolean {
  const text = step.text.trim();
  if (!text) return false;
  const existing = subagent.steps.findIndex((candidate) => candidate.id === step.id);
  if (existing >= 0) subagent.steps[existing] = { ...step, text };
  else subagent.steps.push({ ...step, text });
  if (subagent.steps.length > CONVERSATION_SUBAGENT_STEP_LIMIT)
    subagent.steps.splice(0, subagent.steps.length - CONVERSATION_SUBAGENT_STEP_LIMIT);
  return true;
}

/** The final report as the last step, unless the subagent already wrote the same text. */
export function pushSubagentReport(subagent: ConversationSubagent, text: string): void {
  const last = subagent.steps.at(-1);
  if (last?.kind === "text" && last.id !== `${subagent.id}:result` && last.text === text.trim()) return;
  pushSubagentStep(subagent, { id: `${subagent.id}:result`, kind: "text", text });
}

/** Ends a subagent once. A later end, such as a tool result after the task notification, keeps the first. */
export function endSubagent(
  subagent: ConversationSubagent,
  status: Exclude<ConversationSubagentStatus, "running">,
  endedAt: string,
  error: string | null = null,
): boolean {
  if (subagent.status !== "running") return false;
  subagent.status = status;
  subagent.endedAt = endedAt;
  if (error) subagent.error = error;
  return true;
}

/** The subagents of one turn, in start order. */
interface SubagentTurn {
  subagents: ConversationSubagent[];
  /** The turn ended. A later `Agent` call can still come while it runs, so its list stays until then. */
  ended: boolean;
}

/**
 * The subagents of one provider session: Claude's `Agent` calls, an ACP agent's subagent tool
 * calls, or OpenCode's child sessions. The state lives with the session, because a background
 * subagent ends after its turn, and the provider then reports it in a turn of its own. A turn's
 * entry goes when the turn ended and none of its subagents still runs.
 */
export interface SubagentState {
  turns: Map<string, SubagentTurn>;
  /** The turn of each subagent, under the subagent's id. */
  turnOf: Map<string, string>;
  /**
   * The subagent's id under another id that an update names: a Claude CLI task id, which
   * `task_updated` names alone, or a nested OpenCode child session, which shows in its top subagent.
   */
  aliases: Map<string, string>;
  /** The text of steps that still stream, under the subagent's id and then the step's id. */
  streams: Map<string, Map<string, string>>;
  /** Claude's subagents by agent id (its task id), kept for the session: `SendMessage` can resume one. */
  agents: Map<string, ClaudeAgentRun>;
  /** The main agent's `SendMessage` calls with no result yet, by tool-use id. */
  sends: Map<string, ClaudeSend>;
}

/** The newest run of one Claude subagent. */
interface ClaudeAgentRun {
  cardId: string;
  runId: string | undefined;
  /** The tool-use id of the first run, which the CLI also names in the messages of each later run. */
  originId: string;
  title: string;
  agentType: string | null;
  turnId: string;
  /** The list of that turn, so a run with no turn of its own joins it without losing its cards. */
  turn: SubagentTurn;
}

/** A `SendMessage` call, which resumes the subagent `to` when the CLI confirms that it did. */
interface ClaudeSend {
  turnId: string;
  to: string;
  summary: string;
  message: string | null;
}

export function newSubagentState(): SubagentState {
  return {
    turns: new Map(),
    turnOf: new Map(),
    aliases: new Map(),
    streams: new Map(),
    agents: new Map(),
    sends: new Map(),
  };
}

const CLAUDE_SUBAGENT_TOOLS = new Set(["Agent", "Task"]);

/** The turn whose list changed and its full list, for one notification. */
export interface SubagentChange {
  turnId: string;
  subagents: ConversationSubagent[];
}

/** The full list of a turn after a change. A turn that ended with no subagent left running is forgotten. */
export function subagentChange(state: SubagentState, turnId: string | undefined): SubagentChange | null {
  const turn = turnId ? state.turns.get(turnId) : undefined;
  if (!turnId || !turn) return null;
  const subagents = clampConversationSubagents(turn.subagents) ?? [];
  if (turn.ended && turn.subagents.every((subagent) => subagent.status !== "running")) {
    state.turns.delete(turnId);
    for (const subagent of turn.subagents) {
      state.turnOf.delete(subagent.id);
      state.streams.delete(subagent.id);
    }
    for (const [alias, id] of state.aliases) if (!state.turnOf.has(id)) state.aliases.delete(alias);
  }
  return { turnId, subagents };
}

/** The subagent with this id, or null when the state does not know it. */
export function subagentFor(state: SubagentState, id: unknown): ConversationSubagent | undefined {
  if (!isString(id)) return undefined;
  const turnId = state.turnOf.get(id);
  return turnId ? state.turns.get(turnId)?.subagents.find((subagent) => subagent.id === id) : undefined;
}

/** Adds a subagent to a turn. The turn's entry starts with its first subagent. */
export function startSubagent(
  state: SubagentState,
  turnId: string,
  subagent: ConversationSubagent,
): SubagentChange | null {
  const turn = state.turns.get(turnId) ?? { subagents: [], ended: false };
  turn.subagents.push(subagent);
  state.turns.set(turnId, turn);
  state.turnOf.set(subagent.id, turnId);
  return subagentChange(state, turnId);
}

/** Removes a subagent that turned out not to be one that Pokebots can follow. */
export function dropSubagent(state: SubagentState, id: string): SubagentChange | null {
  const turnId = state.turnOf.get(id);
  const turn = turnId ? state.turns.get(turnId) : undefined;
  if (!turnId || !turn) return null;
  turn.subagents = turn.subagents.filter((subagent) => subagent.id !== id);
  state.turnOf.delete(id);
  state.streams.delete(id);
  return subagentChange(state, turnId);
}

/**
 * Starts a subagent for an `Agent` call of the main agent. A `SendMessage` call is kept until the CLI
 * confirms that it resumed a subagent: it can also go to one that runs, or to no one.
 */
export function foldClaudeSubagentCall(
  state: SubagentState,
  turnId: string,
  call: { id: string; name: string; input: unknown },
  now: string,
): SubagentChange | null {
  const input = isRecord(call.input) ? call.input : {};
  if (call.name === "SendMessage" && isString(input.to))
    state.sends.set(call.id, {
      turnId,
      to: input.to,
      summary: isString(input.summary) ? input.summary : "",
      message: isString(input.message) ? input.message : null,
    });
  if (!CLAUDE_SUBAGENT_TOOLS.has(call.name) || state.turnOf.has(call.id)) return null;
  const agentType = isString(input.subagent_type) ? input.subagent_type : null;
  return startSubagent(state, turnId, {
    id: call.id,
    title: isString(input.description) ? input.description : (agentType ?? ""),
    agentType,
    prompt: isString(input.prompt) ? input.prompt : null,
    status: "running",
    startedAt: now,
    endedAt: null,
    steps: [],
    error: null,
    ...(input.run_in_background === true ? { background: true as const } : {}),
  });
}

/**
 * Applies a message that a subagent wrote: its `parent_tool_use_id` names the `Agent` call of its
 * first run, and `agent_id` the agent, so a resumed run takes the step. Each thought, text, and tool
 * call becomes a step.
 */
export function foldClaudeSubagentMessage(
  state: SubagentState,
  parentToolUseId: string,
  messageId: string,
  message: unknown,
  agentId?: unknown,
): SubagentChange | null {
  const run = isString(agentId)
    ? state.agents.get(agentId)
    : [...state.agents.values()].find((candidate) => candidate.originId === parentToolUseId);
  const cardId = run?.cardId ?? parentToolUseId;
  const subagent = subagentFor(state, cardId);
  if (!subagent || !isRecord(message) || !Array.isArray(message.content)) return null;
  let changed = false;
  message.content.forEach((block, index) => {
    if (!isRecord(block)) return;
    const id = `${messageId}:${index}`;
    const step =
      block.type === "thinking" && isString(block.thinking)
        ? { id, kind: "thinking" as const, text: block.thinking }
        : block.type === "text" && isString(block.text)
          ? { id, kind: "text" as const, text: block.text }
          : block.type === "tool_use" && isString(block.name)
            ? { id: isString(block.id) ? block.id : id, ...subagentToolStep(block.name, block.input) }
            : null;
    if (step && pushSubagentStep(subagent, step)) changed = true;
  });
  return changed ? subagentChange(state, state.turnOf.get(cardId)) : null;
}

/**
 * Applies the main agent's result of an `Agent` or `SendMessage` call. A background call answers at once that the
 * subagent started, so only a foreground result ends the subagent. An error ends both: a background
 * call that failed started no task, so no `task_notification` ends it later.
 */
export function foldClaudeSubagentResult(
  state: SubagentState,
  toolUseId: string,
  result: unknown,
  isError: boolean,
  text: string,
  now: string,
): SubagentChange | null {
  const send = state.sends.get(toolUseId);
  if (send) {
    state.sends.delete(toolUseId);
    return foldClaudeSendResult(state, toolUseId, send, result, isError, text, now);
  }
  const subagent = subagentFor(state, toolUseId);
  if (!subagent) return null;
  if (isError) {
    endSubagent(subagent, "failed", now, text);
    return subagentChange(state, state.turnOf.get(toolUseId));
  }
  if (isRecord(result) && (result.isAsync === true || result.status === "async_launched")) {
    subagent.background = true;
    return null;
  }
  if (subagent.background) return null;
  pushSubagentReport(subagent, claudeResultText(result));
  endSubagent(subagent, "completed", now);
  return subagentChange(state, state.turnOf.get(toolUseId));
}

/**
 * `SendMessage` answers `{ success, message, resumedAgentId? }`. Only `resumedAgentId` says that it
 * resumed a subagent: a message to one that runs is queued, and a failure has `success: false` and no
 * error flag. A resume that ran in the foreground answers after the run, with no such id.
 */
function foldClaudeSendResult(
  state: SubagentState,
  toolUseId: string,
  send: ClaudeSend,
  result: unknown,
  isError: boolean,
  text: string,
  now: string,
): SubagentChange | null {
  const fields = isRecord(result) ? result : {};
  const message = isString(fields.message) ? fields.message : "";
  const subagent = subagentFor(state, toolUseId);
  if (isError || fields.success === false) {
    if (!subagent || !endSubagent(subagent, "failed", now, message || text)) return null;
    return subagentChange(state, state.turnOf.get(toolUseId));
  }
  if (subagent) {
    if (subagent.background || subagent.status !== "running") return null;
    pushSubagentReport(subagent, message);
    endSubagent(subagent, "completed", now);
    return subagentChange(state, state.turnOf.get(toolUseId));
  }
  const agentId = fields.resumedAgentId;
  if (!isString(agentId)) return null;
  const run = state.agents.get(agentId);
  if (run && subagentFor(state, run.cardId)?.status === "running") return null;
  return startClaudeResumedRun(state, { agentId, cardId: toolUseId, turnId: send.turnId, send, now });
}

/** The final report in the structured result. The text form is wrapped in a frame for the model. */
function claudeResultText(result: unknown): string {
  if (!isRecord(result) || !Array.isArray(result.content)) return "";
  return result.content
    .filter(isRecord)
    .map((part) => (isString(part.text) ? part.text : ""))
    .join("\n");
}

/** The description that the CLI gives a resumed subagent whose saved settings have none. */
const CLAUDE_RESUMED_DESCRIPTION = "(resumed)";

/** A new card for a resumed subagent, with the title and type of its first run when they are known. */
function startClaudeResumedRun(
  state: SubagentState,
  {
    agentId,
    cardId,
    turnId,
    send,
    started = {},
    now,
  }: {
    agentId: string;
    cardId: string;
    turnId: string;
    send: ClaudeSend | undefined;
    started?: DynamicRecord;
    now: string;
  },
): SubagentChange | null {
  const run = state.agents.get(agentId);
  // A turn that has ended with no subagent at work was forgotten, but its stored list has its cards.
  if (run?.turnId === turnId && !state.turns.has(turnId)) {
    state.turns.set(turnId, run.turn);
    for (const subagent of run.turn.subagents) state.turnOf.set(subagent.id, turnId);
  }
  const description =
    isString(started.description) && started.description !== CLAUDE_RESUMED_DESCRIPTION ? started.description : "";
  startSubagent(state, turnId, {
    id: cardId,
    title: run?.title || description || send?.summary || sourceText("status.agent.subagentResumed"),
    agentType: run?.agentType ?? (isString(started.subagent_type) ? started.subagent_type : null),
    prompt: isString(started.prompt) ? started.prompt : (send?.message ?? null),
    status: "running",
    startedAt: now,
    endedAt: null,
    steps: [],
    error: null,
    ...(started.is_backgrounded === false ? {} : { background: true as const }),
  });
  recordClaudeRun(state, agentId, cardId, isString(started.run_id) ? started.run_id : undefined);
  return subagentChange(state, turnId);
}

/** Notes that the card `cardId` shows the current run of the agent. */
function recordClaudeRun(state: SubagentState, agentId: string, cardId: string, runId: string | undefined): void {
  const turnId = state.turnOf.get(cardId);
  const turn = turnId ? state.turns.get(turnId) : undefined;
  const subagent = subagentFor(state, cardId);
  if (!turnId || !turn || !subagent) return;
  const previous = state.agents.get(agentId);
  state.aliases.set(agentId, cardId);
  state.agents.set(agentId, {
    cardId,
    runId: runId ?? (previous?.cardId === cardId ? previous.runId : undefined),
    originId: previous?.originId ?? cardId,
    title: previous?.title || subagent.title,
    agentType: previous?.agentType ?? subagent.agentType,
    turnId,
    turn,
  });
}

/**
 * `task_started` names an `Agent` card, a resumption, or a run that already has a card. Returns the
 * change when it started a card.
 */
function startClaudeRun(
  state: SubagentState,
  message: DynamicRecord,
  now: string,
  activeTurnId: string | null,
): SubagentChange | null {
  const agentId = message.task_id;
  if (!isString(agentId)) return null;
  const runId = isString(message.run_id) ? message.run_id : undefined;
  const toolUseId = isString(message.tool_use_id) ? message.tool_use_id : undefined;
  const run = state.agents.get(agentId);
  const sameRun = (other: string | undefined) => !runId || !other || runId === other;
  // The card of this call: an `Agent` call, or a resumption that its result confirmed first.
  if (toolUseId && state.turnOf.has(toolUseId) && (run?.cardId !== toolUseId || sameRun(run.runId))) {
    recordClaudeRun(state, agentId, toolUseId, runId);
    return null;
  }
  const sent =
    toolUseId && state.sends.has(toolUseId)
      ? ([toolUseId, state.sends.get(toolUseId)] as const)
      : [...state.sends].find(([, send]) => send.to === agentId);
  if (!run && (!sent || (message.task_type !== undefined && message.task_type !== "local_agent"))) return null;
  if (run) {
    if (subagentFor(state, run.cardId)?.status === "running" && sameRun(run.runId)) {
      recordClaudeRun(state, agentId, run.cardId, runId);
      return null;
    }
    if (runId && run.runId === runId) return null;
  }
  const turnId = sent?.[1]?.turnId ?? activeTurnId ?? run?.turnId;
  if (!turnId) return null;
  const callId = sent?.[0] ?? toolUseId;
  const taken = !callId || state.turnOf.has(callId) || run?.cardId === callId;
  return startClaudeResumedRun(state, {
    agentId,
    cardId: taken ? `${agentId}:${runId ?? now}` : callId,
    turnId,
    send: sent?.[1],
    started: message,
    now,
  });
}

/**
 * Applies the CLI's own record of a subagent: `task_started`, `task_updated`, and
 * `task_notification`, which carries the end state and the final report. These come for background
 * subagents after their turn too. A resumed subagent keeps its `task_id` and gets a new `run_id`.
 */
export function foldClaudeTaskMessage(
  state: SubagentState,
  message: unknown,
  now: string,
  activeTurnId: string | null = null,
): SubagentChange | null {
  if (!isRecord(message) || message.type !== "system") return null;
  if (message.subtype === "task_started") {
    const started = startClaudeRun(state, message, now, activeTurnId);
    if (started) return started;
  }
  const taskId = isString(message.task_id) ? message.task_id : undefined;
  const toolUseId = isString(message.tool_use_id) ? message.tool_use_id : undefined;
  const runId = isString(message.run_id) ? message.run_id : undefined;
  // An end can be the first confirmation of a resumption.
  const send = toolUseId && !state.turnOf.has(toolUseId) ? state.sends.get(toolUseId) : undefined;
  if (message.subtype === "task_notification" && taskId && toolUseId && send)
    startClaudeResumedRun(state, {
      agentId: taskId,
      cardId: toolUseId,
      turnId: send.turnId,
      send,
      started: { run_id: runId },
      now,
    });
  const run = taskId ? state.agents.get(taskId) : undefined;
  const cardId =
    runId && run?.runId === runId
      ? run.cardId
      : toolUseId && state.turnOf.has(toolUseId)
        ? toolUseId
        : taskId && state.aliases.get(taskId);
  const subagent = subagentFor(state, cardId);
  if (!subagent) return null;
  // A late frame of an earlier run must not end the card of a newer one.
  if (runId && run?.cardId === subagent.id && run.runId && run.runId !== runId) return null;
  const turnId = state.turnOf.get(subagent.id);
  if (message.subtype === "task_started" || message.subtype === "task_updated") {
    const backgrounded =
      message.is_backgrounded === true || (isRecord(message.patch) && message.patch.is_backgrounded === true);
    if (!backgrounded || subagent.background) return null;
    subagent.background = true;
    return subagentChange(state, turnId);
  }
  if (message.subtype !== "task_notification") return null;
  const summary = isString(message.summary) ? message.summary : "";
  let changed: boolean;
  if (message.status === "completed") {
    if (subagent.status === "running") pushSubagentReport(subagent, summary);
    changed = endSubagent(subagent, "completed", now);
  } else changed = endSubagent(subagent, message.status === "failed" ? "failed" : "stopped", now, summary || null);
  return changed ? subagentChange(state, turnId) : null;
}

/**
 * The turn ended. A foreground subagent that still runs has stopped with it, for example when the
 * person stopped the turn. A background subagent works on.
 */
export function endSubagentTurn(state: SubagentState, turnId: string, now: string): SubagentChange | null {
  for (const [id, send] of state.sends) if (send.turnId === turnId) state.sends.delete(id);
  const turn = state.turns.get(turnId);
  if (!turn) return null;
  turn.ended = true;
  let changed = false;
  for (const subagent of turn.subagents)
    if (!subagent.background) changed = endSubagent(subagent, "stopped", now) || changed;
  const update = subagentChange(state, turnId);
  return changed ? update : null;
}

/**
 * The process ended, and each subagent that still ran ended with it. `turnIds` limits this to the
 * turns of one session, which closed: the agent then reports nothing more of its subagents. `reason`
 * is the text the ended cards show.
 */
export function stopSubagents(
  state: SubagentState,
  now: string,
  turnIds?: ReadonlySet<string>,
  reason: string | null = null,
): SubagentChange[] {
  return [...state.turns].flatMap(([turnId, turn]) => {
    if (turnIds && !turnIds.has(turnId)) return [];
    turn.ended = true;
    let changed = false;
    for (const subagent of turn.subagents) changed = endSubagent(subagent, "stopped", now, reason) || changed;
    const update = subagentChange(state, turnId);
    return changed && update ? [update] : [];
  });
}

/**
 * Ends the subagents in a stored list that still run. `background` keeps a background subagent,
 * which works on after its turn. `keep` names more subagents that work on, by id. Returns true when
 * the list changed.
 */
export function stopRunningSubagents(
  subagents: ConversationSubagent[] | undefined,
  now: string,
  { background, keep }: { background: boolean; keep?: ReadonlySet<string> },
): boolean {
  let changed = false;
  for (const subagent of subagents ?? [])
    if ((background || !subagent.background) && !keep?.has(subagent.id))
      changed = endSubagent(subagent, "stopped", now) || changed;
  return changed;
}

/**
 * Applies a Codex `collabAgentToolCall` item to the subagents of a turn. `spawnAgent` starts one
 * subagent for each receiver thread; the other tools (`wait`, `closeAgent`) report the state of
 * subagents that already exist. Returns the new list, or null when nothing changed.
 */
export function foldCodexSubagentItem(
  current: readonly ConversationSubagent[],
  item: DynamicRecord,
  now: string,
): ConversationSubagent[] | null {
  const subagents = current.map((subagent) => ({ ...subagent, steps: [...subagent.steps] }));
  let changed = false;
  const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.filter(isString) : [];
  if (item.tool === "spawnAgent") {
    const prompt = isString(item.prompt) ? item.prompt : null;
    for (const receiver of receivers) {
      if (subagents.some((subagent) => subagent.id === receiver)) continue;
      subagents.push({
        id: receiver,
        title: prompt?.trim().split("\n", 1)[0] ?? "",
        agentType: isString(item.model) ? item.model : null,
        prompt,
        status: "running",
        startedAt: now,
        endedAt: null,
        steps: [],
        error: null,
      });
      changed = true;
    }
    if (item.status === "failed")
      for (const subagent of subagents)
        if (receivers.includes(subagent.id)) changed = endSubagent(subagent, "failed", now) || changed;
  }
  const states = isRecord(item.agentsStates) ? item.agentsStates : {};
  for (const subagent of subagents) {
    const state = states[subagent.id];
    if (!isRecord(state)) continue;
    const message = isString(state.message) ? state.message : "";
    const status = codexSubagentStatus(state.status);
    if (status === "completed") {
      pushSubagentReport(subagent, message);
      changed = endSubagent(subagent, status, now) || changed;
    } else if (status) changed = endSubagent(subagent, status, now, message || null) || changed;
  }
  return changed ? subagents : null;
}

/** The end state of a Codex agent, or null while it still works. */
function codexSubagentStatus(status: unknown): Exclude<ConversationSubagentStatus, "running"> | null {
  if (status === "completed") return "completed";
  if (status === "errored" || status === "failed") return "failed";
  if (status === "shutdown" || status === "notFound" || status === "interrupted") return "stopped";
  return null;
}

/**
 * Applies an item of a Codex subagent's own thread as a step of that subagent. Codex sends the
 * items of each thread to every connection, child threads too. Returns the new list, or null when
 * nothing changed. An ended subagent takes no more steps.
 */
export function foldCodexChildItem(
  current: readonly ConversationSubagent[],
  childThreadId: string,
  item: DynamicRecord,
): ConversationSubagent[] | null {
  const index = current.findIndex((subagent) => subagent.id === childThreadId && subagent.status === "running");
  const step = index >= 0 ? codexChildStep(item) : null;
  if (!step) return null;
  const subagents = current.map((subagent) => ({ ...subagent, steps: [...subagent.steps] }));
  const subagent = subagents[index];
  return subagent && pushSubagentStep(subagent, step) ? subagents : null;
}

/**
 * Ends a Codex subagent whose own turn ended after its parent turn: no `wait` of the parent reports
 * it then. Returns the new list, or null when the subagent no longer runs.
 */
export function endCodexChild(
  current: readonly ConversationSubagent[],
  childThreadId: string,
  turnStatus: string | null,
  now: string,
): ConversationSubagent[] | null {
  const subagents = current.map((subagent) => ({ ...subagent, steps: [...subagent.steps] }));
  const subagent = subagents.find((candidate) => candidate.id === childThreadId);
  const status = turnStatus === "failed" ? "failed" : turnStatus === "interrupted" ? "stopped" : "completed";
  return subagent && endSubagent(subagent, status, now) ? subagents : null;
}

/** The step that a Codex thread item shows, or null for an item that is not work of the subagent. */
function codexChildStep(item: DynamicRecord): ConversationSubagentStep | null {
  if (!isString(item.id)) return null;
  const id = item.id;
  const field = (record: unknown, key: string) => (isRecord(record) && isString(record[key]) ? record[key] : "");
  const lines = (value: unknown) => (Array.isArray(value) ? value.filter(isString).join("\n") : "");
  switch (item.type) {
    case "commandExecution":
      return { id, kind: "command", text: field(item, "command") };
    case "fileChange":
      return {
        id,
        kind: "edit",
        text: Array.isArray(item.changes) ? item.changes.map((change) => field(change, "path")).join(", ") : "",
      };
    case "webSearch":
      return { id, kind: "web", text: field(item, "query") || field(item.action, "url") };
    case "imageView":
      return { id, kind: "read", text: field(item, "path") };
    case "mcpToolCall":
    case "dynamicToolCall":
      return { id, kind: "tool", text: field(item, "tool") };
    case "agentMessage":
      return { id, kind: "text", text: field(item, "text") };
    case "reasoning":
      return { id, kind: "thinking", text: lines(item.summary) || lines(item.content) };
    default:
      return null;
  }
}
