// The /pricing page: the license, in the order form. No JSX here, for the same
// reason `content-collection.ts` holds none.

import type { BillingPlanId } from "@pokebots/contracts/billing";

export const PRICING_ROUTE = "/pricing";

/** The social image. Its alt text is the `sitePage.pricing.imageAlt` key. */
export const PRICING_SOCIAL_IMAGE_PATH = "/social/pricing.jpg";

/** The plans that no new server can take. Servers that have one keep it. */
export const SOLD_OUT_PLANS: ReadonlySet<BillingPlanId> = new Set<BillingPlanId>();

/** The sitemap date of the page. Change it when its text changes. */
export const PRICING_PAGE_UPDATED_AT = "2027-01-01";

/** The EU member states, as the ISO 3166-1 alpha-2 codes of the `CF-IPCountry` header. */
const EU_COUNTRIES: ReadonlySet<string> = new Set([
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
]);

/** True for a Cloudflare country code in the EU. A missing or unknown country is not in the EU. */
export function isEuCountry(country: string | undefined): boolean {
  return country !== undefined && EU_COUNTRIES.has(country.toUpperCase());
}

/** What the page needs to sell the license. */
export interface PricingOffer {
  /** A visitor in the EU sees "excl. VAT" beside the total. */
  inEu: boolean;
  /** A license bought now is free until this time, in milliseconds since the epoch. */
  licenseTrialEnd?: number;
}
