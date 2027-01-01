// The app's structured data, with the two facts that `site-metadata.ts` can not
// import: the version, from the repository's `package.json`, and a picture of the app.
// A named import, so the bundle holds the version and not the whole file. The
// release script changes it and `CHANGELOG.md` in one step.

import { version } from "../../../../package.json";
import channelScreenshot from "../content/guides/media/pokebots-101/a-channel.webp";
import { POKEBOTS_SITE_URL, pokebotsSoftwareApplication } from "./site-metadata";

export const POKEBOTS_SOFTWARE_APPLICATION = pokebotsSoftwareApplication({
  version,
  screenshot: new URL(channelScreenshot, POKEBOTS_SITE_URL).toString(),
});
