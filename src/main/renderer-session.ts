/**
 * The parts of the default session that each process with an app page needs: the policy, the
 * permissions and the `openbot-app` scheme. The app and the team WebRTC bridge process use them.
 *
 * Keep it free of `__dirname`: the build can move this module into a shared chunk, so a caller gives
 * each path. The module body must stay side-effect free, as `session-configuration.ts` says.
 */

import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { app, session } from "electron";
import { applicationContentType } from "./application-content-type";
import { buildContentSecurityPolicy, readSelfHostedSignalOrigin } from "./content-security-policy";
import { canCheckRendererPermission, canRequestRendererPermission } from "./renderer-permissions";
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

export function serveApplicationProtocol(
  rendererRoot: string,
  read?: (path: string) => Promise<Uint8Array<ArrayBuffer>>,
): void {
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
