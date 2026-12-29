import { type HostKeyHandover, optionalHostKeyHandovers } from "@pokebots/contracts/host-key-handover";
import {
  createInviteUrl,
  type InviteLinkOptions,
  inviteUseCount,
  isPermanentInvite,
  OPENBOT_CONTROL_PLANE_ORIGIN,
  OPENBOT_INVITE_ORIGIN,
  parseInviteUrl,
  selfHostedApiOrigin,
} from "@pokebots/contracts/invite-links";
import type { MobileConnectHostBinding } from "@pokebots/contracts/mobile-connect";
import {
  decodeRemoteSession,
  decodeRemoteSessionTicket,
  decodeRemoteSessionWithTicket,
} from "@pokebots/contracts/remote-control-plane";
import { isBoolean, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import {
  optionalServerAppearanceField,
  type ServerAppearance,
} from "@pokebots/contracts/team-protocol/host-appearance-v1";
import { sourceText } from "@pokebots/i18n/source";
import { referenceFrom, safeReference } from "@pokebots/user-errors/reference";
import { Deferred, Effect, Exit, Schema, Semaphore } from "effect";
import { runTeamEffect } from "./effect-boundary";
import {
  followHostKeyHandovers,
  type HostKeySignatureCheck,
  hostKeyChangedAt,
  remoteHostFingerprint,
} from "./host-key-handover";
import type { TeamClientFetch } from "./index";
import {
  decodeIntegrationBearer,
  decodeIntegrationGrant,
  type IntegrationAudience,
  type IntegrationBearer,
} from "./integration-authorization";

export interface RemoteTeamHost {
  hostId: string;
  name: string;
  logoKey: string | null;
  /**
   * The shape and colour that the server shows with no logo; null for the automatic look. An older
   * account server sends none, and a bad value is dropped.
   */
  appearance?: ServerAppearance | null;
  devicePublicKey: string;
  membershipId: string;
  role: "owner" | "admin" | "member";
  /** The active members that the host's plan allows. An account server from before plans sends none. */
  memberLimit?: number;
  /**
   * A hosted server with a plan: its owner and its admins can restart it. An older account server sends none.
   */
  hosted?: boolean;
  /** False for a hosted server that the account service cannot restart. Absent for each other server. */
  restartAvailable?: boolean;
  /** The storage in GB that the plan of a hosted server gives. An older account server sends none. */
  storageGb?: number;
  /**
   * When the host last changed its key, from a handover that both keys signed. Absent when the host
   * kept its first key or the account service sends no handovers.
   */
  keyChangedAt?: number;
}

export interface RemoteTeamMember {
  membershipId: string;
  email: string;
  name: string | null;
  role: "owner" | "admin" | "member";
  status: "active" | "revoked";
  avatarUrl?: string | null;
  /** Epoch milliseconds. */
  createdAt?: number;
}

export interface RemoteTeamInvite {
  inviteId: string;
  email: string | null;
  role: "admin" | "member";
  expiresAt: number;
  usedAt: number | null;
  revokedAt: number | null;
  permanent: boolean;
  useCount: number;
}

export interface RemoteTeamBootstrap {
  sessionId: string;
  signalUrl: string;
  ticket: string;
}

export interface RemoteInvitePreview {
  hostId: string;
  hostName: string;
  role: "admin" | "member";
  expiresAt: number;
  emailBound: boolean;
  permanent: boolean;
  devicePublicKey: string | null;
  /** The host's signed key handovers. An account service from before handovers sends none. */
  keyHandovers: HostKeyHandover[];
}

export interface RemoteHostKeyStore {
  get(hostId: string): Promise<string | null>;
  set(hostId: string, publicKey: string): Promise<void>;
}

/**
 * A refusal from the account service. `code` is the service's error code, such as `invite_not_found`,
 * or null when the service sent none. `reference` is the code a user can copy: the service's own
 * reference when it sent one, otherwise `http/<status>[/<code>]`.
 */
export class RemoteDirectoryError extends Schema.TaggedError<RemoteDirectoryError>()("RemoteDirectoryError", {
  status: Schema.Number,
  message: Schema.String,
  code: Schema.NullOr(Schema.String),
  reference: Schema.NullOr(Schema.String),
}) {
  constructor(status: number, message: string, code: string | null = null, reference: string | null = null) {
    super({ status, message, code, reference: reference ?? referenceFrom("http", status, code) });
  }
}
class RemoteDirectoryOperationError extends Schema.TaggedError<RemoteDirectoryOperationError>()(
  "RemoteDirectoryOperationError",
  { message: Schema.String, reference: Schema.optional(Schema.NullOr(Schema.String)) },
) {}
type DirectoryFailure = RemoteDirectoryError | RemoteDirectoryOperationError;
function directoryFailure(message: string, reference: string | null = null): RemoteDirectoryOperationError {
  return new RemoteDirectoryOperationError({ message, reference });
}

/** The account request keeps this long, whether or not a second connection is opened. */
const DIRECTORY_BUDGET_MS = 15_000;
/** A silent session request may open a second transport after this long. */
const DIRECTORY_FRESH_AFTER_MS = 3_000;

interface FreshRetryNote {
  used: boolean;
  rescued: boolean;
}

type FreshRetryListener = (rescued: boolean) => void;

interface DirectoryAttempt {
  primary: AbortController;
  fresh: AbortController;
  hedgeTimer: ReturnType<typeof setTimeout> | null;
  budgetElapsed: boolean;
  released: boolean;
}

type DirectoryRequest = {
  method?: string;
  body?: object;
  authenticated?: boolean;
  redirect?: RequestRedirect;
  fresh?: FreshRetryNote;
};

function reportFreshRetry(
  note: FreshRetryNote,
  listener: FreshRetryListener | undefined,
  exit: Exit.Exit<unknown, unknown>,
): void {
  if (!note.used || !listener || Exit.hasInterrupts(exit)) return;
  try {
    listener(note.rescued);
  } catch {
    // The listener is diagnostics. It must not change the account result.
  }
}

/** Session start and its ticket are the only requests that may be sent on a second connection. */
function sessionRetryPath(path: string, method: string | undefined): boolean {
  if ((method ?? "GET") !== "POST") return false;
  if (path === "/v2/remote/sessions" || path === "/v2/remote/sessions/") return true;
  return /^\/v2\/remote\/sessions\/[^/]+\/ticket$/u.test(path);
}

/** The account service codes that have their own sentence. Any other code keeps the service's text. */
const DIRECTORY_ERROR_TEXT = new Map<string, string>([
  ["invite_already_used", sourceText("error.remote.inviteAlreadyUsed")],
  ["invite_not_found", sourceText("error.remote.inviteNotFound")],
  ["invite_invalid", sourceText("error.team.inviteInvalid")],
  ["invite_email_mismatch", sourceText("error.team.inviteEmailMismatch")],
  ["member_limit_reached", sourceText("error.remote.memberLimitReached")],
  ["license_users_full", sourceText("error.remote.licenseUsersFull")],
  ["host_not_found", sourceText("error.remote.hostNotRegistered")],
  ["membership_not_found", sourceText("error.remote.membershipEnded")],
  ["membership_changed", sourceText("error.remote.membershipChanged")],
  ["session_inactive", sourceText("error.remote.accountSessionInactive")],
  ["host_owner_mismatch", sourceText("error.remote.hostOtherAccount")],
  ["remote_not_configured", sourceText("error.remote.remoteNotConfigured")],
]);
function directoryIO<A>(operation: () => Promise<A>): Effect.Effect<A, RemoteDirectoryOperationError> {
  return Effect.tryPromise({
    try: operation,
    catch: (error) => directoryFailure(error instanceof Error ? error.message : String(error)),
  });
}
function directoryDecode<A>(decode: () => A): Effect.Effect<A, RemoteDirectoryOperationError> {
  return Effect.try({
    try: decode,
    catch: (error) => directoryFailure(error instanceof Error ? error.message : String(error)),
  });
}

export class RemoteTeamDirectoryClient {
  readonly #apiUrl: string;
  readonly #authentication: { kind: "bearer"; token: string } | { kind: "browser" };
  readonly #fetch: TeamClientFetch;
  readonly #freshFetch: TeamClientFetch | null;
  readonly #hostKeys: RemoteHostKeyStore;
  readonly #pairedHost: MobileConnectHostBinding | undefined;
  readonly #inviteLinks: InviteLinkOptions;
  readonly #verifyHostKeySignature: HostKeySignatureCheck;
  readonly #pinLock = Semaphore.makeUnsafe(1);

  constructor(
    input: {
      apiUrl: string;
      fetch: TeamClientFetch;
      /** A transport that does not share the caller's connection pool. The phone passes one. Desktop does not. */
      freshFetch?: TeamClientFetch;
      hostKeys?: RemoteHostKeyStore;
      pairedHost?: MobileConnectHostBinding;
      /** A development client passes `allowLocalDevelopmentApiUrl` to use a local account service. */
      inviteLinks?: InviteLinkOptions;
      /** Checks the signatures of a host key handover, usually `verifyEd25519Base64Url`. */
      verifyHostKeySignature: HostKeySignatureCheck;
    } & ({ token: string; authentication?: never } | { token?: never; authentication: { kind: "browser" } }),
  ) {
    this.#apiUrl = input.apiUrl;
    if (!input.authentication && !input.token) throw new Error(sourceText("error.remote.accountAuthRequired"));
    this.#authentication = input.authentication ?? { kind: "bearer", token: input.token ?? "" };
    this.#fetch = input.fetch;
    this.#freshFetch = input.freshFetch ?? null;
    this.#pairedHost = input.pairedHost;
    this.#verifyHostKeySignature = input.verifyHostKeySignature;
    // A self-hosted account service accepts invitations that name it. `previewInvite` still refuses
    // an invitation for any other service.
    this.#inviteLinks = { selfHostedApiOrigin: selfHostedApiOrigin(input.apiUrl), ...input.inviteLinks };
    const keys = new Map<string, string>();
    this.#hostKeys = input.hostKeys ?? {
      get: async (hostId) => keys.get(hostId) ?? null,
      set: async (hostId, key) => {
        keys.set(hostId, key);
      },
    };
  }

  listHosts(): Effect.Effect<RemoteTeamHost[], DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamHost[], DirectoryFailure> {
      const value = yield* this.#request("/v2/remote/hosts/");
      if (!isDynamicRecord(value) || !Array.isArray(value.hosts))
        return yield* directoryFailure("The server list is invalid.");
      const handoversByHost = new Map<string, HostKeyHandover[]>();
      const hosts = yield* Effect.all(
        value.hosts.map((candidate) =>
          Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamHost[], DirectoryFailure> {
            if (!isDynamicRecord(candidate) || !isString(candidate.devicePublicKey) || !candidate.devicePublicKey)
              return [];
            const memberLimit = candidate.memberLimit;
            const hosted = candidate.hosted;
            const restartAvailable = candidate.restartAvailable;
            const storageGb = candidate.storageGb;
            if (
              (memberLimit !== undefined &&
                (!isNumber(memberLimit) || !Number.isSafeInteger(memberLimit) || memberLimit < 1)) ||
              !isString(candidate.hostId) ||
              !isString(candidate.name) ||
              (candidate.logoKey !== null && !isString(candidate.logoKey)) ||
              !isString(candidate.membershipId) ||
              (candidate.role !== "owner" && candidate.role !== "admin" && candidate.role !== "member")
            ) {
              return yield* directoryFailure("A server record is invalid.");
            }
            const hostId = candidate.hostId;
            const handovers = optionalHostKeyHandovers(candidate.keyHandovers);
            handoversByHost.set(hostId, handovers);
            const devicePublicKey = yield* this.#trustedHostKey(hostId, candidate.devicePublicKey, handovers);
            const keyChangedAt = handovers.length
              ? yield* hostKeyChangedAt({
                  hostId,
                  publicKey: devicePublicKey,
                  handovers,
                  verify: this.#verifyHostKeySignature,
                })
              : null;
            return [
              {
                hostId: candidate.hostId,
                name: candidate.name,
                logoKey: candidate.logoKey,
                ...optionalServerAppearanceField(candidate.appearance),
                devicePublicKey,
                membershipId: candidate.membershipId,
                role: candidate.role,
                ...(memberLimit === undefined ? {} : { memberLimit }),
                // A bad value drops only the flag, so the server stays in the list.
                ...(isBoolean(hosted) ? { hosted } : {}),
                ...(isBoolean(restartAvailable) ? { restartAvailable } : {}),
                // A bad value drops only the storage, as for the flag.
                ...(isNumber(storageGb) && Number.isSafeInteger(storageGb) && storageGb >= 1 ? { storageGb } : {}),
                ...(keyChangedAt === null ? {} : { keyChangedAt }),
              },
            ];
          }),
        ),
        { concurrency: "unbounded" },
      );
      const directory = hosts.flat();
      if (this.#pairedHost) {
        const binding = this.#pairedHost;
        const paired = directory.find((host) => host.hostId === binding.hostId);
        if (
          paired &&
          remoteHostFingerprint(paired.devicePublicKey) !== binding.fingerprint &&
          !(yield* followHostKeyHandovers({
            hostId: paired.hostId,
            trustedFingerprint: binding.fingerprint,
            advertisedPublicKey: paired.devicePublicKey,
            handovers: handoversByHost.get(paired.hostId) ?? [],
            verify: this.#verifyHostKeySignature,
          }))
        ) {
          return yield* directoryFailure(sourceText("error.remote.pairedIdentityChanged"));
        }
        if (paired) yield* this.#pinHostKey(paired.hostId, paired.devicePublicKey);
      }
      return directory;
    });
  }

  listMembers(hostId: string): Effect.Effect<RemoteTeamMember[], DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamMember[], DirectoryFailure> {
      const value = yield* this.#request(`/v2/remote/hosts/${encodeURIComponent(hostId)}/members/`);
      if (!isDynamicRecord(value) || !Array.isArray(value.members))
        return yield* directoryFailure("The member list is invalid.");
      const members = value.members;
      return yield* directoryDecode(() => members.map(decodeMember));
    });
  }

  listInvites(hostId: string): Effect.Effect<RemoteTeamInvite[], DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamInvite[], DirectoryFailure> {
      const value = yield* this.#request(`/v2/remote/hosts/${encodeURIComponent(hostId)}/invites`);
      if (!isDynamicRecord(value) || !Array.isArray(value.invites))
        return yield* directoryFailure("The invitation list is invalid.");
      const invites = value.invites;
      return yield* directoryDecode(() => invites.map(decodeInvite));
    });
  }

  createInvite(
    host: { hostId: string; devicePublicKey: string },
    input: { role: "admin" | "member"; email?: string; permanent?: boolean },
  ): Effect.Effect<{ inviteId: string; inviteUrl: string; expiresAt: number }, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      { inviteId: string; inviteUrl: string; expiresAt: number },
      DirectoryFailure
    > {
      if (input.permanent && input.email)
        return yield* directoryFailure(sourceText("error.remote.permanentInviteNoEmail"));
      // Validate the URL before creating an invitation.
      const payload = {
        apiUrl: yield* directoryDecode(() => this.#inviteApiUrl()),
        serverId: host.hostId,
        fingerprint: remoteHostFingerprint(host.devicePublicKey),
        token: "x".repeat(32),
      };
      yield* directoryDecode(() => createInviteUrl(payload, this.#inviteLinks));
      // The account service cannot email links for a self-hosted service.
      if (input.email && selfHostedApiOrigin(payload.apiUrl))
        return yield* directoryFailure(sourceText("error.remote.selfHostedInviteNoEmail"));
      const value = yield* this.#request(`/v2/remote/hosts/${encodeURIComponent(host.hostId)}/invites`, {
        method: "POST",
        body: input,
      });
      if (!isDynamicRecord(value) || !isString(value.inviteId) || !isString(value.token) || !isNumber(value.expiresAt))
        return yield* directoryFailure("The invitation is invalid.");
      const token = value.token;
      return {
        inviteId: value.inviteId,
        inviteUrl: yield* directoryDecode(() => createInviteUrl({ ...payload, token }, this.#inviteLinks)),
        expiresAt: value.expiresAt,
      };
    });
  }

  sendInviteEmail(
    host: { hostId: string; devicePublicKey: string; name: string },
    input: { role: "admin" | "member"; email: string },
  ): Effect.Effect<{ inviteId: string; inviteUrl: string; expiresAt: number }, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      { inviteId: string; inviteUrl: string; expiresAt: number },
      DirectoryFailure
    > {
      const invite = yield* this.createInvite(host, input);
      yield* this.#request("/v1/team-invitations/email", {
        method: "POST",
        body: { ...input, serverName: host.name, inviteUrl: invite.inviteUrl },
      }).pipe(
        Effect.catch((error) =>
          this.revokeInvite(invite.inviteId).pipe(
            Effect.catch(() => Effect.void),
            Effect.andThen(Effect.fail(error)),
          ),
        ),
      );
      return invite;
    });
  }

  revokeInvite(inviteId: string): Effect.Effect<void, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, DirectoryFailure> {
      yield* this.#request(`/v2/remote/invites/${encodeURIComponent(inviteId)}`, { method: "DELETE" });
    });
  }

  updateMember(
    hostId: string,
    membershipId: string,
    role: "admin" | "member",
    reactivate = false,
  ): Effect.Effect<void, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, DirectoryFailure> {
      yield* this.#request(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/members/${encodeURIComponent(membershipId)}`,
        {
          method: "PATCH",
          body: { role, ...(reactivate ? { reactivate: true } : {}) },
        },
      );
    });
  }

  leaveHost(hostId: string, membershipId: string): Effect.Effect<void, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, DirectoryFailure> {
      yield* this.#request(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/members/${encodeURIComponent(membershipId)}`,
        {
          method: "DELETE",
        },
      );
      // Keep the identity pin: leaving a team must not silently trust a substituted key on rejoin.
    });
  }

  /**
   * Removes a host that this account owns from the account service, for all of its members. The host
   * can be offline. A refused retry for a host that the list no longer has is a removal that already
   * happened, as when the first answer was lost.
   */
  removeOwnedHost(hostId: string): Effect.Effect<void, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, DirectoryFailure> {
      yield* this.#request(`/v2/remote/hosts/${encodeURIComponent(hostId)}/`, { method: "DELETE" }).pipe(
        Effect.catch((error) =>
          error instanceof RemoteDirectoryError && (error.status === 403 || error.status === 404)
            ? this.listHosts().pipe(
                Effect.flatMap((hosts) =>
                  hosts.some((host) => host.hostId === hostId) ? Effect.fail(error) : Effect.void,
                ),
              )
            : Effect.fail(error),
        ),
      );
    });
  }

  createBootstrap(
    hostId: string,
    clientPublicKey: string,
    existingSessionId: string | null = null,
    /** Runs once when a second connection was opened. True means that connection answered first. */
    onFreshRetry?: FreshRetryListener,
  ): Effect.Effect<RemoteTeamBootstrap, DirectoryFailure> {
    const note: FreshRetryNote = { used: false, rescued: false };
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamBootstrap, DirectoryFailure> {
      if (existingSessionId) {
        const existing = yield* this.#ticket(existingSessionId, clientPublicKey, note).pipe(
          Effect.catch((error) =>
            error instanceof RemoteDirectoryError && (error.status === 403 || error.status === 404)
              ? Effect.succeed(null)
              : Effect.fail(error),
          ),
        );
        if (existing) return existing;
      }
      // The key in the session request gets the first ticket in the same answer. An older account
      // service ignores it and answers the session alone.
      const started = yield* this.#request("/v2/remote/sessions/", {
        method: "POST",
        body: { hostId, clientPublicKey },
        fresh: note,
      });
      const { session, ticket } = yield* directoryDecode(() => decodeRemoteSessionWithTicket(started));
      const sessionId = session.sessionId;
      if (ticket) return { sessionId, signalUrl: ticket.signalUrl, ticket: ticket.ticket };
      return yield* this.#ticket(sessionId, clientPublicKey, note).pipe(
        Effect.catch((error) =>
          this.endSession(sessionId).pipe(
            Effect.catch(() => Effect.void),
            Effect.andThen(Effect.fail(error)),
          ),
        ),
      );
    }).pipe(Effect.onExit((exit) => Effect.sync(() => reportFreshRetry(note, onFreshRetry, exit))));
  }

  /**
   * The logical session of this account session on a host. The account service gives the active one
   * again while it has not ended, so a client can ask before it has the key for the ticket.
   * `onFreshRetry` runs once when a second connection was opened. True means that connection answered first.
   */
  startSession(hostId: string, onFreshRetry?: FreshRetryListener): Effect.Effect<string, DirectoryFailure> {
    const note: FreshRetryNote = { used: false, rescued: false };
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<string, DirectoryFailure> {
      const value = yield* this.#request("/v2/remote/sessions/", { method: "POST", body: { hostId }, fresh: note });
      return (yield* directoryDecode(() => decodeRemoteSession(value))).sessionId;
    }).pipe(Effect.onExit((exit) => Effect.sync(() => reportFreshRetry(note, onFreshRetry, exit))));
  }

  /**
   * The account service an invitation names. The public website serves the same Worker as
   * `api.openbot.run`, but an invitation must name `api.openbot.run`: the desktop and mobile apps
   * accept only that address.
   */
  #inviteApiUrl(): string {
    const url = new URL(this.#apiUrl);
    return this.#authentication.kind === "browser" && url.origin === OPENBOT_INVITE_ORIGIN
      ? new URL(OPENBOT_CONTROL_PLANE_ORIGIN).toString()
      : url.toString();
  }

  endSession(sessionId: string): Effect.Effect<void, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, DirectoryFailure> {
      yield* this.#request(`/v2/remote/sessions/${encodeURIComponent(sessionId)}/end`, { method: "POST" });
    });
  }

  previewInvite(inviteUrl: string): Effect.Effect<RemoteInvitePreview, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteInvitePreview, DirectoryFailure> {
      const invite = yield* directoryDecode(() => parseInviteUrl(inviteUrl, this.#inviteLinks));
      const inviteOrigin = new URL(invite.apiUrl).origin;
      const origin = new URL(this.#apiUrl).origin;
      // These production origins serve the same account Worker. Requests still use this client's origin.
      const publicWebsiteInvite =
        this.#authentication.kind === "browser" &&
        origin === "https://openbot.run" &&
        inviteOrigin === "https://api.openbot.run";
      if (inviteOrigin !== origin && !publicWebsiteInvite) {
        return yield* directoryFailure(sourceText("error.remote.inviteOtherService"));
      }
      const value = yield* this.#request("/v2/remote/invites/preview", {
        method: "POST",
        body: { token: invite.token },
        authenticated: false,
      });
      const preview = yield* directoryDecode(() => decodeInvitePreview(value, invite.serverId));
      // An invitation names the key that the host had when it made the invitation. A handover chain
      // from that key keeps the invitation valid after the host rotates its key.
      if (
        !preview.devicePublicKey ||
        (remoteHostFingerprint(preview.devicePublicKey) !== invite.fingerprint &&
          !(yield* followHostKeyHandovers({
            hostId: invite.serverId,
            trustedFingerprint: invite.fingerprint,
            advertisedPublicKey: preview.devicePublicKey,
            handovers: preview.keyHandovers,
            verify: this.#verifyHostKeySignature,
          })))
      ) {
        return yield* directoryFailure(sourceText("error.remote.inviteFingerprintMismatch"));
      }
      return preview;
    });
  }

  acceptInvite(inviteUrl: string): Effect.Effect<RemoteTeamHost, DirectoryFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemoteTeamHost, DirectoryFailure> {
      const invite = yield* directoryDecode(() => parseInviteUrl(inviteUrl, this.#inviteLinks));
      const preview = yield* this.previewInvite(inviteUrl);
      if (!preview.devicePublicKey) return yield* directoryFailure(sourceText("error.remote.inviteHostKeyMissing"));
      // Save the pin before consuming the one-use token, including across app restarts.
      yield* this.#trustedHostKey(invite.serverId, preview.devicePublicKey, preview.keyHandovers);
      yield* this.#pinHostKey(invite.serverId, preview.devicePublicKey);
      const accepted = yield* this.#request("/v2/remote/invites/accept", {
        method: "POST",
        body: { token: invite.token },
      });
      if (
        !isDynamicRecord(accepted) ||
        accepted.hostId !== invite.serverId ||
        !isString(accepted.membershipId) ||
        !accepted.membershipId ||
        accepted.role !== preview.role
      )
        return yield* directoryFailure("The account service returned an invalid invitation acceptance.");
      return {
        hostId: invite.serverId,
        name: preview.hostName,
        logoKey: null,
        devicePublicKey: preview.devicePublicKey,
        membershipId: accepted.membershipId,
        role: preview.role,
      };
    });
  }

  /**
   * The key to use for a listed host. A pinned key is replaced only when a signed handover chain leads
   * from it to the advertised key. Otherwise the pinned key stays, so only the connection to that host
   * fails, not the whole list, as on desktop. A host with no pin is pinned to the key seen first, so a
   * later key change also needs a handover.
   */
  #trustedHostKey(
    hostId: string,
    advertisedPublicKey: string,
    handovers: readonly HostKeyHandover[],
  ): Effect.Effect<string, DirectoryFailure> {
    return this.#pinLock.withPermit(
      Effect.gen({ self: this }, function* () {
        const pinnedKey = yield* directoryIO(() => this.#hostKeys.get(hostId));
        if (!pinnedKey) {
          yield* directoryIO(() => this.#hostKeys.set(hostId, advertisedPublicKey));
          return advertisedPublicKey;
        }
        const pinnedFingerprint = remoteHostFingerprint(pinnedKey);
        if (remoteHostFingerprint(advertisedPublicKey) === pinnedFingerprint) return pinnedKey;
        const followed = yield* followHostKeyHandovers({
          hostId,
          trustedFingerprint: pinnedFingerprint,
          advertisedPublicKey,
          handovers,
          verify: this.#verifyHostKeySignature,
        });
        if (!followed) return pinnedKey;
        yield* directoryIO(() => this.#hostKeys.set(hostId, advertisedPublicKey));
        return advertisedPublicKey;
      }),
    );
  }

  #pinHostKey(hostId: string, publicKey: string): Effect.Effect<void, DirectoryFailure> {
    return this.#pinLock.withPermit(
      Effect.gen({ self: this }, function* () {
        const pinned = yield* directoryIO(() => this.#hostKeys.get(hostId));
        if (pinned && remoteHostFingerprint(pinned) !== remoteHostFingerprint(publicKey)) {
          return yield* directoryFailure(sourceText("error.remote.inviteKeyConflict"));
        }
        yield* directoryIO(() => this.#hostKeys.set(hostId, publicKey));
      }),
    );
  }

  #ticket(
    sessionId: string,
    clientPublicKey: string,
    fresh?: FreshRetryNote,
  ): Effect.Effect<RemoteTeamBootstrap, DirectoryFailure> {
    return Effect.gen({ self: this }, function* () {
      const value = yield* this.#request(`/v2/remote/sessions/${encodeURIComponent(sessionId)}/ticket`, {
        method: "POST",
        body: { clientPublicKey },
        ...(fresh ? { fresh } : {}),
      });
      const ticket = yield* directoryDecode(() => decodeRemoteSessionTicket(value));
      return { sessionId, signalUrl: ticket.signalUrl, ticket: ticket.ticket };
    });
  }

  readonly requestIntegrationGrant = Effect.fn("RemoteDirectory.requestIntegrationGrant")(function* (
    this: RemoteTeamDirectoryClient,
    hostId: string,
    sessionId: string,
  ) {
    const value = yield* this.#request("/v1/me/integrations/token", {
      method: "POST",
      body: { action: "grant", remoteSessionId: sessionId },
      redirect: "error",
    });
    return yield* directoryDecode(() => decodeIntegrationGrant(value, hostId, sessionId));
  }).bind(this);

  readonly requestIntegrationBearer = Effect.fn("RemoteDirectory.requestIntegrationBearer")(function* (
    this: RemoteTeamDirectoryClient,
    request: { audience: IntegrationAudience; profile?: "native" },
  ): Effect.fn.Return<IntegrationBearer, DirectoryFailure> {
    const body = request.profile
      ? { audience: request.audience, profile: request.profile }
      : { audience: request.audience };
    const value = yield* this.#request("/v1/me/integrations/token", {
      method: "POST",
      body,
      redirect: "error",
    });
    return yield* directoryDecode(() => decodeIntegrationBearer(value));
  }).bind(this);

  #request(path: string, options: DirectoryRequest = {}): Effect.Effect<unknown, DirectoryFailure> {
    const note = options.fresh;
    const hedge = note !== undefined && this.#freshFetch !== null && sessionRetryPath(path, options.method);
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const attempt: DirectoryAttempt = {
          primary: new AbortController(),
          fresh: new AbortController(),
          hedgeTimer: null,
          budgetElapsed: false,
          released: false,
        };
        const deadline = setTimeout(() => {
          attempt.budgetElapsed = true;
          attempt.primary.abort();
          attempt.fresh.abort();
        }, DIRECTORY_BUDGET_MS);
        return { attempt, deadline };
      }),
      ({ attempt }) =>
        Effect.tryPromise({
          try: () => this.#exchange(path, options, attempt, hedge ? note : undefined),
          catch: (error) =>
            error instanceof RemoteDirectoryError || error instanceof RemoteDirectoryOperationError
              ? error
              : directoryFailure(error instanceof Error ? error.message : String(error)),
        }),
      ({ attempt, deadline }) =>
        Effect.sync(() => {
          attempt.released = true;
          clearTimeout(deadline);
          if (attempt.hedgeTimer !== null) clearTimeout(attempt.hedgeTimer);
          attempt.primary.abort();
          attempt.fresh.abort();
        }),
    );
  }

  /**
   * One account request. A silent session request may open `freshFetch` after 3 seconds. The first
   * HTTP answer wins, and the loser is canceled. A transport failure on one side still waits for the other.
   */
  async #exchange(
    path: string,
    options: DirectoryRequest,
    attempt: DirectoryAttempt,
    note: FreshRetryNote | undefined,
  ): Promise<unknown> {
    const primary = this.#dispatch(this.#fetch, path, options, attempt.primary.signal);
    const freshFetch = this.#freshFetch;
    if (!note || !freshFetch) return primary;
    let settled = false;
    let primaryTransport: unknown = null;
    let freshTransport: unknown = null;
    let hedgeStarted = false;
    return await new Promise((resolve, reject) => {
      const finish = (rescued: boolean, outcome: { ok: true; value: unknown } | { ok: false; error: unknown }) => {
        if (settled) return;
        settled = true;
        if (attempt.hedgeTimer !== null) {
          clearTimeout(attempt.hedgeTimer);
          attempt.hedgeTimer = null;
        }
        if (hedgeStarted) {
          const httpWinner = outcome.ok || outcome.error instanceof RemoteDirectoryError;
          if ((httpWinner || attempt.budgetElapsed) && !attempt.released) {
            note.used = true;
            if (rescued) note.rescued = true;
          }
          if (rescued) attempt.primary.abort();
          else attempt.fresh.abort();
        }
        if (outcome.ok) resolve(outcome.value);
        else reject(outcome.error);
      };
      primary.then(
        (value) => finish(false, { ok: true, value }),
        (error: unknown) => {
          if (settled) return;
          if (error instanceof RemoteDirectoryError) {
            finish(false, { ok: false, error });
            return;
          }
          primaryTransport = error;
          if (!hedgeStarted || freshTransport !== null) finish(false, { ok: false, error });
        },
      );
      attempt.hedgeTimer = setTimeout(() => {
        if (settled) return;
        hedgeStarted = true;
        this.#dispatch(freshFetch, path, options, attempt.fresh.signal).then(
          (value) => finish(true, { ok: true, value }),
          (error: unknown) => {
            if (settled) return;
            if (error instanceof RemoteDirectoryError) {
              finish(true, { ok: false, error });
              return;
            }
            freshTransport = error;
            if (primaryTransport !== null) finish(false, { ok: false, error: primaryTransport });
          },
        );
      }, DIRECTORY_FRESH_AFTER_MS);
    });
  }

  async #dispatch(
    fetchImpl: TeamClientFetch,
    path: string,
    options: DirectoryRequest,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (signal.aborted) throw directoryFailure(sourceText("error.remote.directoryTimeout"), "timeout/directory");
    const browser = this.#authentication.kind === "browser";
    let response: Response;
    try {
      response = await fetchImpl(new URL(browser ? `/api/browser${path}` : path, this.#apiUrl), {
        ...(browser ? { credentials: "same-origin" as const } : {}),
        ...(options.redirect ? { redirect: options.redirect } : {}),
        method: options.method ?? "GET",
        headers: {
          ...(this.#authentication.kind === "bearer" && options.authenticated !== false
            ? { Authorization: `Bearer ${this.#authentication.token}` }
            : {}),
          ...(browser
            ? { "X-OpenBot-Browser": "1", "Content-Type": "application/json" }
            : options.body
              ? { "Content-Type": "application/json" }
              : {}),
        },
        ...(options.body || (browser && options.method === "POST") ? { body: JSON.stringify(options.body ?? {}) } : {}),
        signal,
      });
    } catch {
      // The request timer aborts the request, so an aborted signal is a timeout, not a lost network.
      throw signal.aborted
        ? directoryFailure(sourceText("error.remote.directoryTimeout"), "timeout/directory")
        : directoryFailure(sourceText("error.remote.directoryUnreachable"), "network/directory");
    }
    let value: unknown = null;
    try {
      value = await response.json();
    } catch {
      value = null;
    }
    if (!response.ok) throw directoryError(response.status, value);
    return value;
  }
}

