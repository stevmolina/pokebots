import { createServerFn } from "@tanstack/solid-start";
import { isEuCountry, type PricingOffer } from "./pricing-page";

/**
 * Reads what the pricing page needs. It runs on the Worker: the country is the Cloudflare country of the request. The
 * imports are inside the handler, so the browser bundle never holds `cloudflare:workers`, and a test that imports the
 * route does not load the Start server.
 */
export const readPricingOffer = createServerFn({ method: "GET" }).handler(async (): Promise<PricingOffer> => {
  const [{ getRequest }, { requestCountry }, { requestBillingService }, { BillingError }] = await Promise.all([
    import("@tanstack/solid-start/server"),
    import("../server/request-country"),
    import("../server/request-auth"),
    import("../server/billing-errors"),
  ]);
  const inEu = isEuCountry(requestCountry(getRequest()));
  try {
    // Building the service can throw too: a Worker without the remote ticket key (the preview) cannot make one.
    const licenseTrialEnd = requestBillingService()?.license.trialEnd() ?? null;
    return { inEu, ...(licenseTrialEnd === null ? {} : { licenseTrialEnd }) };
  } catch (error) {
    console.warn("pricing: the license trial did not load", error instanceof BillingError ? error.code : "unexpected");
    return { inEu };
  }
});
