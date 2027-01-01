// Use the same Electron fuses, native resources and licenses as the standard build.
// Keep its update feed, `openbot` link handler and assisted install hooks out of the beta.
import { z } from "zod";

const resource = z.looseObject({ from: z.string(), to: z.string() });
const base = z
  .looseObject({
    win: z.looseObject({}),
    linux: z.looseObject({ extraResources: z.array(resource) }),
    extraResources: z.array(resource),
  })
  .parse(Bun.YAML.parse(await Bun.file("electron-builder.yml").text()));

const version = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/)
  .parse(process.env.POKEBOTS_DESKTOP_VERSION);
const icon = "build/custom/icon-pokebots.png";
const productName = "Pokebots Desktop";
const config = {
  ...base,
  appId: "xyz.pokebots.desktop",
  productName,
  extraMetadata: {
    name: "pokebots-desktop",
    productName,
    version,
    desktopName: "pokebots-desktop.desktop",
    openbotUserDataName: productName,
  },
  artifactName: `Pokebots-${version}-\${os}-x64.\${ext}`,
  publish: null,
  protocols: [{ name: "Pokebots links", schemes: ["pokebots"] }],
  extraResources: base.extraResources.map((item) =>
    item.to.startsWith("icons/icon-") ? { ...item, from: icon } : item,
  ),
  win: { ...base.win, icon },
  nsis: { oneClick: true, perMachine: false, runAfterFinish: false, include: ".openbot-build/desktop.nsh" },
  linux: {
    ...base.linux,
    executableName: "pokebots-desktop",
    icon,
    maintainer: "Pokebots <stevmolina@users.noreply.github.com>",
    target: ["deb"],
    extraResources: base.linux.extraResources.filter((item) => !item.to.endsWith(".apparmor") && item.to !== "hosting"),
  },
};

await Bun.write(".openbot-build/desktop.nsh", "; Use the default per-user installer.\n");
await Bun.write(".openbot-build/desktop.json", JSON.stringify(config, null, 2));
