/**
 * The commit of this app. A Mac build of Pokebots has it in `Contents/Resources/build-identity.json`
 * (`scripts/native-shell-hash.ts`) and not in `out/main`, so equal sources give equal files, and the
 * update job can give an app a new commit without a build (`scripts/custom-app-delta.mjs`). The other
 * builds have it from `POKEBOTS_BUILD_COMMIT` at build time.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const identitySchema = z.object({
  schema: z.literal(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  sequence: z.number().int().positive().nullable(),
});

export interface BuildIdentity {
  commit: string | undefined;
  /** `git rev-list --count` of the commit, as text. */
  sequence: string | undefined;
}

export function readBuildIdentity(resourcesPath: string | undefined): BuildIdentity {
  if (resourcesPath) {
    try {
      const file = join(resourcesPath, "build-identity.json");
      const identity = identitySchema.parse(JSON.parse(readFileSync(file, "utf8")));
      return { commit: identity.commit, sequence: identity.sequence?.toString() };
    } catch {
      // A build with no identity file has the values that the build compiled in.
    }
  }
  return {
    commit: process.env.POKEBOTS_BUILD_COMMIT || undefined,
    sequence: process.env.POKEBOTS_BUILD_SEQUENCE || undefined,
  };
}

let identity: BuildIdentity | undefined;

/** Read once: the update job can replace the app on disk while this process runs. */
export function buildIdentity(): BuildIdentity {
  identity ??= readBuildIdentity(process.resourcesPath);
  return identity;
}
