import { isBoolean, isDynamicRecord, isNumber, isString } from "./runtime-values";

/**
 * The 1Password connection of this computer: a service account that reads one vault the user shares
 * with Pokebots. The embedded browser fills logins from it. The token never crosses to the renderer.
 *
 * - `disconnected`: no token is stored.
 * - `connecting`: the 1Password CLI creates the vault and the service account. 1Password can ask the
 *   user to approve it.
 * - `choose-account`: the CLI is signed in to several accounts. The user picks one in `accounts`.
 * - `connected`: the browser fills logins from `vaultNames`.
 */
export type OnePasswordConnectorState = "disconnected" | "connecting" | "choose-account" | "connected";

function isOnePasswordConnectorState(value: unknown): value is OnePasswordConnectorState {
  return value === "disconnected" || value === "connecting" || value === "choose-account" || value === "connected";
}

export interface OnePasswordAccount {
  id: string;
  /** The email and the sign-in address, as the user knows the account. */
  label: string;
}

/**
 * The 1Password CLI that Connect runs.
 *
 * - `checking`: Pokebots looks for it.
 * - `missing`: no CLI of version 2.18 or later is on this computer.
 * - `installing`: Pokebots downloads its own copy.
 * - `ready`: Connect can run.
 */
export type OnePasswordCliState = "checking" | "missing" | "installing" | "ready";

function isOnePasswordCliState(value: unknown): value is OnePasswordCliState {
  return value === "checking" || value === "missing" || value === "installing" || value === "ready";
}

/** What Connect needs on this computer, as steps the page shows before it. */
export interface OnePasswordSetup {
  cli: OnePasswordCliState;
  cliVersion: string | null;
  /** False when Pokebots has no CLI build for this computer. The user installs it from 1Password. */
  canInstall: boolean;
  /**
   * Whether the 1Password app lets the CLI use the user's accounts (Settings > Developer). Null
   * until the CLI is ready and was asked.
   */
  appIntegration: boolean | null;
}

export interface OnePasswordConnectorStatus {
  state: OnePasswordConnectorState;
  setup: OnePasswordSetup;
  /** Set only in `choose-account`. */
  accounts: OnePasswordAccount[];
  /** The vaults that the service account reads. Empty when not connected. */
  vaultNames: string[];
  /** The logins that the browser can fill, or null when not counted yet. */
  loginCount: number | null;
  /** The last connection failure, as a sentence. Null after a success or a cancel. */
  error: string | null;
}

export const DISCONNECTED_ONEPASSWORD_CONNECTOR: OnePasswordConnectorStatus = {
  state: "disconnected",
  setup: { cli: "checking", cliVersion: null, canInstall: false, appIntegration: null },
  accounts: [],
  vaultNames: [],
  loginCount: null,
  error: null,
};

/** `accountId` is null for the account the CLI uses when it is signed in to only one. */
export interface OnePasswordConnectInput {
  accountId: string | null;
}

/** A service account token for a joined server's connection (`onepassword-connector-v1`). */
export interface OnePasswordHostConnectInput {
  token: string;
}

function parseOnePasswordAccount(value: unknown): OnePasswordAccount | null {
  if (!isDynamicRecord(value) || !isString(value.id) || !isString(value.label)) return null;
  return { id: value.id, label: value.label };
}

function parseOnePasswordSetup(value: unknown): OnePasswordSetup | null {
  if (
    !isDynamicRecord(value) ||
    !isOnePasswordCliState(value.cli) ||
    !(value.cliVersion === null || isString(value.cliVersion)) ||
    !isBoolean(value.canInstall) ||
    !(value.appIntegration === null || isBoolean(value.appIntegration))
  ) {
    return null;
  }
  return {
    cli: value.cli,
    cliVersion: value.cliVersion,
    canInstall: value.canInstall,
    appIntegration: value.appIntegration,
  };
}

/** Returns null for a value that is not a connector status in the desktop shape. */
export function parseOnePasswordConnectorStatus(value: unknown): OnePasswordConnectorStatus | null {
  const setup = isDynamicRecord(value) ? parseOnePasswordSetup(value.setup) : null;
  if (
    !setup ||
    !isDynamicRecord(value) ||
    !isOnePasswordConnectorState(value.state) ||
    !Array.isArray(value.accounts) ||
    !Array.isArray(value.vaultNames) ||
    !value.vaultNames.every(isString) ||
    !(value.loginCount === null || isNumber(value.loginCount)) ||
    !(value.error === null || isString(value.error))
  ) {
    return null;
  }
  const accounts: OnePasswordAccount[] = [];
  for (const item of value.accounts) {
    const account = parseOnePasswordAccount(item);
    if (!account) return null;
    accounts.push(account);
  }
  return {
    state: value.state,
    setup,
    accounts,
    vaultNames: [...value.vaultNames],
    loginCount: value.loginCount,
    error: value.error,
  };
}

