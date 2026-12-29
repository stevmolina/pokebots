/**
 * What an OpenCode ACP client is made with, apart from where its values come from. The app reads them
 * from its stores; `pokebots-runner` reads them from the snapshot that the app sends it.
 */
import { customProviderOfModel } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AcpProviderOptions } from "./acp-client";
import { OPENCODE_ACP_FLAVOR } from "./acp-flavor-opencode";
import { acpSessionSteers, steerAcpSession } from "./acp-session-steering";
import { CUSTOM_ENDPOINT_SILENCE_MS, openCodeModelName, openCodeSignInMessage } from "./opencode-config";
import { hasOpenCodeProviderKey, readOpenCodeRefusalStatus } from "./opencode-usage";

/** A custom endpoint that OpenCode runs, without its key and headers. */
export interface OpenCodeEndpoint {
  readonly id: string;
  readonly name: string;
  readonly hasCredentials: boolean;
}

export interface OpenCodeClientValues {
  endpoints(): readonly OpenCodeEndpoint[];
  hasApiKey(): boolean;
  /** The environment of the CLI, to read its own sign-in. */
  environment(): NodeJS.ProcessEnv;
  servesModel?: ((modelId: string) => boolean) | undefined;
}

export function openCodeClientOptions(values: OpenCodeClientValues) {
  return {
    provider: "opencode",
    flavor: OPENCODE_ACP_FLAVOR,
    argv: ["acp"],
    env: {},
    signInMessage: openCodeSignInMessage(values.endpoints().length),
    modelName: (id, name) => openCodeModelName(id, name, () => values.endpoints()),
    // A stalled or refused turn on a custom endpoint names the endpoint, not OpenCode (#3234).
    customEndpoint: (modelId) => {
      const endpoint = customProviderOfModel(modelId, values.endpoints());
      return endpoint
        ? { name: endpoint.name, hasCredentials: endpoint.hasCredentials, stallMs: CUSTOM_ENDPOINT_SILENCE_MS }
        : null;
    },
    // `openCodeConfigEnv` sends the saved key only to OpenCode Go (#7550).
    savedKey: (modelId) => values.hasApiKey() && (modelId?.toLowerCase().startsWith("opencode-go/") ?? false),
    // OpenCode 2.3.0 sends a provider's 403 as a missing sign-in, also with a saved key (#10166).
    providerKeyStored: (provider) => Effect.runSync(hasOpenCodeProviderKey(provider, values.environment())),
    // OpenCode 2.2.5 sends a 401 and a 403 as the same `-32000`; its database keeps the status (#12281).
    providerRefusalStatus: (sessionId) =>
      Effect.runSync(readOpenCodeRefusalStatus(sessionId, values.environment())),
    servesModel: values.servesModel,
    steer: steerAcpSession,
    steers: acpSessionSteers,
  } satisfies AcpProviderOptions;
}
