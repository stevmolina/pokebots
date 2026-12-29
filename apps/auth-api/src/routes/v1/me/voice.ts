import { sourceText } from "@pokebots/i18n/source-english";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../server/effect-runtime";
import {
  apiError,
  authErrorResponse,
  bearerToken,
  requestAuthService,
  requestManagedVoice,
} from "../../../server/request-auth";

function handle({ request }: { request: Request }) {
  return runApiResponse(
    Effect.gen(function* () {
      const token = bearerToken(request);
      const user = token ? yield* requestAuthService().authenticate(token) : null;
      if (!user) return apiError(401, "unauthorized", sourceText("error.auth.signInRequired"));
      const expected = request.headers.get("X-OpenBot-Account");
      if (expected && expected !== user.id)
        return apiError(409, "account_changed", sourceText("error.auth.signInRequired"));
      return yield* requestManagedVoice(request, user.id);
    }),
    authErrorResponse,
  );
}

export const Route = createFileRoute("/v1/me/voice")({ server: { handlers: { GET: handle, POST: handle } } });
