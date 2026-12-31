import type { AgentStatus, MachineMetrics, ServerSummary } from "@pokebots/contracts/ipc";
import { runnerPressure } from "@pokebots/contracts/machine-pressure";
import { SESSION_RUNNER_NO_THREAD_LIMIT } from "@pokebots/contracts/team-protocol/session-runner-v2";
import type { NewAgentMachineChoice, NewAgentMachineProblem } from "@pokebots/ui/features/agents/NewAgentMachineRow";
import { createSignal, untrack } from "solid-js";
import { useAllMachines } from "../servers/all-machines-context";
import { machineState } from "../servers/machines-store";
import { orderServers } from "../servers/server-order";
import { useServers } from "../servers/servers-context";
import { agentsPort } from "./agents-port";

const LAST_CHOICE_STORAGE_KEY = "openbot:new-agent-machine";
/** A computer that says nothing for this long cannot take the agent, so the form does not wait more. */
const ANSWER_MS = 8_000;

export interface NewAgentMachineReading {
  id: string;
  problem: NewAgentMachineProblem | null;
  metrics: MachineMetrics | null;
}

/** A provider that can answer: on, and signed in or still in its check. An old host sends no list. */
export function hasAiAccount(status: AgentStatus): boolean {
  return (
    status.providers?.some((item) => !item.off && (item.state === "available" || item.state === "checking")) ?? true
  );
}

/** Auto's own measure: first the computers with room, then those with no reading, then the full ones. */
function rank(metrics: MachineMetrics | null): [group: number, pressure: number] {
  if (!metrics) return [1, 0];
  const { cpuPercent, memoryAvailableBytes, diskFreeBytes } = metrics;
  if (cpuPercent === null || memoryAvailableBytes === null || diskFreeBytes === null) return [1, 0];
  const pressure = runnerPressure({
    cpuPercent,
    memoryAvailableBytes,
    diskFreeBytes,
    runningThreads: 0,
    maxThreads: SESSION_RUNNER_NO_THREAD_LIMIT,
  });
  return pressure === undefined ? [2, 0] : [0, pressure];
}

/**
 * The computer for a new agent, of those that can take it: the first of `preferred` that can, else the
 * least busy. Computers that are equally busy keep their order. Null when none can take it.
 */
export function pickNewAgentMachine(
  readings: readonly NewAgentMachineReading[],
  preferred: readonly (string | null)[],
): string | null {
  const able = readings.filter((reading) => reading.problem === null);
  const wanted = preferred.find((id) => able.some((reading) => reading.id === id));
  if (wanted) return wanted;
  const ranked = able.toSorted((left, right) => {
    const [leftGroup, leftPressure] = rank(left.metrics);
    const [rightGroup, rightPressure] = rank(right.metrics);
    return leftGroup - rightGroup || leftPressure - rightPressure;
  });
  return ranked[0]?.id ?? null;
}

function withinAnswerTime<T>(read: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("No answer")), ANSWER_MS);
    read.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

async function readMachine(server: ServerSummary): Promise<NewAgentMachineReading> {
  const reading: NewAgentMachineReading = { id: server.id, problem: null, metrics: null };
  const state = machineState(server);
  if (state !== "online")
    return { ...reading, problem: state === "offline" || state === "sleeping" ? "offline" : "noAnswer" };
  const port = agentsPort();
  const [status, metrics] = await Promise.allSettled([
    withinAnswerTime(port.agent.getStatus(server.id)),
    // Without a reading the computer can still take the agent. It only ranks after the others.
    withinAnswerTime(port.storage.getMachineMetrics(server.id)),
  ]);
  if (status.status === "rejected") return { ...reading, problem: "noAnswer" };
  return {
    ...reading,
    problem: hasAiAccount(status.value) ? null : "noAccount",
    metrics: metrics.status === "fulfilled" ? metrics.value : null,
  };
}

function lastChoice(): string | null {
  return window.localStorage.getItem(LAST_CHOICE_STORAGE_KEY);
}

export interface NewAgentMachineState {
  /** The computer picker of the form. */
  choice: NewAgentMachineChoice;
  /** The computer to create on, or undefined while there is none. */
  server: () => ServerSummary | undefined;
  /** Keeps the computer that the user chose for the next new agent. */
  remember: () => void;
}

/**
 * The computer of a new agent in the "All machines" view with several computers. Undefined otherwise:
 * the agent goes to the open computer, and the form shows no picker. Call it once per form.
 *
 * `preferOpen`: the first agent of a computer stays on it unless the user chooses another one.
 */
export function createNewAgentMachine(preferOpen: boolean): NewAgentMachineState | undefined {
  const allMachines = useAllMachines();
  const { servers, activeServerId, localServerHidden } = useServers();
  const ordered = () => orderServers(servers(), localServerHidden());
  const asked = untrack(ordered);
  if (!untrack(allMachines.active) || asked.length < 2) return undefined;

  /** The machine chip that the sidebar shows alone is a choice too. */
  const preferred = untrack(() => [allMachines.filter(), preferOpen ? activeServerId() : lastChoice()]);
  const [readings, setReadings] = createSignal<NewAgentMachineReading[] | null>(null);
  const [chosen, setChosen] = createSignal<string | null>(null);
  void Promise.all(asked.map(readMachine)).then(setReadings);

  /** A computer that goes offline while the form is open cannot take the agent. */
  const current = (): NewAgentMachineReading[] =>
    (readings() ?? []).map((reading) => {
      const server = ordered().find((item) => item.id === reading.id);
      return server && machineState(server) !== "offline" ? reading : { ...reading, problem: "offline" };
    });
  const selectedId = () => {
    const own = chosen();
    if (own && current().some((reading) => reading.id === own && reading.problem === null)) return own;
    return pickNewAgentMachine(current(), preferred);
  };
  const server = () => ordered().find((item) => item.id === selectedId());

  return {
    server,
    remember: () => {
      const own = chosen();
      if (own && own === selectedId()) window.localStorage.setItem(LAST_CHOICE_STORAGE_KEY, own);
    },
    choice: {
      get machines() {
        return current().map((reading) => ({
          id: reading.id,
          name: ordered().find((item) => item.id === reading.id)?.name ?? reading.id,
          problem: reading.problem,
        }));
      },
      get selectedId() {
        return selectedId();
      },
      get finding() {
        return readings() === null;
      },
      get chosen() {
        return chosen() !== null && chosen() === selectedId();
      },
      onSelect: setChosen,
    },
  };
}
