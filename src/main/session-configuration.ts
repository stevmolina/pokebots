/**
 * Everything that configures the default Electron session: the renderer's Content-Security-Policy,
 * its permission handlers, and the custom protocols that serve the packaged renderer bundle,
 * attachments, visual reply pages, avatars and server logos.
 *
 * **This module body must stay side-effect free.** The main entry point imports it, and an import
 * evaluates before the entry point's own statements - which is where `app.setPath("userData", ...)`
 * and `app.enableSandbox()` run. Anything executed at this module's top level would therefore run
 * against the wrong profile and an unsandboxed default. Every function here touches
 * `session.defaultSession` only when called, and each is called from inside `app.whenReady()`.
 */

import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { CHAT_VISUAL_PAGE_LIMIT, isHtmlPageFile } from "@pokebots/contracts/chat-visual";
import { LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@pokebots/logging";
import { app, session } from "electron";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { MailboxStore } from "../backend/mailbox-store";
import { applicationContentType } from "./application-content-type";
import type { AttachmentPreviews } from "./attachment-previews";
import { attachmentCorsHeaders, attachmentDocumentHeaders, chatVisualResponse } from "./chat-visual-protocol";
import { inlineContentDisposition } from "./content-disposition";
import { buildContentSecurityPolicy, readSelfHostedSignalOrigin } from "./content-security-policy";
import { filePreviewPages } from "./file-preview-pages";
import { bytesResponse, fileResponse } from "./file-response";
import { canAnswerRemoteRanges } from "./remote-attachment-cache";
import type { RemoteServerManager } from "./remote-server-manager";
import { parseRemoteAvatarUrl, remoteAttachmentPreviewSize } from "./remote-server-urls";
import { canCheckRendererPermission, canRequestRendererPermission } from "./renderer-permissions";
import type { TeamStore } from "./team-store";
import { isTrustedRendererUrl } from "./trusted-renderer";

export function configureContentSecurityPolicy(): void {
  const policy = buildContentSecurityPolicy(
    app.isPackaged,
    process.env.REMOTE_SIGNAL_URL,
    readSelfHostedSignalOrigin(process.env.OPENBOT_AUTH_API_URL, process.env.OPENBOT_REMOTE_SIGNAL_URL),
  );

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== "mainFrame" || !isTrustedRendererUrl(details.url)) {
      callback(details.responseHeaders === undefined ? {} : { responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [policy],
      },
    });
  });
}

export function configureRendererPermissions(): void {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) =>
    canCheckRendererPermission(permission, requestingOrigin, details),
  );
  // The frame that asks decides, not its window: a visual reply frame inside the trusted window
  // must not get the microphone or the clipboard.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const mediaTypes = ("mediaTypes" in details ? details.mediaTypes : undefined) ?? [];
    callback(
      canRequestRendererPermission(permission, {
        requestingUrl: details.requestingUrl,
        isMainFrame: details.isMainFrame,
        mediaTypes,
      }),
    );
  });
}

export interface AttachmentProtocolDependencies {
  mailbox: MailboxStore;
  agents: AgentService;
  remoteServers: RemoteServerManager;
  attachmentPreviews?: AttachmentPreviews;
}

/** True when the address asks for the small copy of a picture: `?preview=1`. */
function asksForPreview(url: URL): boolean {
  return url.searchParams.get("preview") === "1";
}

/** True when the address asks for the poster of a video: `?poster=1`. */
function asksForPoster(url: URL): boolean {
  return url.searchParams.get("poster") === "1";
}

