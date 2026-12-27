// The service worker of the web client at /app. `service-worker-plugin.ts` fills in the three
// placeholders below and serves this file at /app-sw.js, with the scope /app.
//
// It keeps the app shell only, so that the web client starts when the network is down:
// - /assets/* files have a content hash in their name, so a cached copy is always the right one.
//   They are cache-first. Their cache stays across deploys: a new worker removes only the files that
//   its build does not use, so a deploy downloads only the files that changed.
// - The /app page is network-first. The cached copy answers on network errors and server errors.
// It never keeps chats, host data or any API answer. Only the two kinds of request above and the player
// addresses below get an answer from this file, so every other request, including /v1, /v2, /api and other origins,
// goes straight to the network.
//
// It also answers the video and audio players of a page at /app/__media/<token>. The page makes the token
// and holds the file (`web-media-stream.ts`). For each `Range` request the worker asks the page that made
// it for the bytes, so it has no state to lose when the browser restarts it.
//
// It also shows Web Push notifications. The payload (version 1) is JSON:
//   { "v": 1, "title": string, "body": string, "tag"?: string, "path": string }
const BUILD_ID = "__OPENBOT_BUILD_ID__";
const APP_NAME = "__OPENBOT_APP_NAME__";

/** The `/assets/` paths of this build. */
const ASSET_PATHS = new Set(["__OPENBOT_ASSET_PATHS__"]);

const SHELL_CACHE = `openbot-web-shell-${BUILD_ID}`;
const ASSET_CACHE = "openbot-web-assets";
/** Workers before the shared asset cache kept one asset cache per build. */
const BUILD_ASSET_CACHE_PREFIX = "openbot-web-assets-";
const CACHE_PREFIX = "openbot-web-";
const SHELL_KEY = "/app";
const APP_PATH = "/app";
const ICON = "/icon-192x192.png";
const NOTIFICATION_OPEN_MESSAGE = "openbot-notification-open";
const PUSH_SUBSCRIPTION_CHANGE_MESSAGE = "openbot-push-subscription-change";

const MEDIA_PATH = `${APP_PATH}/__media/`;
const MEDIA_PING_MESSAGE = "openbot-media-ping";
const MEDIA_READ_MESSAGE = "openbot-media-read";
/** The page answers with a part that it reads from its host. After this, the player asks again. */
const MEDIA_READ_MS = 30_000;
/** The players that a request can come from. A `fetch` of the page has no destination. */
const MEDIA_DESTINATIONS = new Set(["video", "audio", ""]);
/** The audio and video types of `web-attachment-media.ts`. No type here can run as a page. */
const MEDIA_TYPES = new Set([
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "video/quicktime",
  "video/mp4",
]);
const MEDIA_HEADERS = {
  "Accept-Ranges": "bytes",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
};

/** True for /app and the paths under it, and not for /application or /app-preview. */
function isAppPath(pathname) {
  return pathname === APP_PATH || pathname.startsWith(`${APP_PATH}/`);
}

self.addEventListener("install", () => {
  // The new worker waits until the page asks for it with SKIP_WAITING, so an open chat is not
  // swapped under the user.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await keepUsedAssets();
      try {
        const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
        const names = await caches.keys();
        await Promise.all(
          names.filter((name) => name.startsWith(CACHE_PREFIX) && !keep.has(name)).map((name) => caches.delete(name)),
        );
      } catch {
        // Cleanup can wait until a later activation.
      }
      await self.clients.claim();
    })(),
  );
});

/**
 * Moves the files of this build from the per-build caches of older workers into the shared cache, and
 * removes the files that this build does not use. A failure leaves files that the next fetch replaces.
 */
async function keepUsedAssets() {
  try {
    const cache = await caches.open(ASSET_CACHE);
    for (const name of await caches.keys()) {
      if (!name.startsWith(BUILD_ASSET_CACHE_PREFIX)) continue;
      const old = await caches.open(name);
      await Promise.all(
        (await old.keys()).map(async (request) => {
          if (!ASSET_PATHS.has(new URL(request.url).pathname) || (await cache.match(request))) return;
          const response = await old.match(request);
          if (response) await cache.put(request, response);
        }),
      );
    }
    await Promise.all(
      (await cache.keys()).map((request) =>
        ASSET_PATHS.has(new URL(request.url).pathname) ? undefined : cache.delete(request),
      ),
    );
  } catch {
    // The asset cache is an optimization. Activation must not fail because of it.
  }
}

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") void self.skipWaiting();
  // The page asks if this worker can answer a player. An older worker does not reply.
  if (event.data && event.data.type === MEDIA_PING_MESSAGE) event.ports[0]?.postMessage(true);
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(MEDIA_PATH)) {
    event.respondWith(mediaResponse(event, url.pathname.slice(MEDIA_PATH.length)));
    return;
  }
  if (request.mode === "navigate" && isAppPath(url.pathname)) {
    event.respondWith(navigationResponse(event));
    return;
  }
  if (url.pathname.startsWith("/assets/")) event.respondWith(assetResponse(request));
});