function decodeInvitePreview(value: unknown, expectedHostId: string): RemoteInvitePreview {
  if (
    !isDynamicRecord(value) ||
    value.hostId !== expectedHostId ||
    !isString(value.hostName) ||
    (value.role !== "admin" && value.role !== "member") ||
    !isNumber(value.expiresAt) ||
    !isBoolean(value.emailBound) ||
    (value.devicePublicKey !== null && !isString(value.devicePublicKey))
  ) {
    throw new Error("The invitation preview is invalid.");
  }
  return {
    hostId: expectedHostId,
    hostName: value.hostName,
    role: value.role,
    expiresAt: value.expiresAt,
    emailBound: value.emailBound,
    permanent: isPermanentInvite(value.permanent, value.expiresAt),
    devicePublicKey: value.devicePublicKey,
    keyHandovers: optionalHostKeyHandovers(value.keyHandovers),
  };
}

/**
 * The refusal in an account service error body: `{ error: "text" }`, or
 * `{ error: { code, message, reference? } }`. A code or reference that is not a fixed identifier is
 * left out. A server from before references sends none.
 */
function directoryError(status: number, value: unknown): RemoteDirectoryError {
  const body = isDynamicRecord(value) ? value.error : undefined;
  if (isString(body)) return new RemoteDirectoryError(status, body);
  if (!isDynamicRecord(body)) return new RemoteDirectoryError(status, sourceText("error.remote.serviceRequestFailed"));
  const code = isString(body.code) && /^[a-z][a-z0-9_]{0,39}$/u.test(body.code) ? body.code : null;
  const known = code === null ? undefined : DIRECTORY_ERROR_TEXT.get(code);
  const message = known
    ? known
    : isString(body.message)
      ? body.message
      : sourceText("error.remote.serviceRequestFailed");
  return new RemoteDirectoryError(status, message, code, safeReference(body.reference));
}

