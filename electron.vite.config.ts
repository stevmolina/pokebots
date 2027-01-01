import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { lazyLanguageCatalogs } from "./packages/i18n/src/vite-plugin";
import { devWorktree } from "./scripts/dev-worktree-vite-plugin";
import { buildSequence, ipcContractVersion } from "./scripts/ipc-contract-version";
import { pokebotsRunnerBundle } from "./scripts/pokebots-runner-vite-plugin";
import { serviceDefaultsPlugins } from "./scripts/service-defaults";
import { tailwindPropertyFallbackRemoval } from "./scripts/tailwind-property-fallback";

const rendererPort = readRendererPort(process.env.OPENBOT_DEV_RENDERER_PORT);
// Empty unless `OPENBOT_BRAND_AUTH_API_URL` is set: the account service of a custom build (`scripts/service-defaults.ts`).
const serviceDefaults = serviceDefaultsPlugins(fileURLToPath(new URL(".", import.meta.url)));

// `bun run dev` rebuilds the main process and preload scripts when a file changes (`--watch`); a
// production build ignores this. Do not watch installed packages: Bun links them to one shared
// cache, so an install in another worktree changes their link count. The watcher then rebuilds and
// restarts the app, and the restart fails while the old app holds the single-instance lock. After
// you install or update a package, restart `bun run dev`.
// A signed UI update needs to know this build (`src/main/renderer-bundles.ts`). Only a build of a known
// commit can take one.
const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const buildCommit = process.env.POKEBOTS_BUILD_COMMIT ?? "";
// A Mac build of Pokebots has its commit and sequence in a file of the app (`src/main/build-identity.ts`),
// so two commits with equal sources give equal `out/main` files.
const identityFile = process.env.POKEBOTS_BUILD_IDENTITY_FILE === "1";
const updateDefines = {
  "process.env.POKEBOTS_BUILD_SEQUENCE": JSON.stringify(
    String((!identityFile && buildCommit && buildSequence(projectRoot, buildCommit)) || ""),
  ),
  "process.env.POKEBOTS_IPC_CONTRACT_VERSION": JSON.stringify(buildCommit ? ipcContractVersion(projectRoot) : ""),
};
const devWatch = { exclude: ["**/node_modules/**"] };

export default defineConfig({
  main: {
    define: {
      "process.env.POKEBOTS_DESKTOP_BETA": JSON.stringify(process.env.POKEBOTS_DESKTOP_BETA ?? ""),
      "process.env.POKEBOTS_PUBLIC_MAC": JSON.stringify(process.env.POKEBOTS_PUBLIC_MAC ?? ""),
      // The commit of a build, which tells two builds of one version apart (`providerCliAppBuild`).
      "process.env.POKEBOTS_BUILD_COMMIT": JSON.stringify(identityFile ? "" : buildCommit),
      ...updateDefines,
    },
    // Workspace sources ship as TypeScript and must be bundled for the packaged app.
    plugins: [
      ...serviceDefaults,
      pokebotsRunnerBundle(projectRoot),
      externalizeDepsPlugin({
        exclude: [
          "@pokebots/brand",
          "@pokebots/contracts",
          "@pokebots/i18n",
          // Released SQLite migrations keep this specifier. Bundle its workspace alias too.
          "@openbot/logging",
          "@pokebots/logging",
          "@pokebots/team-client",
          "@pokebots/telemetry",
          "@pokebots/user-errors",
          // Its vendored Baileys source is TypeScript too. Baileys' own dependencies stay external.
          "@pokebots/whatsapp",
        ],
      }),
    ],
    build: {
      watch: devWatch,
      rollupOptions: {
        // Optional peers of the vendored Baileys that Pokebots does not install: Baileys imports them
        // when it runs and goes on without them (no thumbnails, link previews or audio waveforms).
        external: ["jimp", "sharp", "audio-decode", "link-preview-js"],
        input: {
          // The entry (`main` in package.json). It loads `index` and reports a damaged installation.
          start: resolve("src/main/start.ts"),
          index: resolve("src/main/index.ts"),
          // The database host is its own process. Only node:* and the installed Effect package
          // are runtime imports; the unpacked host must not load the main process bundle.
          "agent-database-host": resolve("src/backend/agent-data/agent-database-host.ts"),
          // The voice hosts are their own processes too. They import only node:* and load the
          // sherpa-onnx addon by path.
          "voice-transcription-host": resolve("src/main/voice-transcription-host.ts"),
          "voice-speech-host": resolve("src/main/voice-speech-host.ts"),
        },
      },
    },
  },
  preload: {
    // A sandboxed preload can only require Electron, so the bundle holds zod, which the contracts import.
    plugins: [...serviceDefaults, externalizeDepsPlugin({ exclude: ["@pokebots/contracts", "zod"] })],
    build: {
      watch: devWatch,
      rollupOptions: {
        input: {
          index: resolve("src/preload/index.ts"),
          teamWebrtc: resolve("src/preload/team-webrtc.ts"),
          browserPage: resolve("src/preload/browser-page.ts"),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    // The Solid Performance panel tracks record each effect run under `vite dev`, and make a send
    // in a chat drop frames that the built app does not drop. Set this to true for a trace.
    plugins: [
      ...serviceDefaults,
      solidPlugin({ performanceTracks: false }),
      tailwindcss({ optimize: false }),
      tailwindPropertyFallbackRemoval(),
      lazyLanguageCatalogs(),
      // The branch and color of this worktree in a dev renderer (`src/renderer/src/dev-worktree.ts`).
      devWorktree(resolve(".")),
    ],
    optimizeDeps: {
      // bloub finds its plush images with `new URL(..., import.meta.url)`. A pre-bundle moves the
      // code away from the images, so Vite serves the package as it is.
      exclude: ["@norbert_bodziony/bloub", "@norbert_bodziony/bloub/plush"],
    },
    resolve: {
      dedupe: ["solid-js", "@solidjs/web"],
    },
    ...(rendererPort ? { server: { port: rendererPort, strictPort: true } } : {}),
    build: {
      // An audio worklet must load from a file: the page's `script-src 'self'` refuses the data URL
      // that Vite makes of a small asset, and live voice then fails to start.
      assetsInlineLimit: (file) => (file.endsWith("gemini-microphone.js") ? false : undefined),
      rollupOptions: {
        input: {
          index: resolve("src/renderer/index.html"),
          helper: resolve("src/renderer/helper.html"),
          browserPip: resolve("src/renderer/browser-pip.html"),
          browserPipControls: resolve("src/renderer/browser-pip-controls.html"),
          teamWebrtc: resolve("src/renderer/team-webrtc.html"),
          // The setup page of a server in a container. src/main/server-setup-page.ts serves it.
          serverSetup: resolve("src/renderer/server-setup.html"),
        },
      },
    },
  },
});

function readRendererPort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1_024 || port > 65_535) {
    throw new Error("OPENBOT_DEV_RENDERER_PORT must be an integer from 1024 to 65535.");
  }
  return port;
}
