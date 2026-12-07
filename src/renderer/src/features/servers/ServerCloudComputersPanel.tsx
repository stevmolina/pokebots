import type {
  AgentComputerAccountAllowance,
  AgentComputerStatus,
  ComputerManagementInput,
  IntegrationStatus,
} from "@pokebots/contracts/ipc";
import type { AgentComputerPort } from "@pokebots/team-client/agent-computer";
import type { MarketplaceBuiltIn } from "@pokebots/ui/features/marketplace/marketplace-built-ins";
import type { CloudComputer } from "@pokebots/ui/features/servers/CloudComputerList";
import { AgentComputerPanel } from "@pokebots/ui/features/settings/AgentComputerPanel";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, onCleanup } from "solid-js";

/** Where a person makes an Agent Computer API key. */
const AGENT_COMPUTER_KEYS_URL = "https://computer.mcpbox.dev/keys";

/**
 * Server settings > Cloud computers, for this computer or a joined server with `agent-computer-v1`.
 * Every call goes through main, which talks to this server's service or to the host's routes.
 */
export interface ServerCloudComputersOptions {
  api: AgentComputerPort;
  management?: boolean | undefined;
  openUrl: (url: string) => void;
  /**
   * Whether the built-in integrations of the server work now (`integration-status-v1`). Absent: the
   * host does not say, and the page shows no built-in state.
   */
  integrationStatus?: ((serverId: string) => Promise<IntegrationStatus>) | undefined;
  /** The server is a joined server, whose owner signs it in to Pokebots. */
  remote?: boolean | undefined;
}

export function ServerCloudComputersPanel(props: {
  serverId: string;
  api: AgentComputerPort;
  management?: boolean | undefined;
  openUrl: (url: string) => void;
  integrationStatus?: ((serverId: string) => Promise<IntegrationStatus>) | undefined;
  remote?: boolean | undefined;
}) {
  const { t, errorMessage } = useText();
  const api = () => props.api;
  const [screenshot, setScreenshot] = createSignal<string | null>(null);
  const [allowance, setAllowance] = createSignal<AgentComputerAccountAllowance | null>(null);
  const [status, setStatus] = createSignal<AgentComputerStatus | null>(null);
  const [statusError, setStatusError] = createSignal<string | null>(null);
  const [machines, setMachines] = createSignal<readonly CloudComputer[] | null>(null);
  const [machinesError, setMachinesError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [builtIn, setBuiltIn] = createSignal<MarketplaceBuiltIn | null>(null);
  /** Bumped for each server, so an answer for an earlier server is dropped. */
  let generation = 0;
  let builtInRead = 0;
  /* The state line of the built-in Agent Computer, as the Apps tab shows it. A failed read shows none. */
  createEffect(
    () => ({ serverId: props.serverId, read: props.integrationStatus }),
    ({ serverId, read }) => {
      const current = ++builtInRead;
      setBuiltIn(null);
      void read?.(serverId).then(
        (status) => {
          const entry = status.integrations.find((item) => item.integration === "computer");
          if (current === builtInRead && entry && entry.state !== "unavailable")
            setBuiltIn({ id: "computer", state: entry.state, reason: entry.reason, failedAt: entry.failedAt });
        },
        () => undefined,
      );
    },
  );
  onCleanup(() => {
    generation++;
  });

  async function loadMachines(serverId: string, current: number): Promise<void> {
    try {
      const list = await api().machines(serverId);
      const metadata = props.management
        ? await api().manage({ operation: "list", target: "registry", size: "standard", confirm: "no" }, serverId)
        : null;
      if (current !== generation) return;
      setMachines(
        list.machines.map((machine) => ({
          ...machine,
          size: metadata?.sizes.find((row) => row.id === machine.id)?.size,
        })),
      );
      setMachinesError(null);
    } catch (error) {
      if (current === generation) setMachinesError(errorMessage(error, t("server.cloudComputers.loadFailed")));
    }
  }

  function seen(next: AgentComputerStatus, serverId: string, current: number): void {
    if (current !== generation) return;
    setScreenshot(null);
    setStatus(next);
    setStatusError(null);
    setMachines(null);
    if (next.connected) void loadMachines(serverId, current);
    else setMachines(null);
  }

  async function loadAllowance(serverId: string, current: number): Promise<void> {
    try {
      const value = await api().allowance?.(serverId);
      if (current === generation) setAllowance(value ?? null);
    } catch {
      if (current === generation) setAllowance(null);
    }
  }

  createEffect(
    () => ({ serverId: props.serverId, api: props.api }),
    ({ serverId, api }) => {
      const current = ++generation;
      setBusy(null);
      setScreenshot(null);
      setStatus(null);
      setAllowance(null);
      void loadAllowance(serverId, current);
      setMachines(null);
      setStatusError(null);
      setMachinesError(null);
      api.status(serverId).then(
        (next) => seen(next, serverId, current),
        (error: unknown) => {
          if (current === generation) setStatusError(errorMessage(error, t("server.cloudComputers.statusFailed")));
        },
      );
    },
  );

  async function act(key: string, action: (serverId: string) => Promise<AgentComputerStatus>): Promise<void> {
    if (busy()) return;
    const serverId = props.serverId;
    const current = ++generation;
    setBusy(key);
    try {
      seen(await action(serverId), serverId, current);
    } catch (error) {
      if (current === generation) setStatusError(errorMessage(error, t("server.cloudComputers.statusFailed")));
    } finally {
      if (current === generation) setBusy(null);
    }
  }

  async function refresh(): Promise<void> {
    if (busy()) return;
    const current = ++generation;
    setBusy("refresh");
    try {
      await loadAllowance(props.serverId, current);
      if (status()?.connected) await loadMachines(props.serverId, current);
    } finally {
      if (current === generation) setBusy(null);
    }
  }

  async function manage(input: ComputerManagementInput): Promise<void> {
    if (busy()) return;
    const serverId = props.serverId;
    const current = ++generation;
    setBusy(input.operation);
    setMachinesError(null);
    setScreenshot(null);
    try {
      const result = await api().manage(input, serverId);
      if (current !== generation) return;
      setScreenshot(result.screenshot);
      await loadMachines(serverId, current);
    } catch (error) {
      if (current === generation) setMachinesError(errorMessage(error, t("server.cloudComputers.loadFailed")));
    } finally {
      if (current === generation) setBusy(null);
    }
  }

  return (
    <AgentComputerPanel
      builtIn={builtIn()}
      builtInRemote={props.remote}
      onManage={props.management ? manage : undefined}
      screenshot={screenshot()}
      status={status()}
      allowance={allowance()}
      statusError={statusError()}
      machines={machines()}
      machinesError={machinesError()}
      busy={busy()}
      onConnect={(apiKey) => void act("connect", (serverId) => api().connect(apiKey, serverId))}
      onTest={() => void act("test", (serverId) => api().test(serverId))}
      onDisconnect={() => void act("disconnect", (serverId) => api().disconnect(serverId))}
      onRefresh={() => void refresh()}
      onOpenLiveView={(url) => props.openUrl(url)}
      onGetKey={() => props.openUrl(AGENT_COMPUTER_KEYS_URL)}
    />
  );
}