/**
 * One part of a file, for a player. It can be shorter than the range that the player asked for: the player
 * then asks for the rest. Only the page that made the request is asked, so a token of another page gets 404.
 */
async function mediaResponse(event, token) {
  const { request } = event;
  const refused = new Response("Not found", {
    status: 404,
    headers: { ...MEDIA_HEADERS, "Content-Type": "text/plain" },
  });
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  if (!range || request.mode === "navigate" || !MEDIA_DESTINATIONS.has(request.destination)) return refused;
  // `clients` holds only pages of this origin.
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined;
  if (!client || !isAppPath(new URL(client.url).pathname)) return refused;
  const start = Number(range[1]);
  const end = range[2] === "" ? null : Number(range[2]);
  if (end !== null && end < start) return refused;
  const part = await readFromPage(client, { type: MEDIA_READ_MESSAGE, token, start, end });
  // A network error makes the player ask again.
  if (part?.failed) return Response.error();
  if (!part || !MEDIA_TYPES.has(part.mimeType)) return refused;
  const headers = { ...MEDIA_HEADERS, "Content-Type": part.mimeType };
  if (!part.bytes)
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${part.size}` } });
  const length = part.bytes.byteLength;
  return new Response(part.bytes, {
    status: 206,
    headers: {
      ...headers,
      "Content-Length": String(length),
      "Content-Range": `bytes ${start}-${start + length - 1}/${part.size}`,
    },
  });
}

function readFromPage(client, message) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const done = (value) => {
      clearTimeout(timer);
      port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => done({ failed: true }), MEDIA_READ_MS);
    port1.onmessage = (event) => done(event.data);
    client.postMessage(message, [port2]);
  });
}

// A deployment can return a new shell before its worker activates. Only reuse a shell whose
// asset paths belong to this worker's build. Old workers may also have cached such a shell.
async function compatibleShell(response) {
  if (!response?.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html")) {
    return false;
  }
  const html = await response.clone().text();
  const paths = html.match(/\/assets\/[a-zA-Z0-9_.-]+/g) ?? [];
  return paths.length > 0 && paths.every((path) => ASSET_PATHS.has(path));
}

async function cachedShell() {
  try {
    const response = await (await caches.open(SHELL_CACHE)).match(SHELL_KEY, { ignoreVary: true });
    return (await compatibleShell(response)) ? response : undefined;
  } catch {
    return undefined;
  }
}

async function navigationResponse(event) {
  let response;
  try {
    response = await fetch(event.request);
  } catch (error) {
    const cached = await cachedShell();
    if (cached) return cached;
    throw error;
  }
  if (response.status >= 500 && response.status <= 599 && !response.redirected) {
    return (await cachedShell()) ?? response;
  }
  if (response.ok && !response.redirected) {
    const copy = response.clone();
    event.waitUntil(
      (async () => {
        if (await compatibleShell(copy)) await (await caches.open(SHELL_CACHE)).put(SHELL_KEY, copy);
      })().catch(() => undefined),
    );
  }
  return response;
}

async function assetResponse(request) {
  let cache;
  try {
    cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
  } catch {
    // Storage can be unavailable even when the network works.
  }
  const response = await fetch(request);
  if (response.ok && cache) await cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPushNotification(event));
});

async function showPushNotification(event) {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    payload = null;
  }
  if (payload && typeof payload === "object" && payload.v !== undefined && payload.v !== 1) return;
  // A push with no visible notification makes iOS and Chrome withdraw the permission, so each push
  // shows one. A payload that does not parse shows the app name only.
  if (!payload || typeof payload !== "object" || typeof payload.title !== "string" || payload.title === "") {
    await self.registration.showNotification(APP_NAME, { icon: ICON, data: { path: APP_PATH } });
    return;
  }
  const options = {
    body: typeof payload.body === "string" ? payload.body : "",
    icon: ICON,
    data: { path: safePath(payload.path) },
  };
  if (typeof payload.tag === "string" && payload.tag !== "") options.tag = payload.tag;
  await self.registration.showNotification(payload.title, options);
}

/** Only a path inside /app opens from a notification; anything else opens /app. */
function safePath(path) {
  if (typeof path !== "string" || !path.startsWith(APP_PATH) || path.startsWith("//")) return APP_PATH;
  try {
    const url = new URL(path, self.location.origin);
    return url.origin === self.location.origin && isAppPath(url.pathname) ? path : APP_PATH;
  } catch {
    return APP_PATH;
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data;
  const path = safePath(data?.path);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => isAppPath(new URL(client.url).pathname));
      if (open) {
        await open.focus();
        open.postMessage({ type: NOTIFICATION_OPEN_MESSAGE, path });
        return;
      }
      await self.clients.openWindow(path);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: PUSH_SUBSCRIPTION_CHANGE_MESSAGE });
    })(),
  );
});
