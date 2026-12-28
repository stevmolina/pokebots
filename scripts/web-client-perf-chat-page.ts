// Builds the page of `scripts/web-client-perf-chat.ts` into `<folder>/page`: `bun scripts/web-client-perf-chat-page.ts <folder>`.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";
import { lazyLanguageCatalogs } from "../packages/i18n/src/vite-plugin";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

const ROOT = resolve(import.meta.dirname, "..");
const PAGE_ENTRY = "/src/renderer/src/preview/bench-chat-visible.tsx";
const folder = process.argv[2];
assert.ok(folder, "Pass the output folder.");
const source = join(folder, "source");
mkdirSync(source, { recursive: true });
writeFileSync(
  join(source, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width" /></head><body><div id="root"></div><script type="module" src="${PAGE_ENTRY}"></script></body></html>\n`,
);
await build({
  root: ROOT,
  configFile: false,
  logLevel: "warn",
  publicDir: false,
  plugins: [solid(), tailwind({ optimize: false }), tailwindPropertyFallbackRemoval(), lazyLanguageCatalogs()],
  resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] },
  build: {
    outDir: join(folder, "page"),
    emptyOutDir: true,
    minify: false,
    cssMinify: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: { input: join(source, "index.html") },
  },
});
