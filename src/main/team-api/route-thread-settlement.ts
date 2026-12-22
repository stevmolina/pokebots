import { parseUpdateThreadSettlementInput } from "@pokebots/contracts/ipc";
import {
  THREAD_SETTLEMENT_CAPABILITY,
  THREAD_SETTLEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { withoutSettledThreads } from "../shared-room-events";
import type { TeamApiThreadSettlement } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

/**
 * Each member reads and changes, for themselves only, where the sidebar puts their chats. The states of
 * an agent that this peer cannot see are not in the answer, and a change to one is left out.
 */
export async function routeThreadSettlement(
  context: TeamApiRequestContext,
  settlement: TeamApiThreadSettlement | undefined,
  hiddenAgentIds: ReadonlySet<string>,
  hiddenThread: (threadId: string) => boolean = () => false,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member } = context;
  if (method !== "POST" || !Object.values(THREAD_SETTLEMENT_ROUTES).some((path) => path === url.pathname))
    return "unmatched";
  if (!settlement || !capabilities.has(THREAD_SETTLEMENT_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.threadSettlementUnsupported"));
  const body = await readJson(request);
  if (url.pathname === THREAD_SETTLEMENT_ROUTES.read)
    return json(200, withoutSettledThreads(settlement.snapshot(member.id, hiddenAgentIds), hiddenThread));
  const patches = parsedPatches(body);
  const saved = settlement.update(member.id, patches, hiddenAgentIds, url.pathname === THREAD_SETTLEMENT_ROUTES.seed);
  return json(200, withoutSettledThreads(await runCauseEffect(saved), hiddenThread));
}

function parsedPatches(body: unknown) {
  try {
    return parseUpdateThreadSettlementInput(body).patches;
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid thread settlement request.");
  }
}
