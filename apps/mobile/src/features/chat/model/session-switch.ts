/** The sessions list, presented on top of the open chat. */
const SESSIONS_SHEET = "agent-sessions";
/** A side session. The agent's own chat is `chat/[agentId]`. */
const TASK_ROUTE = "task/[taskId]";

export interface SessionStackRoute {
  readonly key: string;
  readonly name: string;
}

/**
 * How a tap in the sessions list opens another session.
 *
 * `retarget` changes the session already on screen and closes the list, so Back still leaves the
 * chat the way it did. `replace` is for a list that is not sitting on a side session: the list
 * itself becomes that session, as the bot page does.
 */
export type SessionSwitchAction =
  | { readonly kind: "replace" }
  | { readonly kind: "retarget"; readonly taskKey: string; readonly sheetKey: string };

/**
 * The list is a sheet on the app stack. A tap must change the session under that sheet.
 * Closing the sheet and then setting the session id does the opposite: the id lands on the sheet,
 * which is already going away, and the chat stays put.
 */
export function sessionSwitchAction(routes: readonly SessionStackRoute[], activeIndex: number): SessionSwitchAction {
  const active = routes.slice(0, activeIndex + 1);
  const top = active[active.length - 1];
  const under = active[active.length - 2];
  if (top?.name === SESSIONS_SHEET && under?.name === TASK_ROUTE) {
    return { kind: "retarget", taskKey: under.key, sheetKey: top.key };
  }
  return { kind: "replace" };
}
