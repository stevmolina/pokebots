import {
  DISCONNECTED_ONEPASSWORD_CONNECTOR,
  type OnePasswordConnectorDesktopApi,
  type OnePasswordConnectorStatus,
  type OnePasswordMachine,
  type OnePasswordMachines,
  type OnePasswordSetup,
} from "@pokebots/contracts/ipc";

/** How long the mock CLI takes to download, and to create the vault and the service account. */
const MOCK_INSTALL_MS = 1_500;
const MOCK_CONNECT_MS = 1_500;
/** How long the mock takes to make a server's service account and send its token. */
const MOCK_MACHINE_MS = 1_200;

const READY: OnePasswordSetup = { cli: "ready", cliVersion: "2.39.0", canInstall: true, appIntegration: true };

const CONNECTED: OnePasswordConnectorStatus = {
  ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
  state: "connected",
  setup: READY,
  vaultNames: ["Shared with Pokebots"],
  loginCount: 3,
};

/**
 * Starts with no CLI. Install puts one in place after a moment. Open 1Password stands for the user
 * turning on the CLI integration, which the next check finds. Connect then asks for one of two
 * accounts, as a CLI signed in to several does, and connects. A pasted token connects at once.
 */
export function createMockOnePasswordConnector(): OnePasswordConnectorDesktopApi {
  let status: OnePasswordConnectorStatus = {
    ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
    setup: { cli: "missing", cliVersion: null, canInstall: true, appIntegration: null },
  };
  let appOpened = false;
  /** Each connect, cancel and disconnect replaces the connection that a connect waits for. */
  let attempt = 0;
  const listeners = new Set<(status: OnePasswordConnectorStatus) => void>();
  const set = (next: OnePasswordConnectorStatus): OnePasswordConnectorStatus => {
    status = next;
    for (const listener of listeners) listener({ ...status });
    return { ...status };
  };
  const disconnected = (): OnePasswordConnectorStatus => ({
    ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
    setup: status.setup,
  });
  const api = {
    status: async () => ({ ...status }),
    checkSetup: async () => {
      if (status.setup.cli !== "ready") return { ...status };
      return set({ ...status, setup: { ...status.setup, appIntegration: appOpened } });
    },
    installCli: async () => {
      set({ ...status, error: null, setup: { ...status.setup, cli: "installing" } });
      await new Promise<void>((resolve) => setTimeout(resolve, MOCK_INSTALL_MS));
      return set({ ...status, setup: { ...READY, appIntegration: appOpened } });
    },
    openApp: async () => {
      appOpened = true;
    },
    connect: async ({ accountId }) => {
      attempt += 1;
      const current = attempt;
      if (!accountId)
        return set({
          ...disconnected(),
          state: "choose-account",
          accounts: [
            { id: "personal", label: "ada@example.com (my.1password.com)" },
            { id: "work", label: "ada@example.org (example.1password.com)" },
          ],
        });
      set({ ...disconnected(), state: "connecting" });
      await new Promise<void>((resolve) => setTimeout(resolve, MOCK_CONNECT_MS));
      if (current !== attempt) return { ...status };
      return set(CONNECTED);
    },
    connectWithToken: async (_token: string) => {
      attempt += 1;
      return set({ ...CONNECTED, setup: status.setup });
    },
    cancel: async () => {
      attempt += 1;
      return set(disconnected());
    },
    disconnect: async () => {
      attempt += 1;
      return set(disconnected());
    },
    onChanged: (listener: (status: OnePasswordConnectorStatus) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } satisfies Pick<
    OnePasswordConnectorDesktopApi,
    | "status"
    | "checkSetup"
    | "installCli"
    | "openApp"
    | "connect"
    | "connectWithToken"
    | "cancel"
    | "disconnect"
    | "onChanged"
  >;
  // The preview has one connection, so a joined server shows the same one.
  return {
    ...api,
    hostStatus: api.status,
    hostConnectWithToken: ({ token }) => api.connectWithToken(token),
    hostDisconnect: api.disconnect,
    ...createMockOnePasswordMachines(),
  };
}

/**
 * Four joined servers: one connected, one not set up, one where the user is a member, and one that
 * needs an update. Connect makes the server's service account after a moment; Remove forgets it
 * and keeps the name for the 1Password.com step.
 */
function createMockOnePasswordMachines(): Pick<
  OnePasswordConnectorDesktopApi,
  "machines" | "connectMachine" | "connectAllMachines" | "removeMachine" | "setAutomaticMachines" | "onMachinesChanged"
> {
  const machine = (serverId: string, name: string, rest: Partial<OnePasswordMachine>): OnePasswordMachine => ({
    serverId,
    name,
    state: "not-set-up",
    loginCount: null,
    serviceAccountName: null,
    error: null,
    ...rest,
  });
  let list: OnePasswordMachines = {
    automatic: true,
    machines: [
      machine("studio", "Studio", { state: "connected", loginCount: 3, serviceAccountName: "Pokebots on Studio" }),
      machine("office-vps", "Office VPS", {}),
      machine("team-box", "Team box", { state: "member" }),
      machine("old-mini", "Old mini", { state: "needs-update" }),
    ],
  };
  const listeners = new Set<(machines: OnePasswordMachines) => void>();
  const set = (next: OnePasswordMachines): OnePasswordMachines => {
    list = next;
    for (const listener of listeners) listener(structuredClone(list));
    return structuredClone(list);
  };
  const update = (serverId: string, change: Partial<OnePasswordMachine>) =>
    set({
      ...list,
      machines: list.machines.map((item) => (item.serverId === serverId ? { ...item, ...change } : item)),
    });
  const setUp = async (serverId: string) => {
    const target = list.machines.find((item) => item.serverId === serverId);
    if (!target || !["not-set-up", "failed", "removed"].includes(target.state)) return;
    update(serverId, { state: "setting-up", error: null });
    await new Promise<void>((resolve) => setTimeout(resolve, MOCK_MACHINE_MS));
    update(serverId, { state: "connected", loginCount: 3, serviceAccountName: `Pokebots on ${target.name}` });
  };
  return {
    machines: async () => structuredClone(list),
    connectMachine: async (serverId) => {
      await setUp(serverId);
      return structuredClone(list);
    },
    connectAllMachines: async () => {
      for (const item of list.machines)
        if (item.state === "not-set-up" || item.state === "failed") await setUp(item.serverId);
      return structuredClone(list);
    },
    removeMachine: async (serverId) => update(serverId, { state: "removed", loginCount: null }),
    setAutomaticMachines: async (automatic) => set({ ...list, automatic }),
    onMachinesChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
