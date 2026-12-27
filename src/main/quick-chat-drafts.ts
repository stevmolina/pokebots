// Puts the pictures of a Quick Chat message on the server of its agent. They are the same drafts as the
// files of a message in the main window.

import { type AttachmentDataInput, type DraftAttachment, LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import { uploadRemoteImports } from "./ipc/attachment-handlers";
import type { QuickChatSenderOptions } from "./quick-chat-sender";
import { decodeVoid } from "./remote-host-decoding";
import type { RemoteServerManager } from "./remote-server-manager";

export interface QuickChatDraftServers {
  agents: Pick<AgentService, "prepareImportedAttachments" | "discardDraftAttachment">;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability" | "uploadAttachment">;
}

interface Failure {
  readonly cause: unknown;
}

/** `servers` gives null until the services of the app run. */
export function quickChatDrafts(
  servers: () => QuickChatDraftServers | null,
): Pick<QuickChatSenderOptions, "prepareDraft" | "discardDraft"> {
  return {
    prepareDraft: (serverId: string, picture: AttachmentDataInput) =>
      Effect.suspend((): Effect.Effect<DraftAttachment[], Failure> => {
        const running = servers();
        if (!running) return Effect.fail({ cause: new Error(sourceText("error.app.notReady")) });
        return serverId === LOCAL_SERVER_ID
          ? running.agents.prepareImportedAttachments([], [picture])
          : uploadRemoteImports(running.remoteServers, serverId, { paths: [], data: [picture] });
      }).pipe(
        Effect.flatMap(([draft]) =>
          draft ? Effect.succeed(draft) : Effect.fail({ cause: new Error(sourceText("error.attachment.unavailable")) }),
        ),
      ),
    discardDraft: (serverId, draftId) =>
      Effect.suspend((): Effect.Effect<void, Failure> => {
        const running = servers();
        if (!running) return Effect.void;
        return serverId === LOCAL_SERVER_ID
          ? running.agents.discardDraftAttachment(draftId)
          : running.remoteServers.request(serverId, TEAM_API_ROUTES.attachment(draftId), decodeVoid, {
              method: "DELETE",
            });
      }),
  };
}
