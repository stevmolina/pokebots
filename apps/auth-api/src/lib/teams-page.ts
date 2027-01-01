// The /teams page: Pokebots for Teams, with its benefits and who it is for. The text is in `sitePage.teams.*` catalog keys
// (`components/teams/teams-page-text.ts`).
//
// No JSX here, for the same reason `content-collection.ts` holds none.

import type { LandingIconName } from "../components/landing/LandingIcon";

export const TEAMS_ROUTE = "/teams";

/** The sitemap date of the page. Change it when its text changes. */
export const TEAMS_PAGE_UPDATED_AT = "2027-01-01";

/** The social image. Its alt text is the `sitePage.teams.imageAlt` key. */
export const TEAMS_SOCIAL_IMAGE_PATH = "/social/teams.jpg";

/** One icon for each benefit of the page text, in the same order. */
export const TEAMS_BENEFIT_ICONS = ["cloud", "clock", "users", "devices"] as const satisfies readonly LandingIconName[];