function decodeMember(value: unknown): RemoteTeamMember {
  if (
    !isDynamicRecord(value) ||
    !isString(value.membershipId) ||
    !isString(value.email) ||
    (value.name !== null && !isString(value.name)) ||
    (value.role !== "owner" && value.role !== "admin" && value.role !== "member") ||
    (value.status !== "active" && value.status !== "revoked")
  )
    throw new Error("The member record is invalid.");
  return {
    membershipId: value.membershipId,
    email: value.email,
    name: value.name,
    role: value.role,
    status: value.status,
    ...(value.avatarUrl === null || isString(value.avatarUrl) ? { avatarUrl: value.avatarUrl } : {}),
    ...(isNumber(value.createdAt) ? { createdAt: value.createdAt } : {}),
  };
}

function decodeInvite(value: unknown): RemoteTeamInvite {
  if (
    !isDynamicRecord(value) ||
    !isString(value.inviteId) ||
    (value.email !== null && !isString(value.email)) ||
    (value.role !== "admin" && value.role !== "member") ||
    !isNumber(value.expiresAt) ||
    (value.usedAt !== null && !isNumber(value.usedAt)) ||
    (value.revokedAt !== null && !isNumber(value.revokedAt))
  )
    throw new Error("The invitation record is invalid.");
  return {
    inviteId: value.inviteId,
    email: value.email,
    role: value.role,
    expiresAt: value.expiresAt,
    usedAt: value.usedAt,
    revokedAt: value.revokedAt,
    permanent: isPermanentInvite(value.permanent, value.expiresAt),
    useCount: inviteUseCount(value.useCount),
  };
}

