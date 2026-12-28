// Bytes leaving the machine: draft attachments, shared files and workspace files.
//
// These four routes are the only ones that write a body themselves instead of going through
// `json`, so they are also the only ones that must return `"handled"` explicitly - a bare `return`
// here would read as `"unmatched"` and let the router answer 404 over a response it had already
// finished.
//
// Any authenticated member may fetch any attachment id or any path. The containment check that
// makes that safe - the path being inside the shared or workspace directory - lives in
// `AgentService`. Only the workspace route reads the role: an owner or admin reads a workspace file
// as the local user does, also outside the workspace when the agent's workspace access is
// unrestricted. What is enforced here is the size ceiling and the length limits, and it must stay
// enforced here because this is the only caller that reads a path off the wire.
//
// A download goes from disk to the socket in stream chunks, so ten parallel 100 MB downloads do not
// hold 1 GB in main. An upload must be in memory, because `prepareImportedAttachments` takes bytes,
// so `attachmentUploads` lets only a small number of them read a body at the same time.

import { open, stat } from "node:fs/promises";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";
import { ATTACHMENT_LIMITS, INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { canAdministerServer } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { attachmentRangeName, decodeAttachmentRange } from "@pokebots/contracts/team-protocol/attachment-ranges-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Deferred, Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import { remoteCall } from "../remote-service-effects";
import type {
  TeamApiAgents,
  TeamApiAttachmentPosters,
  TeamApiAttachmentPreviews,
  TeamApiMailbox,
} from "./dependencies";
import { HttpError } from "./http-error";
import { stampHttpResponseTiming } from "./http-timing";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { pathIdentifier, readBinary } from "./request-helpers";
import { rethrowWorkspacePathError } from "./route-workspace-directory";

// Each upload holds its body, up to 100 MB, until the attachment is on disk. Two at a time keep that
// below 200 MB on a 4 GB hosted server. A third upload waits for a slot. Node's request timeout
// (300 s) still counts while it waits, so a very slow pair of uploads can make it fail with 408.
const ATTACHMENT_UPLOAD_SLOTS = 2;

/**
 * A released slot goes directly to the oldest waiting upload, so a new upload cannot take it first.
 * `Semaphore` wakes its waiters on a later task, which lets a new upload take the slot in between.
 */
class UploadSlots {
  readonly #waiting: Deferred.Deferred<void>[] = [];
  #free: number;

  constructor(count: number) {
    this.#free = count;
  }

  use<A, E>(run: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.acquireUseRelease(
      this.#take(),
      () => run,
      () => Effect.sync(() => this.#release()),
    );
  }

  #take(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#free > 0) {
        this.#free -= 1;
        return Effect.void;
      }
      const slot = Deferred.makeUnsafe<void>();
      this.#waiting.push(slot);
      return Deferred.await(slot);
    });
  }

  #release(): void {
    const next = this.#waiting.shift();
    if (next) Deferred.doneUnsafe(next, Effect.void);
    else this.#free += 1;
  }
}

const attachmentUploads = new UploadSlots(ATTACHMENT_UPLOAD_SLOTS);

export interface FileRouteDependencies {
  agents: Pick<
    TeamApiAgents,
    | "prepareImportedAttachments"
    | "discardDraftAttachment"
    | "resolveSharedFile"
    | "resolveWorkspaceFile"
    | "resolveLocalWorkspaceFile"
  >;
  mailbox: TeamApiMailbox;
  /** `attachment-preview-v1`: absent, the preview route is not served. */
  attachmentPreviews?: TeamApiAttachmentPreviews | undefined;
  /** `attachment-poster-v1`: absent, the poster route is not served. */
  attachmentPosters?: TeamApiAttachmentPosters | undefined;
}

