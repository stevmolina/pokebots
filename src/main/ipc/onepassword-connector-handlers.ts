// The one 1Password connection of this computer: connect through the 1Password CLI or with a pasted
// service account token, cancel, and disconnect. The `host*` endpoints read, connect with a token,
// and disconnect a joined server's connection (`onepassword-connector-v1`). The `*Machines` endpoints
// set up the joined servers of the user from this computer, each with its own service account.

import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  decodeHostOnePasswordConnectorStatus,
  type OnePasswordConnectInput,
  type OnePasswordHostConnectInput,
} from "@pokebots/contracts/ipc";
import type { TeamCurrentCapability } from "@pokebots/contracts/team-protocol/current";
import {
  ONEPASSWORD_CONNECTOR_CAPABILITY,
  ONEPASSWORD_CONNECTOR_ROUTES,
} from "@pokebots/contracts/team-protocol/onepassword-connector-v1";
import { sourceText } from "@pokebots/i18n/source";
import { registerSecretValue } from "@pokebots/logging";
import type { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { OnePasswordConnectorService } from "../onepassword-connector-service";
import type { OnePasswordMachinesService } from "../onepassword-machines-service";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";
import { isObject, requireString, stringPayload } from "./validation";

/** A service account token is a few hundred characters; a much longer value is not one. */
const MAX_TOKEN_LENGTH = 4096;

// Only the methods these endpoints call, so a test can pass a double without an assertion.
export interface OnePasswordConnectorIpcDependencies {
  onePasswordConnector: Pick<
    OnePasswordConnectorService,
    "status" | "checkSetup" | "installCli" | "openApp" | "connect" | "connectWithToken" | "cancel" | "disconnect"
  >;
  onePasswordMachines: Pick<
    OnePasswordMachinesService,
    "machines" | "connectMachine" | "connectAllMachines" | "removeMachine" | "setAutomatic"
  >;
  remoteServers: {
    supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
    request<T>(
      serverId: string,
      path: string,
      decoder: ResponseDecoder<T>,
      init?: RemoteRequestInit,
    ): Effect.Effect<T, RemoteWorkflowError>;
  };
}

function decodeConnectInput(value: unknown): OnePasswordConnectInput {
  if (!isObject(value)) throw new Error("Invalid 1Password connect input.");
  return {
    accountId: value.accountId === null ? null : requireString(value.accountId, "accountId", INPUT_LIMITS.identifier),
  };
}

function decodeAutomatic(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid 1Password automatic setup setting.");
  return value;
}

function decodeHostConnectInput(value: unknown): OnePasswordHostConnectInput {
  if (!isObject(value)) throw new Error("Invalid 1Password connect input.");
  const token = requireString(value.token, "token", MAX_TOKEN_LENGTH);
  registerSecretValue(token.trim());
  return { token };
}

/**
 * The renderer names an account from the list main gave it, or hands over a token once. It never
 * names a CLI path, a download, a vault or a command: main builds each `op` call and the install
 * from the release it pins.
 */
export function onePasswordConnectorIpcHandlers({
  onePasswordConnector,
  onePasswordMachines,
  remoteServers,
}: OnePasswordConnectorIpcDependencies): Pick<IpcGroupHandlers, "onePasswordConnector"> {
  function post(serverId: string, path: string, body: OnePasswordHostConnectInput | Record<string, never> = {}) {
    if (!remoteServers.supportsCapability(serverId, ONEPASSWORD_CONNECTOR_CAPABILITY))
      throw new Error(sourceText("error.team.connectorsUnsupported"));
    return runCauseEffect(
      remoteServers.request(serverId, path, decodeHostOnePasswordConnectorStatus, { method: "POST", body }),
    );
  }

  return {
    onePasswordConnector: {
      status: handler(() => onePasswordConnector.status()),
      checkSetup: handler(() => runCauseEffect(onePasswordConnector.checkSetup())),
      installCli: handler(() => runCauseEffect(onePasswordConnector.installCli())),
      openApp: handler(() => runCauseEffect(onePasswordConnector.openApp())),
      connect: payloadHandler(decodeConnectInput, (input) => runCauseEffect(onePasswordConnector.connect(input))),
      connectWithToken: payloadHandler(stringPayload("token", MAX_TOKEN_LENGTH), (token) =>
        runCauseEffect(onePasswordConnector.connectWithToken(token)),
      ),
      cancel: handler(() => onePasswordConnector.cancel()),
      disconnect: handler(() => runCauseEffect(onePasswordConnector.disconnect())),
      hostStatus: scopedQueryHandler({
        local: () => onePasswordConnector.status(),
        remote: (serverId) => post(serverId, ONEPASSWORD_CONNECTOR_ROUTES.status),
      }),
      hostConnectWithToken: scopedHandler(decodeHostConnectInput, {
        local: ({ token }) => runCauseEffect(onePasswordConnector.connectWithToken(token)),
        remote: ({ token }, serverId) => post(serverId, ONEPASSWORD_CONNECTOR_ROUTES.connect, { token: token.trim() }),
      }),
      hostDisconnect: scopedQueryHandler({
        local: () => runCauseEffect(onePasswordConnector.disconnect()),
        remote: (serverId) => post(serverId, ONEPASSWORD_CONNECTOR_ROUTES.disconnect),
      }),
      // Local only, on purpose: this computer's 1Password app and CLI make each machine's token, and a
      // joined server or the web client has neither. The renderer names a server only; main checks
      // that it is a joined server that the user administers before anything is made for it.
      machines: handler(() => runCauseEffect(onePasswordMachines.machines())),
      connectMachine: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(onePasswordMachines.connectMachine(serverId)),
      ),
      connectAllMachines: handler(() => runCauseEffect(onePasswordMachines.connectAllMachines())),
      removeMachine: payloadHandler(stringPayload("serverId"), (serverId) =>
        runCauseEffect(onePasswordMachines.removeMachine(serverId)),
      ),
      setAutomaticMachines: payloadHandler(decodeAutomatic, (automatic) =>
        runCauseEffect(onePasswordMachines.setAutomatic(automatic)),
      ),
    },
  };
}
