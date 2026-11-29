import type { AppLanguage } from "@pokebots/contracts/app-language";
import type { HourCycle } from "@pokebots/contracts/ipc";

/** The languages a catalog exists for. `"system"` resolves to one of these; it is never one itself. */
export const TRANSLATED_LOCALES = [
  "en",
  "ar",
  "de",
  "es",
  "fr",
  "he",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "ru",
  "tr",
  "zh",
] as const;

export type TranslatedLocale = (typeof TRANSLATED_LOCALES)[number];

function isTranslatedLocale(value: string): value is TranslatedLocale {
  return TRANSLATED_LOCALES.some((locale) => locale === value);
}

/** The language subtag of a tag. Some platform APIs write `es_AR`, so `_` also ends the subtag. */
function languageSubtag(tag: string): string {
  return tag.split(/[-_]/)[0]?.toLowerCase() ?? "";
}

/**
 * The system locale to follow, from the system's languages in the user's order, such as the
 * phone's preferred languages. It is the first language that has a catalog, as the system itself
 * picks the language of an app: a phone set to Galician, then Spanish, reads Spanish, not English.
 * With no such language it is the first one, so dates keep the system's format. Empty gives `en`.
 */
export function preferredSystemLocale(languages: readonly string[]): string {
  return languages.find((tag) => isTranslatedLocale(languageSubtag(tag))) ?? languages[0] ?? "en";
}

/**
 * The locale to draw in, given the saved preference and the computer's own language.
 *
 * A system locale is matched on its language subtag, so `ja-JP` and `ja` both read Japanese, and
 * anything without a catalog falls back to English rather than to a half-translated screen.
 */
export function resolveLocale(language: AppLanguage, systemLocale: string): TranslatedLocale {
  if (language !== "system") {
    return isTranslatedLocale(language) ? language : "en";
  }
  const subtag = languageSubtag(systemLocale);
  return isTranslatedLocale(subtag) ? subtag : "en";
}

/**
 * The locale for numbers and dates, given the same two values.
 *
 * The system preference keeps the computer's own locale, also when the text falls back to English:
 * a computer set to Polish keeps its day-month dates. A chosen language keeps the computer's region
 * only when it is the computer's language, so French on `fr-CA` formats as `fr-CA`.
 *
 * `hourCycle` is the clock that the computer's own setting selects, such as the macOS "24-hour
 * time" setting. Every time written in the returned locale follows it, whatever the language.
 */
export function formatLocale(language: AppLanguage, systemLocale: string, hourCycle?: HourCycle): string {
  return withHourCycle(dateLocale(language, systemLocale), hourCycle);
}

/** `tag` with a `-u-hc-` extension, which every date format of the tag follows: `en-US-u-hc-h23`. */
export function withHourCycle(tag: string, hourCycle: HourCycle | undefined): string {
  if (!hourCycle) return tag;
  try {
    return new Intl.Locale(tag, { hourCycle }).toString();
  } catch {
    return tag;
  }
}

function dateLocale(language: AppLanguage, systemLocale: string): string {
  const locale = resolveLocale(language, systemLocale);
  if (language !== "system" && languageSubtag(systemLocale) !== locale) return locale;
  try {
    return Intl.getCanonicalLocales(systemLocale.replaceAll("_", "-"))[0] ?? locale;
  } catch {
    return locale;
  }
}

/** The locales whose script runs from right to left. The interface mirrors for these. */
const RIGHT_TO_LEFT_LOCALES: ReadonlySet<TranslatedLocale> = new Set(["ar", "he"]);

export type LayoutDirection = "ltr" | "rtl";

/**
 * The `dir` of the interface for a locale. Only the layout follows it: each paragraph of user
 * content takes its own direction from its text (`dir="auto"`), whatever the interface language.
 */
export function localeDirection(locale: TranslatedLocale): LayoutDirection {
  return RIGHT_TO_LEFT_LOCALES.has(locale) ? "rtl" : "ltr";
}
