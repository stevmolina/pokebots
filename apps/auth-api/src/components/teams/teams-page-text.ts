import type { AppTranslate } from "@pokebots/i18n";
import { slot } from "../../lib/text-slots";

/*
 * The text of the /teams page, built from `sitePage.teams.*` catalog keys. The routes `/teams`,
 * `/pl/teams` and `/pt/teams` run `teamsPageText` with `loadPageText`. This module has only a type import of the
 * catalogs, so the page does not pull them into the browser bundle.
 */

/** Splits `text` at the last space: the last word stays on one line with what follows it. */
function splitLastWord(text: string) {
  const space = text.lastIndexOf(" ");
  return { lead: text.slice(0, space), last: text.slice(space + 1) };
}

export function teamsPageText(t: AppTranslate) {
  const [heroBefore = "", heroAfter = ""] = t("sitePage.teams.hero.heading", { team: slot("team") }).split(
    slot("team"),
  );
  const hero = splitLastWord(heroBefore.trim());
  return {
    title: t("sitePage.teams.title"),
    description: t("sitePage.teams.description"),
    imageAlt: t("sitePage.teams.imageAlt"),
    hero: {
      /** The heading before the avatars, without its last word. */
      lead: hero.lead,
      /** The word before the avatars, which stays on their line. */
      keep: hero.last,
      rest: heroAfter.trim(),
    },
    download: t("billing.order.cta.download"),
    /** In the order of `TEAMS_BENEFIT_ICONS`. */
    benefits: [
      {
        title: t("sitePage.teams.benefits.alwaysOn.title"),
        description: t("sitePage.teams.benefits.alwaysOn.description"),
      },
      {
        title: t("sitePage.teams.benefits.automations.title"),
        description: t("sitePage.teams.benefits.automations.description"),
      },
      {
        title: t("sitePage.teams.benefits.multiplayer.title"),
        description: t("sitePage.teams.benefits.multiplayer.description"),
      },
      {
        title: t("sitePage.teams.benefits.anywhere.title"),
        description: t("sitePage.teams.benefits.anywhere.description"),
      },
    ],
    audience: {
      heading: t("sitePage.teams.audience.heading"),
      items: [
        t("sitePage.teams.audience.companies"),
        t("sitePage.teams.audience.agencies"),
        t("sitePage.teams.audience.allDay"),
        t("sitePage.teams.audience.integrations"),
      ],
    },
  };
}

export type TeamsPageText = ReturnType<typeof teamsPageText>;
