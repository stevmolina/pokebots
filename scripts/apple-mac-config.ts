// The personal builder file stays untouched, including its signing and update settings.
const base = Bun.YAML.parse(await Bun.file("electron-builder.custom.yml").text());
if (!base || typeof base !== "object" || !("mac" in base) || !base.mac || typeof base.mac !== "object") {
  throw new Error("Missing Mac configuration");
}
const version = process.env.POKEBOTS_MAC_VERSION;
if (!version || !/^[1-9]\d*\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error("Set POKEBOTS_MAC_VERSION");
const config = {
  ...base,
  appId: "xyz.pokebots.desktop",
  productName: "Pokebots Desktop",
  artifactName: "Pokebots-${version}-${arch}.${ext}",
  extraMetadata: { name: "pokebots-desktop", version, openbotUserDataName: "Pokebots Desktop" },
  directories: { output: "dist-apple" },
  publish: { provider: "github", owner: "stevmolina", repo: "pokebots" },
  forceCodeSigning: true,
  mac: {
    ...base.mac,
    identity: "XH364AH8HH",
    hardenedRuntime: true,
    notarize: false,
  },
  dmg: { sign: true, writeUpdateInfo: false },
};
await Bun.write(".openbot-build/apple.json", JSON.stringify(config, null, 2));

export {};
