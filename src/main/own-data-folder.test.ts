import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareOwnDataFolder, readOwnDataFolderName } from "./own-data-folder";

const temp = () => mkdtempSync(join(tmpdir(), "own-data-folder-"));

describe("readOwnDataFolderName", () => {
  it("reads the name from the bundled package.json", () => {
    const dir = temp();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ openbotUserDataName: "Pokebots" }));
    expect(readOwnDataFolderName(dir)).toBe("Pokebots");
  });
  it("is null for a stock build, a bad name or the legacy name", () => {
    for (const manifest of [{}, { openbotUserDataName: "../x" }, { openbotUserDataName: "OpenBot" }]) {
      const dir = temp();
      writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
      expect(readOwnDataFolderName(dir)).toBeNull();
    }
    expect(readOwnDataFolderName(join(temp(), "missing"))).toBeNull();
  });
});

describe("prepareOwnDataFolder", () => {
  it("moves the legacy folder once", () => {
    const appData = temp();
    mkdirSync(join(appData, "OpenBot"));
    writeFileSync(join(appData, "OpenBot", "Cookies"), "c");
    expect(prepareOwnDataFolder(appData, "Pokebots")).toEqual({ path: join(appData, "Pokebots"), move: "moved" });
    expect(readFileSync(join(appData, "Pokebots", "Cookies"), "utf8")).toBe("c");
    expect(existsSync(join(appData, "OpenBot"))).toBe(false);
    expect(prepareOwnDataFolder(appData, "Pokebots").move).toBe("kept");
  });
  it("leaves both existing profiles untouched for public installs", () => {
    const root = temp();
    for (const name of ["OpenBot", "Pokebots"]) mkdirSync(join(root, name));
    expect(prepareOwnDataFolder(root, "Pokebots Desktop")).toEqual({
      path: join(root, "Pokebots Desktop"),
      move: "fresh",
    });
    for (const name of ["OpenBot", "Pokebots"]) expect(existsSync(join(root, name))).toBe(true);
  });
  it("starts fresh when there is no legacy folder", () => {
    expect(prepareOwnDataFolder(temp(), "Pokebots").move).toBe("fresh");
  });
  it("leaves the legacy folder while a running app holds it", () => {
    const appData = temp();
    mkdirSync(join(appData, "OpenBot"));
    symlinkSync(`host-${process.pid}`, join(appData, "OpenBot", "SingletonLock"));
    expect(prepareOwnDataFolder(appData, "Pokebots")).toEqual({ path: join(appData, "OpenBot"), move: "busy" });
    expect(existsSync(join(appData, "Pokebots"))).toBe(false);
  });
  it("moves the folder past a stale lock left by a crash", () => {
    const appData = temp();
    mkdirSync(join(appData, "OpenBot"));
    symlinkSync("host-999999", join(appData, "OpenBot", "SingletonLock"));
    expect(prepareOwnDataFolder(appData, "Pokebots").move).toBe("moved");
  });
});

describe("providerRuntimeRoot with an own data folder", () => {
  it("keeps the downloaded tools inside the build's own folder", async () => {
    const { providerRuntimeRoot } = await import("./provider-runtime-manager");
    expect(providerRuntimeRoot({ appData: "/a", userDataOverride: "", ownDataFolderName: "Pokebots" })).toBe(
      join("/a", "Pokebots", "provider-runtimes"),
    );
    expect(providerRuntimeRoot({ appData: "/a", userDataOverride: "" })).toBe(
      join("/a", "OpenBot", "provider-runtimes"),
    );
  });
});
