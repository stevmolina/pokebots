import type {
  AgentComputerAccountAllowance,
  AgentComputerStatus,
  ComputerManagementInput,
  IntegrationStatus,
  ServerSummary,
} from "@pokebots/contracts/ipc";
import { COMPUTER_ACCOUNT_MACHINES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-computer-v1";
import type { AgentComputerPort } from "@pokebots/team-client/agent-computer";
import { Alert } from "@pokebots/ui";
import type { MarketplaceBuiltIn } from "@pokebots/ui/features/marketplace/marketplace-built-ins";
import type { CloudComputer } from "@pokebots/ui/features/servers/CloudComputerList";
import { AgentComputerPanel } from "@pokebots/ui/features/settings/AgentComputerPanel";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { serverSupportsCapability } from "./server-capabilities";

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

export function ServerCloudComputersPage(props: {
  server: ServerSummary | undefined;
  options: ServerCloudComputersOptions | undefined;
}) {
  const { t } = useText();
  const target = () => {
    const server = props.server;
    const options = props.options;
    return server && options ? { server, options } : undefined;
  };
  return (
    <Show when={target()} fallback={<Alert tone="danger">{t("server.cloudComputers.unavailable")}</Alert>}>
      {(target) => (
        <ServerCloudComputersPanel
          {...target().options}
          serverId={target().server.id}
          accountMachines={serverSupportsCapability(target().server, COMPUTER_ACCOUNT_MACHINES_CAPABILITY)}
          standalone
        />
      )}
    </Show>
  );
}

export function ServerCloudComputersPanel(props: {
  serverId: string;
  standalone?: boolean | undefined;
  accountMachines: boolean;
  api: AgentComputerPort;
  management?: boolean | undefined;
  openUrl: (url: string) => void;
  integrationStatus?: ((serverId: string) => Promise<IntegrationStatus>) | undefined;
  remote?: boolean | undefined;
}) {
  const { t, errorMessage } = useText();
  const api = () => props.api;
  const [screenshot, setScreenshot] = createSignal<{ machineId: string; image: string } | null>(null);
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

  async function loadMachines(serverId: string, current: number, connected: boolean): Promise<void> {
    try {
      const list = await api().machines(serverId);
      if (current !== generation) return;
      const metadata =
        connected && props.management
          ? await api()
              .manage({ operation: "list", target: "registry", size: "standard", confirm: "no" }, serverId)
              .catch(() => null)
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

  async function seen(next: AgentComputerStatus, serverId: string, current: number): Promise<void> {
    if (current !== generation) return;
    setScreenshot(null);
    setStatus(next);
    setStatusError(null);
    setMachines(null);
    setMachinesError(null);
    setAllowance(null);
    if (next.connected) {
      await loadMachines(serverId, current, true);
      return;
    }
    try {
      const value = await api().allowance?.(serverId);
      if (current !== generation || !value) return;
      setAllowance(value);
      if (props.accountMachines) await loadMachines(serverId, current, false);
    } catch {
      // An unavailable account leaves the optional key form available.
    }
  }

  createEffect(
    () => ({ serverId: props.serverId, api: props.api, accountMachines: props.accountMachines }),
    ({ serverId, api }) => {
      const current = ++generation;
      setBusy(null);
      setScreenshot(null);
      setStatus(null);
      setAllowance(null);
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
      await seen(await action(serverId), serverId, current);
    } catch (error) {
      if (current === generation) setStatusError(errorMessage(error, t("server.cloudComputers.statusFailed")));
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
      if (input.operation === "screenshot" && result.screenshot) {
        setScreenshot({ machineId: input.target, image: result.screenshot });
      }
      await loadMachines(serverId, current, true);
    } catch (error) {
      if (current === generation) setMachinesError(errorMessage(error, t("server.cloudComputers.loadFailed")));
    } finally {
      if (current === generation) setBusy(null);
    }
  }

  return (
    <AgentComputerPanel
      standalone={props.standalone}
      builtIn={builtIn()}
      builtInRemote={props.remote}
      onManage={props.management && status()?.connected ? manage : undefined}
      screenshot={screenshot()}
      status={status()}
      allowance={allowance()}
      accountMachines={props.accountMachines}
      statusError={statusError()}
      machines={machines()}
      machinesError={machinesError()}
      busy={busy()}
      onConnect={(apiKey) => void act("connect", (serverId) => api().connect(apiKey, serverId))}
      onTest={() => void act("test", (serverId) => api().test(serverId))}
      onDisconnect={() => void act("disconnect", (serverId) => api().disconnect(serverId))}
      onRefresh={() => void act("refresh", (serverId) => api().status(serverId))}
      onOpenLiveView={(url) => props.openUrl(url)}
      onGetKey={() => props.openUrl(AGENT_COMPUTER_KEYS_URL)}
    />
  );
}
