import { expandAttachmentReferences } from "@pokebots/contracts/attachment-references";
import type { AgentTask, AgentTaskRuntime } from "@pokebots/contracts/ipc";
import { labelScreenQuotes } from "@pokebots/contracts/screen-context";
import { createSignal } from "solid-js";

/** The id of a thread that has no task yet. The host never gets this id. */
const STARTING_THREAD_PREFIX = "starting:";
const TITLE_LIMIT = 80;

export const isStartingThreadId = (id: string): boolean => id.startsWith(STARTING_THREAD_PREFIX);

/**
 * A thread whose first message left the message box and that the host has not confirmed yet. It shows
 * at once, under its own id, and takes the id of its task when the host answers.
 */
export interface StartingThread {
  id: string;
  serverId: string;
  agentId: string;
  /** The first line of the message. Empty when the message has no text yet. */
  title: string;
  createdAt: string;
  runtime: AgentTaskRuntime | null;
  runOn: string | null;
  /** A start left for the host, so the host may have the thread already. */
  attempted: boolean;
  /** The user chose another model after the start left. The task gets it when the host answers. */
  runtimeChanged: boolean;
  /** The host refused the start. */
  failed: boolean;
  /** The task that the host made. */
  task: AgentTask | null;
  /** The view, its messages and its message box moved to the task. The entry then only maps the old id. */
  done: boolean;
}

/**
 * The threads of this window that wait for their start. It is not part of the state of one server: a
 * start in flight outlives a server switch, as its pending message does. A read gives the last write
 * at once. The list lives in memory only, as the pending messages do.
 */
function createStartingThreads() {
  const entries = new Map<string, StartingThread>();
  // The entries live in the map; the signal only tells readers that they changed.
  const [version, setVersion] = createSignal(0);
  const changed = () => setVersion((current) => current + 1);
  const read = () => {
    version();
    return [...entries.values()];
  };

  return {
    add(
      input: Pick<StartingThread, "serverId" | "agentId" | "runtime" | "runOn"> & {
        text: string;
        clientMessageId: string;
      },
    ): StartingThread {
      const { text, clientMessageId, ...rest } = input;
      const entry: StartingThread = {
        ...rest,
        id: `${STARTING_THREAD_PREFIX}${clientMessageId}`,
        title: startingTitle(text),
        createdAt: new Date().toISOString(),
        attempted: false,
        runtimeChanged: false,
        failed: false,
        task: null,
        done: false,
      };
      entries.set(entry.id, entry);
      changed();
      return entry;
    },
    get(id: string): StartingThread | undefined {
      version();
      return entries.get(id);
    },
    update(id: string, patch: Partial<Omit<StartingThread, "id">>): void {
      const entry = entries.get(id);
      if (!entry) return;
      entries.set(id, { ...entry, ...patch });
      changed();
    },
    remove(id: string): void {
      if (entries.delete(id)) changed();
    },
    /** The threads of an agent that still wait, the oldest first. */
    waiting: (serverId: string, agentId: string): StartingThread[] =>
      read().filter((entry) => !entry.done && entry.serverId === serverId && entry.agentId === agentId),
    /** The threads of a server that have their task. */
    started: (serverId: string): StartingThread[] =>
      read().filter((entry) => entry.done && entry.task !== null && entry.serverId === serverId),
    forgetAgent(serverId: string, agentId: string): void {
      for (const entry of [...entries.values()])
        if (entry.serverId === serverId && entry.agentId === agentId) entries.delete(entry.id);
      changed();
    },
  };
}

export type StartingThreads = ReturnType<typeof createStartingThreads>;

/** The starting threads of this window. */
export const startingThreads = createStartingThreads();

function startingTitle(text: string): string {
  const line = labelScreenQuotes(expandAttachmentReferences(text)).trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : line;
}