/**
 * The status of a joined server's connection (`onepassword-connector-v1`), in the desktop shape. The
 * host connects with a token only, so the status has no setup steps and no accounts. A state that this
 * build does not know shows as not connected. Throws for a value that is not a host status.
 */
export function decodeHostOnePasswordConnectorStatus(value: unknown): OnePasswordConnectorStatus {
  if (
    !isDynamicRecord(value) ||
    !isString(value.state) ||
    !Array.isArray(value.vaultNames) ||
    !value.vaultNames.every(isString) ||
    !(value.loginCount === null || isNumber(value.loginCount)) ||
    !(value.error === null || isString(value.error))
  ) {
    throw new Error("Invalid 1Password connector response.");
  }
  const state = value.state === "connecting" || value.state === "connected" ? value.state : "disconnected";
  return {
    ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
    state,
    vaultNames: state === "connected" ? [...value.vaultNames] : [],
    loginCount: state === "connected" ? value.loginCount : null,
    error: value.error,
  };
}

/**
 * One joined server that this computer can set up with its own read-only 1Password service account.
 *
 * - `connected`: the host reads the shared vault. `loginCount` is null until the host counted the logins.
 * - `not-set-up`: the host has no 1Password connection.
 * - `setting-up`: this computer creates the service account and sends its token to the host.
 * - `failed`: the last setup failed. `error` tells why.
 * - `removed`: the user removed it. The host forgot its token; the service account stays in 1Password
 *   until the user revokes it there.
 * - `member`: the user is not an owner or admin of the server.
 * - `offline`: the server is not connected now.
 * - `needs-update`: the server does not have `onepassword-connector-v1`.
 * - `checking`: the server's capabilities or its 1Password status are not known yet.
 */
export type OnePasswordMachineState =
  | "connected"
  | "not-set-up"
  | "setting-up"
  | "failed"
  | "removed"
  | "member"
  | "offline"
  | "needs-update"
  | "checking";

const ONEPASSWORD_MACHINE_STATES: ReadonlySet<string> = new Set<OnePasswordMachineState>([
  "connected",
  "not-set-up",
  "setting-up",
  "failed",
  "removed",
  "member",
  "offline",
  "needs-update",
  "checking",
]);

function isOnePasswordMachineState(value: unknown): value is OnePasswordMachineState {
  return isString(value) && ONEPASSWORD_MACHINE_STATES.has(value);
}

export interface OnePasswordMachine {
  serverId: string;
  name: string;
  state: OnePasswordMachineState;
  loginCount: number | null;
  /**
   * The name of the service account that this computer made for the server, such as "Pokebots on
   * Studio", so the user can find it on 1Password.com. Null when this computer did not make one.
   */
  serviceAccountName: string | null;
  /** Why the last setup or status read failed, as a sentence. */
  error: string | null;
}

/** The joined servers that this computer sets up with 1Password. It never holds a token. */
export interface OnePasswordMachines {
  /** Sets up each new server that this computer can set up, once. */
  automatic: boolean;
  machines: OnePasswordMachine[];
}

export const NO_ONEPASSWORD_MACHINES: OnePasswordMachines = { automatic: true, machines: [] };

function parseOnePasswordMachine(value: unknown): OnePasswordMachine | null {
  if (
    !isDynamicRecord(value) ||
    !isString(value.serverId) ||
    !isString(value.name) ||
    !isOnePasswordMachineState(value.state) ||
    !(value.loginCount === null || isNumber(value.loginCount)) ||
    !(value.serviceAccountName === null || isString(value.serviceAccountName)) ||
    !(value.error === null || isString(value.error))
  ) {
    return null;
  }
  return {
    serverId: value.serverId,
    name: value.name,
    state: value.state,
    loginCount: value.loginCount,
    serviceAccountName: value.serviceAccountName,
    error: value.error,
  };
}

/** Returns null for a value that is not a machine list. */
export function parseOnePasswordMachines(value: unknown): OnePasswordMachines | null {
  if (!isDynamicRecord(value) || !isBoolean(value.automatic) || !Array.isArray(value.machines)) return null;
  const machines: OnePasswordMachine[] = [];
  for (const item of value.machines) {
    const machine = parseOnePasswordMachine(item);
    if (!machine) return null;
    machines.push(machine);
  }
  return { automatic: value.automatic, machines };
}
