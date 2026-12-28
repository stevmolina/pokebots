import { agentAccessRank, canAdministerServer } from "@pokebots/contracts/ipc";
import { decodePullInput, PULLS_CAPABILITY, PULLS_ROUTE } from "@pokebots/contracts/team-protocol/pulls-v1";
import type { ChatPulls } from "../chat-pulls";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

export async function routeChatPulls(
  context: TeamApiRequestContext,
  service: Pick<ChatPulls, "run"> | undefined,
  hidden: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || url.pathname !== PULLS_ROUTE || !service || !capabilities.has(PULLS_CAPABILITY))
    return "unmatched";
  const input = decodePullInput(await readJson(request));
  return json(
    200,
    await service.run(input, {
      owner: member.role === "owner",
      write: canAdministerServer(member.role),
      visible: (id) => !hidden.has(id) && agentAccessRank(context.agentLevel(id)) >= agentAccessRank("view"),
    }),
  );
}
