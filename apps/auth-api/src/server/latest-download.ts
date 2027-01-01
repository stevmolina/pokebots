import { Effect, Schema } from "effect";
import { androidApkRelease, androidApkVersion } from "../lib/android-apk";
import { POKEBOTS_LINKS } from "../lib/landing-links";

export type AvailableDownloadPlatform = "linux" | "macos" | "windows";

/**
 * `latest-mac.yml` lists the Apple silicon and the Intel installer, so a macOS download also names
 * its architecture. electron-builder puts `arm64` in the Apple silicon asset name and no
 * architecture suffix that contains it in the Intel one. Linux has one manifest per architecture,
 * and Windows ships x64 only.
 */
export type DownloadArchitecture = "arm64" | "x64";

interface DownloadManifestConfig {
  /**
   * Compared against a lowercased asset name, so it must be lowercase itself. The Linux asset is
   * published as `.AppImage`.
   */
  extension: ".appimage" | ".exe";
  manifest: "latest-linux-arm64.yml" | "latest-linux.yml" | "latest-mac.yml" | "latest.yml";
}

const RELEASES_BASE_URL = "https://github.com/nightly-labs/openbot/releases";
// macOS downloads are Pokebots' own. Windows and Linux still come from the releases above.
const MAC_RELEASES_URL = "https://github.com/stevmolina/pokebots/releases";

const DOWNLOAD_PLATFORMS = ["linux", "macos", "windows"] as const satisfies readonly AvailableDownloadPlatform[];

function downloadManifest(platform: "linux" | "windows", architecture: DownloadArchitecture): DownloadManifestConfig {
  if (platform === "linux")
    return {
      extension: ".appimage",
      manifest: architecture === "arm64" ? "latest-linux-arm64.yml" : "latest-linux.yml",
    };
  return { extension: ".exe", manifest: "latest.yml" };
}

export function isAvailableDownloadPlatform(value: string): value is AvailableDownloadPlatform {
  return DOWNLOAD_PLATFORMS.some((platform) => platform === value);
}

/**
 * The architecture a `?arch=` value asks for. Most Macs are Apple silicon and most Linux computers
 * are x64, so anything else gets those. Windows has only the x64 installer.
 */
export function downloadArchitecture(platform: AvailableDownloadPlatform, arch: string | null): DownloadArchitecture {
  if (platform === "macos") return arch === "x64" ? "x64" : "arm64";
  if (platform === "linux") return arch === "arm64" ? "arm64" : "x64";
  return "x64";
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

function findInstaller(manifest: string, extension: string): string | undefined {
  const assetLines = manifest.matchAll(/^\s*-\s+url:\s*["']?([^\s"']+)["']?\s*$/gim);
  for (const match of assetLines) {
    const asset = match[1];
    if (asset?.toLowerCase().endsWith(extension) && /^[a-z0-9][a-z0-9._+-]+$/i.test(asset)) return asset;
  }
  return undefined;
}

/**
 * The APK of the newest Android version on Google Play. Its place on GitHub follows from the
 * version, so this asks GitHub nothing. Not found while no version has an APK: the site shows no
 * link to it then.
 */
export function androidApkResponse(): Response {
  const version = androidApkVersion();
  if (version === undefined) return new Response("Not found", { status: 404 });
  return redirect(androidApkRelease(version).url);
}

/**
 * The releases page is a working answer but not the one that was asked for, so each fallback says
 * why. Written to the Worker log rather than to analytics: a server event has no session, and the
 * landing reports are defined on sessions. Platform and reason only, never a URL or a response body.
 */
function fallbackToReleases(platform: AvailableDownloadPlatform, reason: string): Response {
  console.warn(`latest-download: serving the releases page for ${platform} (${reason})`);
  return redirect(platform === "macos" ? `${MAC_RELEASES_URL}/latest` : POKEBOTS_LINKS.releases);
}

class DownloadManifestError extends Schema.TaggedError<DownloadManifestError>()("DownloadManifestError", {}) {}

const request = (fetcher: typeof fetch, url: string, init: RequestInit) =>
  Effect.tryPromise({
    try: (signal) => fetcher(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) }),
    catch: () => new DownloadManifestError({}),
  });

const latestDownload = Effect.fn("LatestDownload.resolve")(function* (
  platform: AvailableDownloadPlatform,
  fetcher: typeof fetch,
  architecture: DownloadArchitecture,
) {
  // Pokebots has no Intel Mac build, so the releases page answers and not another product's installer.
  if (platform === "macos" && architecture === "x64") return fallbackToReleases(platform, "no Intel build");
  const base = platform === "macos" ? MAC_RELEASES_URL : RELEASES_BASE_URL;
  const config = platform === "macos" ? undefined : downloadManifest(platform, architecture);
  const response = yield* request(fetcher, `${base}/latest/download/${config?.manifest ?? "latest-mac.yml"}`, {
    headers: { accept: "text/yaml, text/plain" },
  });
  if (!response.ok) return fallbackToReleases(platform, `manifest status ${response.status}`);
  const manifest = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: () => new DownloadManifestError({}),
  });
  if (config) {
    const installer = findInstaller(manifest, config.extension);
    if (!installer) return fallbackToReleases(platform, `no ${config.extension} asset in the manifest`);
    return redirect(`${base}/latest/download/${encodeURIComponent(installer)}`);
  }
  // The macOS manifest lists only the update ZIP. The release holds the DMG with the same name, so ask
  // for it before a visitor goes there.
  const zip = findInstaller(manifest, "-arm64.zip");
  if (!zip) return fallbackToReleases(platform, "no arm64 asset in the manifest");
  const dmg = `${base}/latest/download/${encodeURIComponent(zip.replace(/\.zip$/i, ".dmg"))}`;
  const found = yield* request(fetcher, dmg, { method: "HEAD" });
  if (!found.ok) return fallbackToReleases(platform, `DMG status ${found.status}`);
  return redirect(dmg);
});

export function latestDownloadResponse(
  platform: AvailableDownloadPlatform,
  fetcher: typeof fetch = fetch,
  architecture: DownloadArchitecture = downloadArchitecture(platform, null),
) {
  return latestDownload(platform, fetcher, architecture).pipe(
    Effect.catch(() => Effect.sync(() => fallbackToReleases(platform, "the manifest request failed"))),
  );
}
