import { createFileRoute } from "@tanstack/solid-router";
import { runApiEffect } from "../../../server/effect-runtime";
import {
  androidApkResponse,
  downloadArchitecture,
  isAvailableDownloadPlatform,
  latestDownloadResponse,
} from "../../../server/latest-download";

// The installer itself. `/download/<platform>` is the page that describes it, and every download
// button on the site links here. `?file=checksums` is the SHA-256 list of the Windows and Linux
// release. `android` is the APK for a phone with no Google Play; the iPhone app has only its store
// page. An `?arch=` that Pokebots does not build gets the releases page.
export const Route = createFileRoute("/download/$platform_/latest")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (params.platform === "android") return androidApkResponse();
        if (!isAvailableDownloadPlatform(params.platform)) return new Response("Not found", { status: 404 });
        const query = new URL(request.url).searchParams;
        const architecture = downloadArchitecture(params.platform, query.get("arch"));
        const file = query.get("file") === "checksums" ? "checksums" : "installer";
        return runApiEffect(latestDownloadResponse(params.platform, fetch, architecture, file));
      },
    },
  },
});
