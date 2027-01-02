// Drives the download redirects of the site against a stand-in for GitHub, for each system and for
// the failures that a visitor can meet. Writes .openbot-build/download-redirects-e2e/report.json.
//
//   bun run test:download-redirects

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runApiEffect } from "../src/server/effect-runtime";
import {
  type AvailableDownloadPlatform,
  androidApkResponse,
  type DownloadFile,
  downloadArchitecture,
  FALLBACK_DESKTOP_VERSION,
  latestDownloadResponse,
} from "../src/server/latest-download";

const RELEASES = "https://github.com/stevmolina/pokebots/releases";

interface GitHub {
  /** The `desktop-` tags, or `undefined` when the ref list does not answer. */
  tags?: string[];
  /** The release files that are there, as `<tag>/<asset>`. */
  files: string[];
}

function release(version: string): string[] {
  return [`Pokebots-${version}-win-x64.exe`, `Pokebots-${version}-linux-x64.deb`, "SHA256SUMS.txt"].map(
    (asset) => `desktop-${version}/${asset}`,
  );
}

const pktLine = (line: string) => `${(line.length + 4).toString(16).padStart(4, "0")}${line}`;

function standIn(github: GitHub): typeof fetch {
  const answer = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.ok(url.startsWith("https://github.com/stevmolina/pokebots"), `a request left Pokebots: ${url}`);
    if (url.endsWith("/git-upload-pack")) {
      if (!github.tags) return new Response("", { status: 503 });
      const refs = github.tags.map((tag) => pktLine(`${"0".repeat(40)} refs/tags/${tag}\n`)).join("");
      return new Response(`${refs}0000`);
    }
    if (url.endsWith("/latest/download/latest-mac.yml")) {
      return new Response("version: 1.0.2\nfiles:\n  - url: Pokebots-1.0.2-arm64.zip\n");
    }
    assert.equal(init?.method, "HEAD");
    const file =
      url.endsWith("/latest/download/Pokebots-1.0.2-arm64.dmg") ||
      github.files.some((name) => url === `${RELEASES}/download/${name}`);
    return new Response(null, { status: file ? 200 : 404 });
  };
  return Object.assign(answer, { preconnect: () => {} });
}

interface Scenario {
  name: string;
  platform: AvailableDownloadPlatform;
  arch?: string;
  file?: DownloadFile;
  github: GitHub;
  expected: string;
}

const current: GitHub = {
  tags: ["desktop-1.0.9", "desktop-1.0.10"],
  files: [...release("1.0.9"), ...release("1.0.10")],
};
const known: GitHub = { files: release(FALLBACK_DESKTOP_VERSION) };

const scenarios: Scenario[] = [
  {
    name: "Windows gets the newest desktop release, by number",
    platform: "windows",
    github: current,
    expected: `${RELEASES}/download/desktop-1.0.10/Pokebots-1.0.10-win-x64.exe`,
  },
  {
    name: "Linux gets the newest desktop release",
    platform: "linux",
    github: current,
    expected: `${RELEASES}/download/desktop-1.0.10/Pokebots-1.0.10-linux-x64.deb`,
  },
  {
    name: "Checksums come from the same release",
    platform: "linux",
    file: "checksums",
    github: current,
    expected: `${RELEASES}/download/desktop-1.0.10/SHA256SUMS.txt`,
  },
  { name: "Linux arm64 gets no file", platform: "linux", arch: "arm64", github: current, expected: RELEASES },
  { name: "Intel Mac gets no file", platform: "macos", arch: "x64", github: current, expected: `${RELEASES}/latest` },
  {
    name: "Apple silicon gets the DMG",
    platform: "macos",
    github: current,
    expected: `${RELEASES}/latest/download/Pokebots-1.0.2-arm64.dmg`,
  },
  {
    name: "A tag with no files gives the release before it",
    platform: "windows",
    github: { tags: ["desktop-1.0.9", "desktop-1.0.10"], files: release("1.0.9") },
    expected: `${RELEASES}/download/desktop-1.0.9/Pokebots-1.0.9-win-x64.exe`,
  },
  {
    name: "No ref list gives the known release",
    platform: "linux",
    github: known,
    expected: `${RELEASES}/download/desktop-${FALLBACK_DESKTOP_VERSION}/Pokebots-${FALLBACK_DESKTOP_VERSION}-linux-x64.deb`,
  },
  { name: "No release at all gives the releases page", platform: "windows", github: { files: [] }, expected: RELEASES },
];

const results: { name: string; location: string | null }[] = [];
for (const scenario of scenarios) {
  const response = await runApiEffect(
    latestDownloadResponse(
      scenario.platform,
      standIn(scenario.github),
      downloadArchitecture(scenario.platform, scenario.arch ?? null),
      scenario.file,
    ),
  );
  assert.equal(response.status, 302, scenario.name);
  assert.equal(response.headers.get("location"), scenario.expected, scenario.name);
  results.push({ name: scenario.name, location: response.headers.get("location") });
}

const android = androidApkResponse();
assert.equal(android.headers.get("location"), `${RELEASES}/download/android-latest/Pokebots.apk`);
results.push({ name: "Android gets the Pokebots APK", location: android.headers.get("location") });

const directory = resolve(import.meta.dirname, "../../../.openbot-build/download-redirects-e2e");
mkdirSync(directory, { recursive: true });
writeFileSync(resolve(directory, "report.json"), `${JSON.stringify({ results }, null, 2)}\n`);
process.stdout.write(`download redirects: ${results.length} scenarios passed\n`);
