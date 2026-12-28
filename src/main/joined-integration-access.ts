import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import type { IntegrationCredential } from "../backend/integration-credential";
import type { CentralAuthManager } from "./central-auth-manager";
import {
  type CredentialAudience,
  exchangeJoinedIntegrationToken,
  IntegrationGrantRefused,
  type IntegrationTokenRequest,
  joinedIntegrationCredential,
} from "./integration-credentials";
import type { TeamStore } from "./team-store";

/** A grant this close to its end is refused because it lapses, not because someone removed it. */
const LAPSE_MARGIN_MS = 60_000;

const unavailable = () => new Error(sourceText("error.auth.integrationTokensUnavailable"));

export class JoinedIntegrationAccess {
  constructor(
    private readonly store: TeamStore,
    private readonly auth: Pick<CentralAuthManager, "hostSiteCredential">,
    private readonly accountApiUrl: string,
    private readonly fetcher: (input: URL, init: RequestInit) => Promise<Response> = fetch,
  ) {}

  readonly authorize = Effect.fn("JoinedIntegrationAccess.authorize")(function* (
    this: JoinedIntegrationAccess,
    token: string,
    sessionId: string,
    grant: string,
  ) {
    const pending = this.store.beginIntegrationAuthorization(token, sessionId);
    const machine = pending && this.auth.hostSiteCredential(pending.hostId);
    if (!pending || !machine) return yield* Effect.fail(unavailable());
    const proof = yield* exchangeJoinedIntegrationToken(
      this.accountApiUrl,
      { ...machine, userId: pending.userId, sessionId, grant, audience: "brain", profile: "native" },
      this.fetcher,
    );
    const expiresAt = pending.save(grant, proof.grantExpiresAt);
    if (!expiresAt) return yield* Effect.fail(unavailable());
    return { expiresAt };
  });

  hasGrant(token: string, sessionId: string): boolean {
    return this.store.integrationGrantForSession(token, sessionId) !== null;
  }

  credentialForSession<Audience extends CredentialAudience>(
    token: string,
    sessionId: string,
    request: IntegrationTokenRequest<Audience>,
  ): IntegrationCredential<Audience> {
    return this.#credential(() => this.store.integrationGrantForSession(token, sessionId), request);
  }

  /** Whether a connected client of this member gave the host a grant that has not expired. */
  hasMemberGrant(member: { memberId: string; accountId: string }): boolean {
    return this.store.integrationGrantForMember(member.memberId, member.accountId) !== null;
  }

  /** Whether a person or the account service removed the grant of this member. */
  memberGrantRevoked(member: { memberId: string }): boolean {
    return this.store.integrationGrantRevoked(member.memberId);
  }

  credentialForMember<Audience extends CredentialAudience>(
    member: { memberId: string; accountId: string },
    request: IntegrationTokenRequest<Audience>,
  ): IntegrationCredential<Audience> {
    return this.#credential(() => this.store.integrationGrantForMember(member.memberId, member.accountId), request);
  }

  shiplyIncluded(memberId: string) {
    const lookup = () => this.store.integrationGrantForMember(memberId);
    const actor = lookup();
    if (!actor) return null;
    return {
      identity: JSON.stringify([actor.hostId, actor.userId, actor.sessionId, actor.expiresAt]),
      proof: this.#credential(lookup, { audience: "shiply:included" }).bearer,
    };
  }

  #credential<Audience extends CredentialAudience>(
    lookup: () => ReturnType<TeamStore["integrationGrantForSession"]>,
    request: IntegrationTokenRequest<Audience>,
  ): IntegrationCredential<Audience> {
    return {
      audience: request.audience,
      bearer: Effect.gen({ self: this }, function* () {
        const actor = lookup();
        const machine = actor && this.auth.hostSiteCredential(actor.hostId);
        if (!actor || !machine) return yield* Effect.fail(unavailable());
        const credential = joinedIntegrationCredential(
          this.accountApiUrl,
          { ...actor, ...machine, ...request },
          this.fetcher,
        );
        const bearer = yield* credential.bearer.pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (error instanceof IntegrationGrantRefused && actor.expiresAt - Date.now() > LAPSE_MARGIN_MS)
                this.store.revokeIntegrationGrant(actor.sessionId, actor.grant);
            }),
          ),
        );
        const current = lookup();
        if (
          current?.sessionId !== actor.sessionId ||
          current.hostId !== actor.hostId ||
          current.userId !== actor.userId ||
          (request.audience === "shiply:included" && current.expiresAt !== actor.expiresAt)
        )
          return yield* Effect.fail(unavailable());
        return bearer;
      }),
    };
  }
}
