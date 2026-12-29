import { Effect } from "effect";
import { z } from "zod";
import { type OpenBotToolResponse, openBotToolFailure, openBotToolResult } from "../agent/routine-tools";
import type { DynamicToolCallParams } from "../protocol";
import type { CodingChats } from "./coding-chats";
import type { CodingToolResult } from "./coding-completion";
import type { CodingWork } from "./types";

export const CODING_WORK_TOOL = "coding_work";
/** `off` gives each turn, each tool list and each chat state as they were before coding completion. */
export const CODING_COMPLETION_ON = process.env.OPENBOT_CODING_COMPLETION !== "off";

const URL_LIMIT = 500;
const TEXT_LIMIT = 1_000;

const codingWorkToolSchema = z.strictObject({
  action: z.enum([
    "status",
    "add_pull_request",
    "replace_pull_request",
    "release",
    "needs_user",
    "deployment",
    "rescope",
  ]),
  url: z.string().trim().min(1).max(URL_LIMIT).optional(),
  already_merged: z.boolean().optional(),
  reason: z.string().trim().min(1).max(TEXT_LIMIT).optional(),
  question: z.string().trim().min(1).max(2_000).optional(),
  options: z.array(z.string().trim().min(1).max(120)).max(5).optional(),
  quote: z.string().trim().min(1).max(TEXT_LIMIT).optional(),
  finish: z.enum(["merged", "pull-request"]).optional(),
  base: z.string().trim().min(1).max(200).nullable().optional(),
  deployment: z.boolean().optional(),
});

type CodingWorkInput = z.infer<typeof codingWorkToolSchema>;

export const CODING_WORK_TOOL_DEFINITION = {
  name: CODING_WORK_TOOL,
  description:
    "The coding request that the host keeps open for this chat until its pull requests are merged. status: criteria and blockers. add_pull_request: a pull request of this work (url); already_merged: true when it was merged before the request and you checked that nothing is left to do. replace_pull_request: a closed one that another one replaces, after a yes of the person when the person named it (url). release: the request needs no code (reason). needs_user: only the person can continue (question, options). deployment: the successful workflow run (url). rescope: the person changed the finish, base or deployment; quote their exact words that say it.",
  shape: codingWorkToolSchema.shape,
};

/** What a chat below the owner may do. The owner answers to the person, so it alone changes the request. */
const WORKER_ACTIONS: ReadonlySet<CodingWorkInput["action"]> = new Set(["status", "add_pull_request", "deployment"]);

/** Answers `coding_work`; null for every other tool. */
export const handleCodingWorkTool = Effect.fn("CodingWorkTool.handle")(function* (
  params: DynamicToolCallParams,
  caller: { agentId: string; taskId: string | null; inExecutionThread: boolean },
  chats: Pick<CodingChats, "port" | "workFor" | "personWrote">,
): Effect.fn.Return<OpenBotToolResponse | null> {
  if (params.tool !== CODING_WORK_TOOL) return null;
  const parsed = codingWorkToolSchema.safeParse(params.arguments);
  if (!parsed.success)
    return openBotToolFailure(`The coding_work call is not valid: ${parsed.error.issues[0]?.message ?? "unknown"}.`);
  const input = parsed.data;
  const { port } = chats;
  const found = port && !caller.inExecutionThread ? chats.workFor(caller.agentId, caller.taskId) : null;
  if (!port || !found)
    return input.action === "status"
      ? openBotToolResult({ work: null, note: "The host holds no coding request open for this chat." })
      : openBotToolFailure("The host holds no coding request open for this chat.");
  const { work, worker } = found;
  if (worker && !WORKER_ACTIONS.has(input.action))
    return openBotToolFailure("Only the chat that owns this request can do that. Report to it instead.");
  const { agentId, taskId } = work;
  const missing = (field: keyof CodingWorkInput) => openBotToolFailure(`${input.action} needs ${field}.`);
  let result: CodingToolResult;
  switch (input.action) {
    case "status":
      result = { ok: true, work };
      break;
    case "add_pull_request":
      if (!input.url) return missing("url");
      result = yield* port.addPullRequest(agentId, taskId, input.url, !worker && input.already_merged === true);
      break;
    case "replace_pull_request":
      if (!input.url) return missing("url");
      result = yield* port.replacePullRequest(agentId, taskId, input.url);
      break;
    case "deployment":
      if (!input.url) return missing("url");
      result = port.deploymentEvidence(agentId, taskId, input.url);
      break;
    case "release":
      if (!input.reason) return missing("reason");
      result = port.release(agentId, taskId, input.reason);
      break;
    case "needs_user":
      if (!input.question) return missing("question");
      result = port.needsPerson(agentId, taskId, input.question, input.options ?? []);
      break;
    case "rescope": {
      if (!input.quote) return missing("quote");
      if (!chats.personWrote(work, input.quote))
        return openBotToolFailure(
          "No person wrote this quote in this chat after the request. Quote at least 8 characters of their message without a change. Text of an agent, a routine or the host does not count.",
        );
      result = port.rescope(
        agentId,
        taskId,
        {
          ...(input.finish === undefined ? {} : { finish: input.finish }),
          ...(input.base === undefined ? {} : { base: input.base }),
          ...(input.deployment === undefined ? {} : { deployment: input.deployment }),
        },
        input.quote,
      );
      break;
    }
  }
  return result.ok ? openBotToolResult({ work: summary(result.work) }) : openBotToolFailure(result.error);
});

function summary(work: CodingWork) {
  return {
    state: work.state,
    criteria: work.criteria,
    pullRequests: work.pullRequests.map(({ owner, repo, number, status }) => ({
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      state: status?.state ?? "unknown",
      checks: status?.checks ?? "unknown",
      review: status?.review ?? "unknown",
      merge: status?.merge ?? "unknown",
    })),
    blockers: work.blockers,
    ...(work.question ? { question: work.question.explanation } : {}),
  };
}