export function configureAttachmentProtocol({
  mailbox,
  agents,
  remoteServers,
  attachmentPreviews,
}: AttachmentProtocolDependencies): void {
  const logger = createOpenBotLogger("attachment-protocol");
  session.defaultSession.protocol.handle("openbot-attachment", async (request) => {
    try {
      const url = new URL(request.url);
      const id = url.pathname.split("/").filter(Boolean).at(-1);
      const attachment = id ? await runCauseEffect(mailbox.resolveAttachment(id)) : null;
      if (!attachment) return new Response("Not found", { status: 404 });
      const preview =
        id && asksForPreview(url) && attachmentPreviews
          ? await runCauseEffect(attachmentPreviews.file(id, attachment)).catch(() => null)
          : null;
      const targetPath = preview?.path ?? attachment.path;
      const targetMimeType = preview?.mimeType ?? attachment.mimeType;
      return await runCauseEffect(
        fileResponse(
          targetPath,
          {
            "Content-Type": targetMimeType,
            "Cache-Control": "private, max-age=31536000, immutable",
            ...attachmentCorsHeaders(request.headers.get("Origin")),
            ...attachmentDocumentHeaders(targetMimeType),
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": inlineContentDisposition(attachment.name),
          },
          request.headers.get("Range"),
        ),
      );
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  session.defaultSession.protocol.handle("openbot-remote-attachment", async (request) => {
    try {
      const url = new URL(request.url);
      const serverId = decodeURIComponent(url.hostname);
      const attachmentId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      if (!serverId || !attachmentId) return new Response("Not found", { status: 404 });
      if (asksForPoster(url)) {
        // An older host and a video with no poster are usual, so a failure is not a warning.
        const poster = await runCauseEffect(remoteServers.downloadAttachmentPoster(attachmentId, serverId)).catch(
          () => null,
        );
        if (!poster) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
        return bytesResponse(poster.bytes, {
          "Content-Type": poster.mimeType,
          "Cache-Control": "no-store",
          ...attachmentCorsHeaders(request.headers.get("Origin")),
          "X-Content-Type-Options": "nosniff",
        });
      }
      const range = request.headers.get("Range");
      if (range !== null && !asksForPreview(url)) {
        // Only a player asks for a range. It starts with the first part, not after the whole file.
        const streamed = await runCauseEffect(
          remoteServers.streamAttachment(attachmentId, serverId, range, (mimeType) => ({
            // The parts are kept in the main process, which drops them with their server.
            "Cache-Control": "no-store",
            ...attachmentCorsHeaders(request.headers.get("Origin")),
            ...attachmentDocumentHeaders(mimeType),
            "X-Content-Type-Options": "nosniff",
          })),
        );
        if (streamed) return streamed;
      }
      const attachment = await runCauseEffect(
        asksForPreview(url)
          ? remoteServers.downloadAttachmentPreview(attachmentId, serverId)
          : remoteServers.downloadAttachment(attachmentId, serverId, true, remoteAttachmentPreviewSize(url)),
      );
      return bytesResponse(
        attachment.bytes,
        {
          "Content-Type": attachment.mimeType,
          "Cache-Control": "private, max-age=31536000, immutable",
          ...attachmentCorsHeaders(request.headers.get("Origin")),
          ...attachmentDocumentHeaders(attachment.mimeType),
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": inlineContentDisposition(attachment.name),
        },
        canAnswerRemoteRanges(attachment) ? range : undefined,
      );
    } catch (error) {
      // The image shows only a download icon, so the log is the only record of why it failed.
      logger.warn("A remote attachment could not be shown.", { cause: toLogValue(error) });
      return new Response("Not found", { status: 404 });
    }
  });
  // A visual reply page: an HTML attachment with the frame script, in a sandbox. See
  // `chat-visual-protocol.ts`.
  session.defaultSession.protocol.handle("openbot-visual", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === "preview") return await filePreviewPages.response(request);
      const id = url.hostname === "file" ? url.pathname.split("/").filter(Boolean).at(-1) : undefined;
      const attachment = id ? await runCauseEffect(mailbox.resolveAttachment(id)) : null;
      if (!attachment || !isHtmlPageFile(attachment)) return new Response("Not found", { status: 404 });
      if ((await stat(attachment.path)).size > CHAT_VISUAL_PAGE_LIMIT)
        return new Response("Not found", { status: 404 });
      return chatVisualResponse(await readFile(attachment.path));
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  session.defaultSession.protocol.handle("openbot-remote-visual", async (request) => {
    try {
      const url = new URL(request.url);
      const serverId = decodeURIComponent(url.hostname);
      const attachmentId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      if (!serverId || !attachmentId) return new Response("Not found", { status: 404 });
      const attachment = await runCauseEffect(remoteServers.downloadAttachment(attachmentId, serverId));
      if (!isHtmlPageFile(attachment)) return new Response("Not found", { status: 404 });
      return chatVisualResponse(attachment.bytes);
    } catch (error) {
      logger.warn("A remote visual reply could not be shown.", { cause: toLogValue(error) });
      return new Response("Not found", { status: 404 });
    }
  });
  session.defaultSession.protocol.handle("openbot-avatar", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "agent" && url.hostname !== "channel") return new Response("Not found", { status: 404 });
      const id = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      const avatar = !id ? null : url.hostname === "agent" ? agents.resolveAvatar(id) : agents.resolveChannelImage(id);
      if (!avatar || avatar.version !== url.searchParams.get("v")) {
        return new Response("Not found", { status: 404 });
      }
      return await runCauseEffect(
        fileResponse(avatar.path, {
          "Content-Type": avatar.mimeType,
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        }),
      );
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  session.defaultSession.protocol.handle("openbot-remote-avatar", async (request) => {
    try {
      const target = parseRemoteAvatarUrl(request.url);
      if (!target) return new Response("Not found", { status: 404 });
      const avatar = await runCauseEffect(
        target.kind === "agent"
          ? remoteServers.downloadAgentAvatar(target.id, target.serverId, target.version)
          : remoteServers.downloadChannelImage(target.id, target.serverId, target.version),
      );
      return new Response(Buffer.from(avatar.bytes), {
        headers: {
          "Content-Type": avatar.mimeType,
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

export interface ServerLogoProtocolDependencies {
  teamStore: TeamStore;
  remoteServers: RemoteServerManager;
}

export function configureServerLogoProtocols({ teamStore, remoteServers }: ServerLogoProtocolDependencies): void {
  session.defaultSession.protocol.handle("openbot-server-logo", async (request) => {
    try {
      const url = new URL(request.url);
      const logo = teamStore.resolveLogo();
      if (url.hostname !== LOCAL_SERVER_ID || !logo || logo.version !== url.searchParams.get("v")) {
        return new Response("Not found", { status: 404 });
      }
      return await runCauseEffect(
        fileResponse(logo.path, {
          "Content-Type": logo.mimeType,
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        }),
      );
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  session.defaultSession.protocol.handle("openbot-remote-server-logo", async (request) => {
    try {
      const url = new URL(request.url);
      const serverId = decodeURIComponent(url.hostname);
      const version = url.searchParams.get("v");
      if (!serverId || !version) return new Response("Not found", { status: 404 });
      const logo = await runCauseEffect(remoteServers.downloadServerLogo(serverId, version));
      return new Response(Buffer.from(logo.bytes), {
        headers: {
          "Content-Type": logo.mimeType,
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

/** `read` returns a UI file by its path in the renderer folder: embedded, or of a signed update. */
export function configureApplicationProtocol(read?: (path: string) => Promise<Uint8Array<ArrayBuffer>>): void {
  const rendererRoot = resolve(__dirname, "../renderer");
  session.defaultSession.protocol.handle("openbot-app", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== "app") return new Response("Not found", { status: 404 });
      const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      const filePath = resolve(rendererRoot, `.${pathname}`);
      const candidate = relative(rendererRoot, filePath);
      if (candidate.startsWith("..") || isAbsolute(candidate)) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(read ? await read(candidate.split(sep).join("/")) : await readFile(filePath), {
        headers: {
          "Content-Type": applicationContentType(filePath),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}
