import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import solidPlugin from "@solidjs/vite-plugin";
import { build } from "vite";
export async function buildFixture() {
  for (const [entry, name] of [
    ["src/preload/index.ts", "preload"],
    ["scripts/independent-ui-electron.ts", "electron"],
  ] as const) {
    execFileSync(process.execPath, [
      "build",
      entry,
      "--target=node",
      "--format=cjs",
      "--external=electron",
      "--outfile=.openbot-build/" + name + ".cjs",
    ]);
  }
  const outDir = resolve(".openbot-build/ui");
  await build({
    configFile: false,
    logLevel: "error",
    plugins: [solidPlugin({ performanceTracks: false })],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    build: {
      outDir,
      minify: false,
      lib: {
        entry: resolve("scripts/independent-ui-fixture.tsx"),
        name: "Capture",
        formats: ["es"],
        fileName: () => "capture.js",
        cssFileName: "capture",
      },
    },
  });
  writeFileSync(
    outDir + "/index.html",
    '<html><head><link rel="stylesheet" href="/capture.css"></head><body><div id="root"></div><script type=module src="/capture.js"></script></body></html>',
  );
}
