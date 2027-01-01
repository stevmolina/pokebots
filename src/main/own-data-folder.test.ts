import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { officialAppInstalled } from "./official-app";
import { prepareOwnDataFolder, readOwnDataFolderName } from "./own-data-folder";

const temp = () => mkdtempSync(join(tmpdir(), "own-data-folder-"));

/** An "OpenBot" data folder that an earlier Pokebots build wrote. */
function legacyFolder(appData: string): string {
  const legacy = join(appData, "OpenBot");
  mkdirSync(legacy);
  writeFileSync(join(legacy, "openbot-thread-auto-archive-v1.json"), "{}");
  return legacy;
}

/** An "OpenBot" data folder with a database that has these tables. */
function legacyDatabase(appData: string, statements: string): string {
  const legacy = join(appData, "OpenBot");
  mkdirSync(legacy);
  const database = new DatabaseSync(join(legacy, "openbot.db"));
  database.exec(statements);
  database.close();
  return legacy;
}

const OFFICIAL_AGENTS = "CREATE TABLE projection_agents (agent_id TEXT, agent_json TEXT)";
const POKEBOTS_AGENTS = "CREATE TABLE projection_agents (agent_id TEXT, agent_json TEXT, run_on TEXT)";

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
    writeFileSync(join(legacyFolder(appData), "Cookies"), "c");
    expect(prepareOwnDataFolder(appData, "Pokebots", false)).toEqual({
      path: join(appData, "Pokebots"),
      move: "moved",
    });
    expect(readFileSync(join(appData, "Pokebots", "Cookies"), "utf8")).toBe("c");
    expect(existsSync(join(appData, "OpenBot"))).toBe(false);
    expect(prepareOwnDataFolder(appData, "Pokebots", false).move).toBe("kept");
  });
  it("leaves both existing profiles untouched for public installs", () => {
    const root = temp();
    for (const name of ["OpenBot", "Pokebots"]) mkdirSync(join(root, name));
    expect(prepareOwnDataFolder(root, "Pokebots Desktop", false)).toEqual({
      path: join(root, "Pokebots Desktop"),
      move: "fresh",
    });
    for (const name of ["OpenBot", "Pokebots"]) expect(existsSync(join(root, name))).toBe(true);
  });
  it("starts fresh when there is no legacy folder", () => {
    expect(prepareOwnDataFolder(temp(), "Pokebots", false).move).toBe("fresh");
  });
  it("leaves the legacy folder while a running app holds it", () => {
    const appData = temp();
    legacyFolder(appData);
    symlinkSync(`host-${process.pid}`, join(appData, "OpenBot", "SingletonLock"));
    expect(prepareOwnDataFolder(appData, "Pokebots", false)).toEqual({ path: join(appData, "OpenBot"), move: "busy" });
    expect(existsSync(join(appData, "Pokebots"))).toBe(false);
  });
  it("moves the folder past a stale lock left by a crash", () => {
    const appData = temp();
    legacyFolder(appData);
    symlinkSync("host-999999", join(appData, "OpenBot", "SingletonLock"));
    expect(prepareOwnDataFolder(appData, "Pokebots", false).move).toBe("moved");
  });
});

describe("whose data the legacy folder is", () => {
  const takeover = (appData: string, installed = false) => prepareOwnDataFolder(appData, "Pokebots", installed).move;

  it("takes a database with a column that only Pokebots makes, without a side file", () => {
    const appData = temp();
    const legacy = legacyDatabase(appData, `PRAGMA journal_mode=WAL; ${POKEBOTS_AGENTS}`);
    expect(readdirSync(legacy)).toEqual(["openbot.db"]);
    expect(takeover(appData)).toBe("moved");
  });
  it("leaves the data of the official app", () => {
    const appData = temp();
    const legacy = legacyDatabase(appData, `PRAGMA journal_mode=WAL; ${OFFICIAL_AGENTS}`);
    expect(prepareOwnDataFolder(appData, "Pokebots", false)).toEqual({
      path: join(appData, "Pokebots"),
      move: "not-ours",
    });
    expect(readdirSync(legacy)).toEqual(["openbot.db"]);
    expect(existsSync(join(appData, "Pokebots"))).toBe(false);
  });
  it("leaves a database that the official app used after Pokebots", () => {
    const appData = temp();
    legacyDatabase(appData, `${POKEBOTS_AGENTS}; CREATE TABLE sync_message_changes (id)`);
    expect(takeover(appData)).toBe("not-ours");
  });
  it("leaves a database that cannot be read, also beside a file of Pokebots", () => {
    const appData = temp();
    writeFileSync(join(legacyFolder(appData), "openbot.db"), "not a database, and long enough to be opened");
    expect(takeover(appData)).toBe("not-ours");
  });
  it("leaves a folder with no proof", () => {
    const appData = temp();
    mkdirSync(join(appData, "OpenBot"));
    writeFileSync(join(appData, "OpenBot", "Cookies"), "c");
    expect(takeover(appData)).toBe("not-ours");
  });
  it("takes nothing while the official app is installed", () => {
    const appData = temp();
    legacyDatabase(appData, POKEBOTS_AGENTS);
    expect(takeover(appData, true)).toBe("not-ours");
    expect(existsSync(join(appData, "OpenBot", "openbot.db"))).toBe(true);
  });
});

describe("officialAppInstalled", () => {
  const install = (folder: string, bundleId: string) => {
    mkdirSync(join(folder, "OpenBot.app", "Contents"), { recursive: true });
    writeFileSync(join(folder, "OpenBot.app", "Contents", "Info.plist"), `<string>${bundleId}</string>`);
  };
  const onMac = (folder: string) =>
    officialAppInstalled({ platform: "darwin", home: "/nowhere", environment: {}, applicationFolders: [folder] });

  it("finds the official app on a Mac and does not count a Pokebots build with its name", () => {
    const [none, official, ours, broken] = [temp(), temp(), temp(), temp()];
    install(official, "app.openbot.desktop");
    install(ours, "app.openbot.custom");
    mkdirSync(join(broken, "OpenBot.app"));
    expect([none, official, ours, broken].map(onMac)).toEqual([false, true, false, true]);
  });
  it("finds the program on Windows and the package on Linux", () => {
    const programs = temp();
    const search = (platform: NodeJS.Platform) =>
      officialAppInstalled({ platform, home: "/nowhere", environment: {}, applicationFolders: [programs] });
    expect([search("win32"), search("linux")]).toEqual([false, false]);
    mkdirSync(join(programs, "OpenBot"));
    writeFileSync(join(programs, "OpenBot", "OpenBot.exe"), "");
    expect([search("win32"), search("linux")]).toEqual([true, true]);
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
