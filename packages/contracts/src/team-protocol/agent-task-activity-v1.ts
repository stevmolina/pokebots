import { type AgentTaskActivity, isAgentTaskActivity } from "../ipc-agent-tasks";
import { isDynamicRecord } from "../runtime-values";
import { AGENT_TASKS_ROUTES } from "./agent-tasks-v1";
import type { OptionalTeamEvent } from "./optional-events";
import type { TeamProtocolV2Json } from "./webrtc-framing";

/**
 * Adds activity to each task of the list response and the agent-tasks-changed event.
 * The field is absent when there is no activity. A present value must be one of the
 * seven activity kinds in AGENT_TASK_ACTIVITIES. Changing these kinds needs a new capability.
 */
export const AGENT_TASK_ACTIVITY_CAPABILITY = "agent-task-activity-v1";

function activityField(task: unknown): { activity: AgentTaskActivity } | Record<string, never> {
  if (!isDynamicRecord(task) || task.activity === undefined) return {};
  if (!isAgentTaskActivity(task.activity)) throw new Error("Invalid agent task activity.");
  return { activity: task.activity };
}

export function withAgentTaskActivity(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
): TeamProtocolV2Json {
  if (new URL(path, "http://openbot.invalid").pathname !== AGENT_TASKS_ROUTES.list) return projected;
  if (
    !projected ||
    typeof projected !== "object" ||
    Array.isArray(projected) ||
    !Array.isArray(projected.tasks) ||
    !isDynamicRecord(source) ||
    !Array.isArray(source.tasks)
  )
    throw new Error("Invalid agent task list.");
  const sourceTasks = source.tasks;
  const tasks = projected.tasks.map((task, index) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) throw new Error("Invalid agent task.");
    return { ...task, ...activityField(sourceTasks[index]) };
  });
  return { ...projected, tasks };
}

export function withAgentTaskEventActivity(event: OptionalTeamEvent, source: unknown): OptionalTeamEvent {
  if (event.type !== "agent-tasks-changed") return event;
  if (!isDynamicRecord(source) || !isDynamicRecord(source.snapshot) || !Array.isArray(source.snapshot.tasks))
    throw new Error("Invalid agent tasks event.");
  const sourceTasks = source.snapshot.tasks;
  const tasks = event.snapshot.tasks.map((task, index) => ({ ...task, ...activityField(sourceTasks[index]) }));
  return { ...event, snapshot: { ...event.snapshot, tasks } };
}
