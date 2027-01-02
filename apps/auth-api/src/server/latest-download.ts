import { Effect, Schema } from "effect";
import { androidApkVersion, POKEBOTS_ANDROID_APK_URL } from "../lib/android-apk";
import { POKEBOTS_LINKS } from "../lib/landing-links";

export type AvailableDownloadPlatform = "linux" | "macos" | "windows";

/**
 * Pokebots has one installer per system: Apple silicon on macOS, x64 on Windows and Linux. A
 * `?arch=` value that names another processor gets the releases page, never a file that cannot run.
 */
export type DownloadArchitecture = "arm64" | "x64";

/** The file to send: the installer, or the SHA-256 list of the Windows and Linux release. */
export type DownloadFile = "checksums" | "installer";

const RELEASES_URL = POKEBOTS_LINKS.releases;

// Windows and Linux are on `desktop-<version>` prereleases (.github/workflows/pokebots-desktop.yml), which
// `releases/latest` never names. The git ref list gives every such tag and has no API rate limit.
const DESKTOP_TAGS_URL = `${POKEBOTS_LINKS.repository}.git/git-upload-pack`;
/** A protocol 2 `ls-refs` request for the tags that start with `desktop-`, in pkt-lines. */
const DESKTOP_TAGS_REQUEST = "0014command=ls-refs\n00010022ref-prefix refs/tags/desktop-\n0000";
/** A release that has both installers, for when the ref list does not answer. */
export const FALLBACK_DESKTOP_VERSION = "1.0.2";

const DESKTOP_ASSETS = {
  linux: (version: string) => `Pokebots-${version}-linux-x64.deb`,
  windows: (version: string) => `Pokebots-${version}-win-x64.exe`,
} as const;

const DOWNLOAD_PLATFORMS = ["linux", "macos", "windows"] as const satisfies readonly AvailableDownloadPlatform[];

export function isAvailableDownloadPlatform(value: string): value is AvailableDownloadPlatform {
  return DOWNLOAD_PLATFORMS.some((platform) => platform === value);
}

/** The architecture a `?arch=` value asks for. With no value, it is the one Pokebots builds. */
export function downloadArchitecture(platform: AvailableDownloadPlatform, arch: string | null): DownloadArchitecture {
  if (platform === "macos") return arch === "x64" ? "x64" : "arm64";
  return arch === "arm64" ? "arm64" : "x64";
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      "cache-control": "no-store",
      location,
    },
  });
}

function findAsset(manifest: string, suffix: string): string | undefined {
  const assetLines = manifest.matchAll(/^\s*-\s+url:\s*["']?([^\s"']+)["']?\s*$/gim);
  for (const match of assetLines) {
    const asset = match[1];
    if (asset?.toLowerCase().endsWith(suffix) && /^[a-z0-9][a-z0-9._+-]+$/i.test(asset)) return asset;
  }
  return undefined;
}

/**
 * The Pokebots APK on the `android-latest` release (.github/workflows/pokebots-android-apk.yml). Not
 * found while the site shows no link to it.
 */
export function androidApkResponse(): Response {
  if (androidApkVersion() === undefined) return new Response("Not found", { status: 404 });
  return redirect(POKEBOTS_ANDROID_APK_URL);
}

/**
 * The releases page is a working answer but not the one that was asked for, so each fallback says
 * why. Written to the Worker log rather than to analytics: a server event has no session, and the
 * landing reports are defined on sessions. Platform and reason only, never a URL or a response body.
 */
function fallbackToReleases(platform: AvailableDownloadPlatform, reason: string): Response {
  console.warn(`latest-download: serving the releases page for ${platform} (${reason})`);
  return redirect(platform === "macos" ? `${RELEASES_URL}/latest` : RELEASES_URL);
}

class DownloadManifestError extends Schema.TaggedError<DownloadManifestError>()("DownloadManifestError", {}) {}