export const REMOTE_ACCOUNT_CHECK_INTERVAL_MS = 15 * 60_000;

/** The caller starts this watcher in the foreground and stops it on background entry. */
export function watchRemoteDirectory<E>(refresh: () => Effect.Effect<void, E>): () => void {
  const timer = setInterval(
    () => void runTeamEffect(refresh()).catch(() => undefined),
    REMOTE_ACCOUNT_CHECK_INTERVAL_MS,
  );
  return () => clearInterval(timer);
}

/** Refresh on demand or foreground entry; coalesce requests and rate-limit automatic retries. */
export function createRemoteDirectoryRefresh<E, R>(load: () => Effect.Effect<void, E, R>, now = Date.now) {
  let pending: Deferred.Deferred<void, E> | null = null;
  let lastAttempt = Number.NEGATIVE_INFINITY;
  const refresh = Effect.fn("RemoteDirectory.refresh")(function* (force = false) {
    if (pending) return yield* Deferred.await(pending);
    if (!force && now() - lastAttempt < REMOTE_ACCOUNT_CHECK_INTERVAL_MS) return;
    lastAttempt = now();
    const operation = Deferred.makeUnsafe<void, E>();
    pending = operation;
    return yield* load().pipe(
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          yield* Deferred.done(operation, exit);
          if (pending === operation) pending = null;
        }),
      ),
    );
  });
  return {
    refresh,
    invalidate(): void {
      pending = null;
      lastAttempt = Number.NEGATIVE_INFINITY;
    },
  };
}
