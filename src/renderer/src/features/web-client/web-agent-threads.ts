import { type AgentTasksSnapshot, type ConversationSnapshot, canAdministerServer } from "@pokebots/contracts/ipc";
import { guardedDecoder } from "@pokebots/contracts/ipc-decoding";
import { AGENT_QUEUE_TASK_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-queue-task-v1";
import { AGENT_TASKS_SUMMARIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
  isAgentTasksSummary,
  mergeAgentTasksSummary,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_ACCOUNT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import {
  AGENT_THREAD_BRANCHES_CAPABILITY,
  withAgentThreadBranches,
} from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_FILES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-files-v1";
import {
  AGENT_THREAD_LINEAGE_CAPABILITY,
  withAgentThreadLineage,
} from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import { AGENT_THREAD_PAGES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-pages-v1";
import { AGENT_THREAD_PENDING_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import {
  AGENT_THREAD_QUEUE_CAPABILITY,
  AGENT_THREAD_QUEUE_ROUTES,
  isAgentThreadQueues,
  withAgentThreadQueues,
} from "@pokebots/contracts/team-protocol/agent-thread-queue-v1";
import { AGENT_THREAD_READS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { AGENT_THREAD_REPLIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-replies-v1";
import {
  AGENT_THREAD_REQUESTS_CAPABILITY,
  AGENT_THREAD_REQUESTS_ROUTES,
  isAgentThreadRequests,
  withAgentThreadRequests,
} from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import {
  AGENT_THREAD_RUNTIME_CAPABILITY,
  AGENT_THREAD_RUNTIME_ROUTES,
  isAgentThreadRuntimes,
  withAgentThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { AGENT_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-threads-v1";
import {
  AGENT_WORKERS_CAPABILITY,
  AGENT_WORKERS_ROUTES,
  isAgentWorkers,
  withAgentWorkers,
} from "@pokebots/contracts/team-protocol/agent-workers-v1";
import { MESSAGE_DELETE_CAPABILITY, MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { MESSAGE_QUEUE_ONLY_CAPABILITY } from "@pokebots/contracts/team-protocol/message-queue-only-v1";
import { SESSION_RUNNER_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { runTeamEffect } from "@pokebots/team-client";
import { AgentThreadLists, readAgentTasksSummaries } from "@pokebots/team-client/agent-thread-lists";
import {
  agentTaskControl,
  branchAgentThread,
  cancelQueuedMessage,
  deleteAgentThread,
  listAgentTasks,
  listAgentThreadBranches,
  listAgentThreadLineage,
  listAgentThreadReads,
  listSessionMachines,
  listSessionMachinesV2,
  listSessionPlacements,
  markAgentThreadRead,
  promoteAgentThread,
  readAgentTask,
  readAgentThreadAround,
  readAgentThreadPage,
  readAgentThreadPurposes,
  readPendingThreadRuntimes,
  renameAgentThread,
  runQueuedMessageAsAgentTask,
  sendAgentTaskMessage,
  startAgentTask,
  steerQueuedMessage,
  type TeamApiRequest,
  type TeamRequestError,
  updateAgentThreadRuntime,
  updateSessionPlacement,
} from "@pokebots/team-client/team-api-requests";
import { Effect } from "effect";
import { createEffect, createStore, onCleanup, untrack } from "solid-js";
import type { AgentTasksPort } from "../agent-tasks/agent-tasks-port";
import {
  type AgentTaskLists,
  createAgentTasks,
  isAgentTaskEvent,
  taskUnreadKey,
} from "../agent-tasks/agent-tasks-state";
import { createBackgroundReads } from "../agent-tasks/background-reads";
import { createBackgroundTaskEvents } from "../agent-tasks/background-task-events";
import { createAgentThreadTabs } from "../agent-threads/agent-thread-tabs";
import type { WebWorkspace } from "./web-client-context";
import type { WebHostConnections } from "./web-host-connections";

/** The host names attachment previews with the desktop `openbot-attachment:` scheme, which a browser cannot load. */
export function withoutPreviewUrls(snapshot: ConversationSnapshot): ConversationSnapshot {
  return {
    ...snapshot,
    messages: snapshot.messages.map((message) =>
      message.attachments
        ? { ...message, attachments: message.attachments.map((attachment) => ({ ...attachment, previewUrl: null })) }
        : message,
    ),
  };
}

const decodeTasksSummary = guardedDecoder(isAgentTasksSummary, "agent tasks summary response");
const decodeThreadQueues = guardedDecoder(isAgentThreadQueues, "agent thread queue response");
const decodeThreadRequests = guardedDecoder(isAgentThreadRequests, "agent thread requests response");
const decodeThreadRuntimes = guardedDecoder(isAgentThreadRuntimes, "agent thread runtimes response");

/**
 * The side threads of one host: the `agent-tasks-v1` routes, rename and delete through
 * `agent-threads-v1`, branches through `agent-thread-branches-v1` when `branchable` is true, and the
 * queue of each thread through `agent-thread-queue-v1` when `queued` is true, and its requests to
 * other agents through `agent-thread-requests-v1` when `requested` is true. The branch links, the
 * queues and the requests are read after the tasks, so that each listed task has them. Each call
 * reads the request again: it fails once the tab leaves the host.
 */
function webAgentTasksPort(
  request: () => TeamApiRequest,
  paged: () => boolean,
  summarySupported: () => boolean,
  branchable: () => boolean,
  queued: () => boolean,
  workers: () => boolean,
  lineage: () => boolean,
  requested: () => boolean,
  queueOnlySupported: () => boolean,
  runtimeSettable: () => boolean,
  accountSettable: () => boolean,
  runtimeQueueable: () => boolean,
  placeable: () => boolean,
  autoPlaceable: () => boolean,
  runnerV2: () => boolean,
  purposed: () => boolean,
): AgentTasksPort {
  const run = async <A>(call: (request: TeamApiRequest) => Effect.Effect<A, TeamRequestError>) =>
    runTeamEffect(call(request()).pipe(Effect.mapError((error) => error.cause)));
  const readQueues = (agentId: string) =>
    request()("POST", AGENT_THREAD_QUEUE_ROUTES.list, decodeThreadQueues, { agentId });
  const placement: NonNullable<AgentTasksPort["placement"]> = {
    // A host with `session-runner-v2` answers `machines-v2` with metadata; without it the v1
    // shape answers, unchanged.
    listSessionMachines: (agentId) =>
      run((host) => (untrack(runnerV2) ? listSessionMachinesV2(host, agentId) : listSessionMachines(host, agentId))),
    listSessionPlacements: (agentId) => run((host) => listSessionPlacements(host, agentId, untrack(autoPlaceable))),
    updateSessionPlacement: (input) => run((host) => updateSessionPlacement(host, input)),
  };
  const queue: NonNullable<AgentTasksPort["queue"]> = {
    cancelQueuedMessage: (input) => run((host) => cancelQueuedMessage(host, input)),
    steerQueuedMessage: (input) => run((host) => steerQueuedMessage(host, input)),
    // The panel of a thread orders only its own queue. The response is empty.
    reorderQueue: async ({ agentId, taskId, deliveryIds }) => {
      if (taskId === undefined) return;
      await request()("POST", AGENT_THREAD_QUEUE_ROUTES.reorder, () => undefined, { agentId, taskId, deliveryIds });
    },
  };
  const lists = new AgentThreadLists({
    // An effect callback can ask for the list: the capabilities are input here, not dependencies.
    paged: () => untrack(paged),
    readsWithList: () => untrack(summarySupported),
    page: (body) => readAgentTasksSummaries(request(), body),
    accounts: () => (untrack(accountSettable) ? request() : null),
    reads: (agentId) => run((host) => listAgentThreadReads(host, agentId)),
    list: async (agentId) => {
      const withPending = async (listed: AgentTasksSnapshot) => {
        const snapshot = untrack(purposed) ? await run((host) => readAgentThreadPurposes(host, listed)) : listed;
        return untrack(runtimeQueueable) ? run((host) => readPendingThreadRuntimes(host, snapshot)) : snapshot;
      };
      if (untrack(summarySupported)) {
        const summary = await request()("POST", AGENT_TASKS_SUMMARY_ROUTES.summary, decodeTasksSummary, { agentId });
        const { snapshot, reads } = mergeAgentTasksSummary(summary);
        return { snapshot: await withPending(snapshot), reads };
      }
      let snapshot = await run((host) =>
        untrack(branchable)
          ? Effect.gen(function* () {
              const tasks = yield* listAgentTasks(host, agentId);
              return withAgentThreadBranches(tasks, yield* listAgentThreadBranches(host, agentId));
            })
          : listAgentTasks(host, agentId),
      );
      if (untrack(workers) && snapshot.tasks.some((task) => task.activeTurnId && task.origin === "agent"))
        snapshot = withAgentWorkers(
          snapshot,
          await request()("POST", AGENT_WORKERS_ROUTES.list, guardedDecoder(isAgentWorkers, "worker response"), {
            agentId,
          }),
        );
      // Only a thread that an agent started can have a parent chat.
      if (untrack(lineage) && snapshot.tasks.some((task) => task.origin === "agent"))
        snapshot = withAgentThreadLineage(snapshot, await run((host) => listAgentThreadLineage(host, agentId)));
      const withRequests = untrack(requested)
        ? withAgentThreadRequests(
            snapshot,
            await request()("POST", AGENT_THREAD_REQUESTS_ROUTES.list, decodeThreadRequests, { agentId }),
          )
        : snapshot;
      // A thread that picked its own model shows it; one that follows its agent shows none.
      const withRuntimes = untrack(runtimeSettable)
        ? withAgentThreadRuntimes(
            withRequests,
            await request()("POST", AGENT_THREAD_RUNTIME_ROUTES.list, decodeThreadRuntimes, { agentId }),
          )
        : withRequests;
      return {
        snapshot: await withPending(
          untrack(queued) ? withAgentThreadQueues(withRuntimes, await readQueues(agentId)) : withRuntimes,
        ),
      };
    },
  });
  return {
    listTasks: (agentId) => lists.listTasks(agentId),
    // The Run on menu shows only while the host serves `agent-thread-placement-v1`.
    get placement() {
      return placeable() ? placement : undefined;
    },
    // The panel of a thread shows its queue actions only while the host serves `agent-thread-queue-v1`.
    get queue() {
      return queued() ? queue : undefined;
    },
    readTask: (input) => run((host) => readAgentTask(host, input).pipe(Effect.map(withoutPreviewUrls))),
    readTaskPage: (input) =>
      run((host) =>
        readAgentThreadPage(host, input).pipe(
          Effect.map((page) => ({ ...page, conversation: withoutPreviewUrls(page.conversation) })),
        ),
      ),
    readTaskAround: (input) =>
      run((host) =>
        readAgentThreadAround(host, input).pipe(
          Effect.map((part) => ({ ...part, conversation: withoutPreviewUrls(part.conversation) })),
        ),
      ),
    startTask: (input) => run((host) => startAgentTask(host, input)),
    sendToTask: ({ queueOnly, ...input }) =>
      run((host) =>
        sendAgentTaskMessage(host, queueOnly && untrack(queueOnlySupported) ? { ...input, queueOnly: true } : input),
      ),
    stopTask: (input) => run((host) => agentTaskControl(host, "stop", input)),
    closeTask: (input) => run((host) => agentTaskControl(host, "close", input)),
    reopenTask: (input) => run((host) => agentTaskControl(host, "reopen", input)),
    renameTask: (input) => run((host) => renameAgentThread(host, input)),
    promoteTask: (input) => run((host) => promoteAgentThread(host, input)),
    updateTaskRuntime: (input) => run((host) => updateAgentThreadRuntime(host, input, untrack(runtimeQueueable))),
    deleteTask: (input) => run((host) => deleteAgentThread(host, input)),
    markTaskRead: (input) => run((host) => markAgentThreadRead(host, input)),
    branchTask: (input) => run((host) => branchAgentThread(host, input)),
    // The menu item shows only while the host serves `agent-queue-task-v1`.
    runQueuedMessageAsTask: (input) => run((host) => runQueuedMessageAsAgentTask(host, input)),
    // The response is empty.
    deleteTaskMessage: async ({ agentId, taskId, messageId }) => {
      await request()("POST", MESSAGE_DELETE_ROUTES.task, () => undefined, { agentId, taskId, messageId });
    },
  };
}

/**
 * The side threads and thread tabs of the connected host. Make it in an owner of that host: when the
 * owner ends, it stops listening. A delete that waits for its Undo time then fails, because the tab
 * has left the host. The thread stays archived, and the next connection to the host finishes the delete.
 */
export function createWebAgentThreads(options: {
  workspace: Pick<WebWorkspace, "state" | "onHostEvent">;
  hostId: string;
  request: () => TeamApiRequest;
}) {
  const { workspace, hostId } = options;
  const paged = () => workspace.state.capabilities.includes(AGENT_TASKS_SUMMARIES_CAPABILITY);
  const summarySupported = () => workspace.state.capabilities.includes(AGENT_TASKS_SUMMARY_CAPABILITY);
  const branchable = () => workspace.state.capabilities.includes(AGENT_THREAD_BRANCHES_CAPABILITY);
  const queued = () => workspace.state.capabilities.includes(AGENT_THREAD_QUEUE_CAPABILITY);
  const requested = () => workspace.state.capabilities.includes(AGENT_THREAD_REQUESTS_CAPABILITY);
  const queueOnlySupported = () => workspace.state.capabilities.includes(MESSAGE_QUEUE_ONLY_CAPABILITY);
  const runtimeQueueable = () => workspace.state.capabilities.includes(AGENT_THREAD_PENDING_RUNTIME_CAPABILITY);
  const runtimeSettable = () => workspace.state.capabilities.includes(AGENT_THREAD_RUNTIME_CAPABILITY);
  const accountSettable = () =>
    workspace.state.capabilities.includes(AGENT_THREAD_ACCOUNT_CAPABILITY) &&
    canAdministerServer(workspace.state.host?.role);
  const placeable = () => workspace.state.capabilities.includes(AGENT_THREAD_PLACEMENT_CAPABILITY);
  const autoPlaceable = () => workspace.state.capabilities.includes(AGENT_THREAD_AUTO_CAPABILITY);
  const runnerV2 = () => workspace.state.capabilities.includes(SESSION_RUNNER_V2_CAPABILITY);
  const purposed = () => workspace.state.capabilities.includes(AGENT_THREAD_PURPOSE_CAPABILITY);
  const port = webAgentTasksPort(
    options.request,
    paged,
    summarySupported,
    branchable,
    queued,
    () => workspace.state.capabilities.includes(AGENT_WORKERS_CAPABILITY),
    () => workspace.state.capabilities.includes(AGENT_THREAD_LINEAGE_CAPABILITY),
    requested,
    queueOnlySupported,
    runtimeSettable,
    accountSettable,
    runtimeQueueable,
    placeable,
    autoPlaceable,
    runnerV2,
    purposed,
  );
  const tasks = createAgentTasks({
    port: () => port,
    activeAgentId: () => workspace.state.selectedId ?? undefined,
    queuedMessageMovable: () => workspace.state.capabilities.includes(AGENT_QUEUE_TASK_CAPABILITY),
    available: () => workspace.state.capabilities.includes(AGENT_TASKS_CAPABILITY),
    editable: () => workspace.state.capabilities.includes(AGENT_THREADS_CAPABILITY),
    readable: () => workspace.state.capabilities.includes(AGENT_THREAD_READS_CAPABILITY),
    branchable,
    filesAccepted: () => workspace.state.capabilities.includes(AGENT_THREAD_FILES_CAPABILITY),
    repliable: () => workspace.state.capabilities.includes(AGENT_THREAD_REPLIES_CAPABILITY),
    messageDeletable: () => workspace.state.capabilities.includes(MESSAGE_DELETE_CAPABILITY),
    pageable: () => workspace.state.capabilities.includes(AGENT_THREAD_PAGES_CAPABILITY),
    aroundReadable: () => workspace.state.capabilities.includes(MESSAGE_PINS_CAPABILITY),
    listsPaged: paged,
    runtimeSettable,
    accountSettable,
    refreshPendingRuntime: runtimeQueueable,
    purposed,
    placeable,
    autoPlaceable,
    // A reconnect sends a runtime snapshot, which reads the threads again.
    reloadKey: () => null,
  });
  const tabs = createAgentThreadTabs({
    serverId: () => hostId,
    activeAgentId: () => workspace.state.selectedId ?? undefined,
    tasks,
  });
  onCleanup(
    workspace.onHostEvent((event) => {
      if (workspace.state.host?.hostId !== hostId) return;
      // A thread can change while the host is away.
      if (event.type === "runtime-snapshot") tasks.reload();
      else if (event.type === "agent-task-conversation")
        tasks.applyEvent({ ...event, snapshot: withoutPreviewUrls(event.snapshot) });
      else if (isAgentTaskEvent(event)) tasks.applyEvent(event);
    }),
  );
  return { tasks, tabs };
}

/** Reads thread lists through the web client's existing connections to background servers. */
export function createWebBackgroundThreadLists(
  hosts: WebHostConnections | undefined,
  sources: () => readonly { id: string; agentIds: readonly string[]; online: boolean }[],
) {
  const [lists, setLists] = createStore<Record<string, AgentTaskLists>>({});
  const reads = createBackgroundReads(() => 3);
  // These reads go in one request for each host, so they start together.
  const pagedReads = createBackgroundReads(() => Number.POSITIVE_INFINITY);
  let targets = new Map<string, ReadonlySet<string>>();
  const applyTaskList = createBackgroundTaskEvents({
    snapshots: (hostId) => lists[hostId]?.snapshots,
    store: (hostId, snapshot) =>
      setLists((draft) => {
        draft[hostId] ??= { snapshots: {}, unread: {} };
        draft[hostId].snapshots[snapshot.agentId] = snapshot;
      }),
    read: async (hostId, agentId) => {
      const snapshot = await hosts?.listTasks?.(hostId, agentId);
      return targets.get(hostId)?.has(agentId) ? snapshot : undefined;
    },
  });
  const updateUnread = async (hostId: string, agentId: string) => {
    const snapshot = lists[hostId]?.snapshots[agentId];
    if (!snapshot) return;
    const key = taskUnreadKey(snapshot);
    const unread = await hosts?.listTaskReads?.(hostId, agentId);
    const latest = lists[hostId]?.snapshots[agentId];
    if (!unread || !targets.get(hostId)?.has(agentId) || !latest || taskUnreadKey(latest) !== key) return;
    setLists((draft) => {
      const host = draft[hostId];
      if (host) host.unread[agentId] = Object.fromEntries(unread.map((read) => [read.taskId, read.unreadCount]));
    });
  };
  onCleanup(() => {
    targets = new Map();
    reads.clear();
    pagedReads.clear();
  });
  onCleanup(
    hosts?.onTaskList?.((hostId, snapshot) => {
      const { agentId } = snapshot;
      if (!targets.get(hostId)?.has(agentId)) return;
      const previous = lists[hostId]?.snapshots[agentId];
      applyTaskList(hostId, snapshot, hosts.purposed?.(hostId) ?? false);
      if (!previous || taskUnreadKey(previous) !== taskUnreadKey(snapshot)) {
        void updateUnread(hostId, agentId).catch(() => undefined);
      }
    }) ?? (() => undefined),
  );
  createEffect(sources, (current, previous) => {
    const before = new Map(previous?.filter((host) => host.online).map((host) => [host.id, new Set(host.agentIds)]));
    targets = new Map(current.filter((host) => host.online).map((host) => [host.id, new Set(host.agentIds)]));
    for (const { id, agentIds, online } of current) {
      if (!online) continue;
      for (const agentId of agentIds) {
        if (before.get(id)?.has(agentId)) continue;
        const queue = hosts?.capabilities(id)?.includes(AGENT_TASKS_SUMMARIES_CAPABILITY) ? pagedReads : reads;
        queue.queue(JSON.stringify([id, agentId]), async () => {
          if (!targets.get(id)?.has(agentId)) return;
          const previous = lists[id]?.snapshots[agentId];
          const snapshot = await hosts?.listTasks?.(id, agentId);
          if (!snapshot || !targets.get(id)?.has(agentId)) return;
          if (lists[id]?.snapshots[agentId] === previous) {
            setLists((draft) => {
              draft[id] ??= { snapshots: {}, unread: {} };
              draft[id].snapshots[agentId] = snapshot;
            });
          }
          await updateUnread(id, agentId);
        });
      }
    }
  });
  return lists;
}
