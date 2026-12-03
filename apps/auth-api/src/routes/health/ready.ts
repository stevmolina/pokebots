import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect, Result } from "effect";
import { runApiResponse } from "../../server/effect-runtime";
import { checkRemoteTicketSigning } from "../../server/remote-control-plane";
import { apiError, json, requestAuthService } from "../../server/request-auth";
import { requireWorkerBindings } from "../../server/types";
import { workosSignInEnabled } from "../../server/workos-sign-in";

export const Route = createFileRoute("/health/ready")({
  server: {
    handlers: {
      GET: () =>
        runApiResponse(
          Effect.gen(function* () {
            const bindings = requireWorkerBindings(env);
            yield* Effect.promise(() => bindings.DB.prepare("SELECT 1 AS ready").first());
            // In WorkOS mode WorkOS signs people in, so no email delivery is needed.
            if (!workosSignInEnabled(bindings) && !requestAuthService().configured) {
              return apiError(503, "email_delivery_not_configured", "Email sign-in delivery is not configured.");
            }
            // A ticket key that does not work would fail every server at once, so it fails readiness.
            const ticketCheck = yield* Effect.result(checkRemoteTicketSigning(bindings));
            if (Result.isFailure(ticketCheck)) {
              return apiError(503, "ticket_signing_not_ready", "Host ticket signing is not ready.");
            }
            return json({
              service: "openbot-auth-api",
              status: "ready",
              ticketKeyId: ticketCheck.success,
              pokebotsIntegrations: Boolean(bindings.POKEBOTS_INTEGRATION_PRIVATE_KEY?.trim()),
            });
          }),
          () => apiError(503, "service_not_ready", "The account service is not ready."),
        ),
    },
  },
});
