import {
  decodePullInput,
  decodePullResult,
  PULLS_CAPABILITY,
  PULLS_ROUTE,
} from "@pokebots/contracts/team-protocol/pulls-v1";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ChatPulls } from "../chat-pulls";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";
import type { RemoteServerManager } from "../remote-server-manager";

export function chatPullsHandlers(
  service: ChatPulls,
  servers: Pick<RemoteServerManager, "supportsCapability" | "request">,
): Pick<IpcGroupHandlers, "chatPulls"> {
  return {
    chatPulls: {
      run: scopedHandler(decodePullInput, {
        local: (input) => service.run(input, { owner: true, write: true, visible: () => true }),
        remote: (input, id) => {
          if (!servers.supportsCapability(id, PULLS_CAPABILITY))
            return Promise.resolve({ write: false, error: "access" as const, pulls: [] });
          return runCauseEffect(
            servers.request(id, PULLS_ROUTE, decodePullResult, { method: "POST", body: { ...input } }),
          );
        },
      }),
    },
  };
}