export async function routeFiles(
  context: TeamApiRequestContext,
  { agents, mailbox, attachmentPreviews, attachmentPosters }: FileRouteDependencies,
): Promise<RouteOutcome> {
  const { method, url, request, response, member, localAccess, json, empty } = context;

  if (method === "POST" && url.pathname === TEAM_API_ROUTES.attachments) {
    const name = url.searchParams.get("name")?.trim();
    const mimeType = url.searchParams.get("mime") ?? "application/octet-stream";
    if (!name || basename(name) !== name || name.length > INPUT_LIMITS.attachmentName) {
      throw new HttpError(400, sourceText("error.team.attachmentNameRequired"));
    }
    if (mimeType.length > INPUT_LIMITS.mimeType) {
      throw new HttpError(400, "The attachment MIME type is too long.");
    }
    const [attachment] = await runCauseEffect(
      attachmentUploads.use(
        Effect.gen(function* () {
          const bytes = yield* remoteCall(() => readBinary(request, ATTACHMENT_LIMITS.fileBytes));
          return yield* agents.prepareImportedAttachments([], [{ name, mimeType, bytes }]);
        }),
      ),
    );
    if (!attachment) throw new Error("The attachment was not prepared.");
    return json(201, attachment);
  }
  const attachmentMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)$/);
  if (attachmentMatch) {
    const attachmentId = pathIdentifier(attachmentMatch[1], "attachmentId");
    if (method === "DELETE") {
      await runCauseEffect(agents.discardDraftAttachment(attachmentId));
      return empty(204);
    }
    if (method === "GET") {
      const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
      if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
      return sendFile(response, attachment.path, null, (size) => ({
        "Content-Type": attachment.mimeType || "application/octet-stream",
        "Content-Length": String(size),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(attachment.path))}`,
      }));
    }
  }
  // `attachment-preview-v1`: a small copy of an image, with the access of the file itself.
  const previewMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)\/preview$/);
  if (previewMatch && method === "GET" && attachmentPreviews) {
    const attachmentId = pathIdentifier(previewMatch[1], "attachmentId");
    const located = mailbox.locateAttachment?.(attachmentId) ?? null;
    if (located && !located.deleted && located.mimeType.startsWith("image/") && attachmentPreviews.cachedCopy) {
      const cached = await runCauseEffect(attachmentPreviews.cachedCopy(attachmentId));
      if (cached) {
        return sendFile(response, cached.path, null, (size) => ({
          "Content-Type": cached.mimeType,
          "Content-Length": String(size),
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(cached.path))}`,
          "X-Content-Type-Options": "nosniff",
        }));
      }
    }
    const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
    if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
    if (!attachment.mimeType.startsWith("image/")) throw new HttpError(415, "The attachment is not an image.");
    const preview = await runCauseEffect(
      attachmentPreviews.file(attachmentId, { path: attachment.path, mimeType: attachment.mimeType }),
    );
    // The client reads the whole file instead, so no user sees this text.
    if (!preview) throw new HttpError(415, "The attachment has no preview.");
    // As for the file itself: the WebRTC host sends an answer with this header as a file, whatever its type.
    return sendFile(response, preview.path, null, (size) => ({
      "Content-Type": preview.mimeType,
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(preview.path))}`,
      "X-Content-Type-Options": "nosniff",
    }));
  }
  // `attachment-ranges-v1`: a part of a file, with the access of the file itself.
  const rangeMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)\/bytes$/);
  if (rangeMatch && method === "GET") {
    const attachmentId = pathIdentifier(rangeMatch[1], "attachmentId");
    const range = decodeAttachmentRange(url.searchParams);
    if (!range) throw new HttpError(400, "A valid part of the attachment is required.");
    const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
    if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
    const { size } = await stat(attachment.path);
    // The player of the client reads the size first, so no user sees this text.
    if (range.start >= size) throw new HttpError(416, "The attachment has no such part.");
    return sendFile(
      response,
      attachment.path,
      null,
      (length) => ({
        "Content-Type": attachment.mimeType || "application/octet-stream",
        "Content-Length": String(length),
        "Content-Disposition": `attachment; filename*=UTF-8''${attachmentRangeName(size)}`,
        "X-Content-Type-Options": "nosniff",
      }),
      range,
    );
  }
  // `attachment-poster-v1`: a small picture of a video, with the access of the file itself.
  const posterMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)\/poster$/);
  if (posterMatch && method === "GET" && attachmentPosters) {
    const attachmentId = pathIdentifier(posterMatch[1], "attachmentId");
    // A kept poster needs no read of the video, whose check of its content reads the whole file.
    const located = mailbox.locateAttachment?.(attachmentId) ?? null;
    if (located && !located.deleted && located.mimeType.startsWith("video/")) {
      const kept = await runCauseEffect(attachmentPosters.kept(attachmentId));
      if (kept) return json(200, kept);
    }
    const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
    if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
    // The client shows its usual card instead, so no user sees these texts.
    if (!attachment.mimeType.startsWith("video/")) throw new HttpError(415, "The attachment is not a video.");
    const poster = await runCauseEffect(
      attachmentPosters
        .poster(attachmentId, { path: attachment.path, mimeType: attachment.mimeType })
        .pipe(Effect.catch(() => Effect.succeed("busy" as const))),
    );
    if (poster === "busy") throw new HttpError(503, "The host cannot make the poster now.");
    if (!poster) throw new HttpError(415, "The attachment has no poster.");
    return json(200, poster);
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.sharedFiles) {
    const sharedPath = url.searchParams.get("path");
    if (!sharedPath || sharedPath.length > INPUT_LIMITS.path) {
      throw new HttpError(400, "A valid shared file path is required.");
    }
    const sharedFile = await runCauseEffect(agents.resolveSharedFile(sharedPath));
    if (sharedFile.size > ATTACHMENT_LIMITS.fileBytes) {
      throw new HttpError(413, sourceText("error.team.sharedFileTooLarge"));
    }
    return sendFile(response, sharedFile.path, sourceText("error.team.sharedFileTooLarge"), (size) => ({
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(sharedFile.name)}`,
      "X-Content-Type-Options": "nosniff",
    }));
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.workspaceFiles) {
    // The released URL spells this `botId`; only the local name follows the rename.
    const agentId = url.searchParams.get("botId");
    const workspacePath = url.searchParams.get("path");
    if (!agentId || agentId.length > INPUT_LIMITS.identifier) {
      throw new HttpError(400, "A valid agent id is required.");
    }
    if (!workspacePath || workspacePath.length > INPUT_LIMITS.path) {
      throw new HttpError(400, "A valid workspace file path is required.");
    }
    const workspaceFile = await runCauseEffect(
      // A program on this computer gets the files of the workspace only, also of a Full access agent.
      canAdministerServer(member.role) && !localAccess
        ? agents.resolveLocalWorkspaceFile(agentId, workspacePath)
        : agents.resolveWorkspaceFile(agentId, workspacePath),
    ).catch(rethrowWorkspacePathError);
    if (workspaceFile.size > ATTACHMENT_LIMITS.fileBytes) {
      throw new HttpError(413, sourceText("error.team.workspaceFileTooLarge"));
    }
    return sendFile(response, workspaceFile.path, sourceText("error.team.workspaceFileTooLarge"), (size) => ({
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(workspaceFile.name)}`,
      "X-Content-Type-Options": "nosniff",
    }));
  }

  return "unmatched";
}

/**
 * Streams one file with the same head and bytes that a whole-file read gave. The size comes from the
 * open file, not from the path, so `Content-Length` agrees with the bytes that are sent. The size
 * limit is checked again on the open file, because the file can grow after the route checked it.
 *
 * Before the head is written, an error goes to the dispatcher as before. After the head, the only
 * thing left to do is to close the socket: a client that closes the download is not an error.
 */
export async function sendFile(
  response: ServerResponse,
  path: string,
  tooLarge: string | null,
  headers: (size: number) => OutgoingHttpHeaders,
  /** Sends only these bytes of the file, or fewer when the file is shorter. */
  range: { start: number; length: number } | null = null,
): Promise<"handled"> {
  const file = await open(path, "r");
  const start = range?.start ?? 0;
  let size: number;
  let head: OutgoingHttpHeaders;
  try {
    const metadata = await file.stat();
    if (!metadata.isFile()) throw new Error("The requested path is not a file.");
    if (tooLarge !== null && metadata.size > ATTACHMENT_LIMITS.fileBytes) throw new HttpError(413, tooLarge);
    size = range ? Math.max(0, Math.min(range.length, metadata.size - start)) : metadata.size;
    head = headers(size);
  } catch (error) {
    await file.close();
    throw error;
  }
  stampHttpResponseTiming(response, size);
  response.writeHead(200, head);
  if (size === 0) {
    await file.close();
    response.end();
    return "handled";
  }
  const stream = file.createReadStream({ start, end: start + size - 1 });
  try {
    await pipeline(stream, response, { end: false });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_STREAM_PREMATURE_CLOSE") return "handled";
    throw error;
  }
  // A file that became shorter after `stat` cannot fill its `Content-Length`. Closing the socket
  // makes the client see an incomplete download, not wait for bytes that never come. The response is
  // not ended yet: after `end`, Node detaches the socket and `destroy` has no effect.
  if (stream.bytesRead !== size) response.destroy();
  else response.end();
  return "handled";
}
