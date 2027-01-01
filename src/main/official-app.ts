// Whether the official OpenBot app is installed next to this Pokebots build. It decides who gets the
// `openbot://` links and whether the "OpenBot" data folder can be taken over. When the check cannot
// tell, it answers yes, which takes nothing.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The bundle ID of the Pokebots build (`electron-builder.custom.yml`). */
const POKEBOTS_BUNDLE_ID = "app.openbot.custom";

interface OfficialAppSearch {
  platform: NodeJS.Platform;
  home: string;
  environment: NodeJS.ProcessEnv;
  /** For tests. The folders that hold installed applications. */
  applicationFolders?: readonly string[];
}

export function officialAppInstalled({ platform, home, environment, applicationFolders }: OfficialAppSearch): boolean {
  if (platform === "darwin") {
    return (applicationFolders ?? ["/Applications", join(home, "Applications")]).some((folder) => {
      const bundle = join(folder, "OpenBot.app");
      if (!existsSync(bundle)) return false;
      try {
        return !readFileSync(join(bundle, "Contents", "Info.plist"), "latin1").includes(POKEBOTS_BUNDLE_ID);
      } catch {
        return true;
      }
    });
  }
  if (platform === "win32") {
    const folders = applicationFolders ?? [
      ...(environment.LOCALAPPDATA ? [join(environment.LOCALAPPDATA, "Programs")] : []),
      ...(environment.ProgramFiles ? [environment.ProgramFiles] : []),
    ];
    return folders.some((folder) => existsSync(join(folder, "OpenBot", "OpenBot.exe")));
  }
  // An AppImage can be anywhere, so on Linux only a package install is found.
  return (applicationFolders ?? ["/opt"]).some((folder) => existsSync(join(folder, "OpenBot")));
}