const request = (fetcher: typeof fetch, url: string, init: RequestInit) =>
  Effect.tryPromise({
    try: (signal) => fetcher(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) }),
    catch: () => new DownloadManifestError({}),
  });

const readText = (response: Response) =>
  Effect.tryPromise({
    try: () => response.text(),
    catch: () => new DownloadManifestError({}),
  });

/** The versions of the `desktop-` tags, newest first. */
const desktopVersions = Effect.fn("LatestDownload.desktopVersions")(function* (fetcher: typeof fetch) {
  const response = yield* request(fetcher, DESKTOP_TAGS_URL, {
    method: "POST",
    headers: { "content-type": "application/x-git-upload-pack-request", "git-protocol": "version=2" },
    body: DESKTOP_TAGS_REQUEST,
  });
  if (!response.ok) return [];
  const refs = yield* readText(response);
  return Array.from(refs.matchAll(/refs\/tags\/desktop-(\d+\.\d+\.\d+)$/gm), (match) => match[1] ?? "").sort((a, b) =>
    b.localeCompare(a, "en", { numeric: true }),
  );
});

const desktopDownload = Effect.fn("LatestDownload.desktop")(function* (
  platform: "linux" | "windows",
  fetcher: typeof fetch,
  file: DownloadFile,
) {
  const tags = yield* desktopVersions(fetcher).pipe(Effect.catch(() => Effect.succeed<string[]>([])));
  // The known release answers, but it can be old: say so in the Worker log.
  if (tags.length === 0) console.warn(`latest-download: no desktop tags, trying ${FALLBACK_DESKTOP_VERSION}`);
  // A tag can be there before its files, so the newest two are tried before the known release.
  for (const version of new Set([...tags.slice(0, 2), FALLBACK_DESKTOP_VERSION])) {
    const asset = file === "checksums" ? "SHA256SUMS.txt" : DESKTOP_ASSETS[platform](version);
    const url = `${RELEASES_URL}/download/desktop-${version}/${asset}`;
    const found = yield* request(fetcher, url, { method: "HEAD" });
    if (found.ok) return redirect(url);
  }
  return fallbackToReleases(platform, "no desktop release has the file");
});

const macDownload = Effect.fn("LatestDownload.mac")(function* (fetcher: typeof fetch) {
  const response = yield* request(fetcher, `${RELEASES_URL}/latest/download/latest-mac.yml`, {
    headers: { accept: "text/yaml, text/plain" },
  });
  if (!response.ok) return fallbackToReleases("macos", `manifest status ${response.status}`);
  // The macOS manifest lists only the update ZIP. The release holds the DMG with the same name, so ask
  // for it before a visitor goes there.
  const zip = findAsset(yield* readText(response), "-arm64.zip");
  if (!zip) return fallbackToReleases("macos", "no arm64 asset in the manifest");
  const dmg = `${RELEASES_URL}/latest/download/${encodeURIComponent(zip.replace(/\.zip$/i, ".dmg"))}`;
  const found = yield* request(fetcher, dmg, { method: "HEAD" });
  if (!found.ok) return fallbackToReleases("macos", `DMG status ${found.status}`);
  return redirect(dmg);
});

export function latestDownloadResponse(
  platform: AvailableDownloadPlatform,
  fetcher: typeof fetch = fetch,
  architecture: DownloadArchitecture = downloadArchitecture(platform, null),
  file: DownloadFile = "installer",
) {
  // A file of another processor is the wrong file, so the releases page answers.
  const built = platform === "macos" ? "arm64" : "x64";
  if (architecture !== built) {
    return Effect.sync(() => fallbackToReleases(platform, `no ${architecture} build`));
  }
  const download = platform === "macos" ? macDownload(fetcher) : desktopDownload(platform, fetcher, file);
  return download.pipe(
    Effect.catch(() => Effect.sync(() => fallbackToReleases(platform, "the release request failed"))),
  );
}
