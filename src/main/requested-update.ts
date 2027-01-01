import type { PreferenceFileFailure } from "./preference-file";
import type { UpdateOperationFailure } from "./update-service";
// An app update that an owner or admin of a joined server asked this host for (`host-update-v1`),
// or that this host installs by itself when the automatic install is on.
//
// The update itself is the one `UpdateService` runs for the local user: the same check, download and
// install. This module adds the schedule: who asked, whether the restart waits for idle, and what it
// still waits for. It also owns the update preference, because the host user and a remote admin both
// change it. The schedule lives in memory, so a host that restarts for another reason forgets it; the
// admin asks again, and the automatic install schedules the next update again.

import { EventEmitter } from "node:events";
import type {
  HostProviderUpdates,
  HostUpdateProgress,
  HostUpdateSettingsChange,
  HostUpdateStatus,
  ScheduledUpdateRestart,
  UpdateFailureCode,
  UpdatePreference,
  UpdatePreferenceChange,
  UpdateRestartMode,
  UpdateRestartRequest,
  UpdateStatus,
} from "@pokebots/contracts/ipc";
import type { HostRestartState } from "@pokebots/contracts/team-protocol/host-update-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect, Exit, Schema, Scope } from "effect";
import { runCauseEffect } from "../backend/effect-boundary";
import type { NightWindow } from "./night-window";
import { RemoteWorkflowError, remoteDecode } from "./remote-service-effects";
import { installWithResumeMark, manualRestartBlockers, type RestartReadiness } from "./update-readiness";
import type { InstallPreparation } from "./update-service";

export type RequestedUpdateRefusalReason = "disabled" | "managed" | "unsupported" | "restarting";

/** A request this host does not carry out. The route turns the reason into a status code. */
export class RequestedUpdateRefusal extends Schema.TaggedError<RequestedUpdateRefusal>()("RequestedUpdateRefusal", {
  reason: Schema.Literals(["disabled", "managed", "unsupported", "restarting"]),
  message: Schema.String,
}) {
  constructor(reason: RequestedUpdateRefusalReason) {
    super({ reason, message: refusalMessage(reason) });
  }
}

export interface RequestedUpdateMember {
  id: string;
  name: string;
}

interface RequestedUpdateUpdater {
  getStatus(): UpdateStatus;
  checkForUpdates(): Effect.Effect<UpdateStatus, UpdateOperationFailure>;
  downloadUpdate(): Effect.Effect<UpdateStatus, UpdateOperationFailure>;
  installUpdate(): Effect.Effect<void, UpdateOperationFailure>;
  /** Names the version that the install installs now, before members hear of the restart. */
  refreshReadyVersion?(): Effect.Effect<void>;
  /**
   * Lets the host copy the data while the server still serves. Only a host that does so has it. It
   * can take minutes, and work can start in that time, so the restart checks again after it.
   */
  prepareInstall?(): Effect.Effect<InstallPreparation>;
  setScheduledRestart(restart: ScheduledUpdateRestart | null): void;
  getAutoDownload(): boolean;
  setAutoDownload(enabled: boolean): Effect.Effect<void>;
  on(event: "status", listener: (status: UpdateStatus) => void): unknown;
  off(event: "status", listener: (status: UpdateStatus) => void): unknown;
}

export interface RequestedUpdateOptions {
  updater: RequestedUpdateUpdater;
  describeReadiness: () => RestartReadiness;
  /**
   * Called with `true` just before a restart into an update, so the next start continues the agent turns
   * that the restart stops, and with `false` when the install fails before it stops them.
   */
  resumeAgentsAfterRestart?: (resume: boolean) => void;
  /** The step and time left that the host of a server writes (`HostedUpdateAdapter.installProgress`). */
  readProgress?: (() => Promise<HostUpdateProgress>) | undefined;
  preference: UpdatePreference;
  /** Stores a change and answers the whole stored preference. */
  savePreference: (change: UpdatePreferenceChange) => Effect.Effect<UpdatePreference, PreferenceFileFailure>;
  /** A line for the main log. It names the member by id only. */
  log: (message: string) => void;
  /** Tells every connected member that this host restarts into an update, so a dropped connection has a reason. */
  announce?: (state: HostRestartState, version: string | null) => void;
  /** How long a restart that waits for idle waits between two readiness checks. */
  pollMs?: number;
  /**
   * The wait before the first restart attempt. The restart tears down the Team API, so the answer
   * to the request that asked for it must have left first.
   */
  graceMs?: number;
  /**
   * Set on a hosted server. It installs each release by itself, as its start applied the staged one
   * before, and the automatic restart also waits until no client uses the server.
   */
  clientInUse?: (() => boolean) | undefined;
  /** When the automatic install switch installs an update. Without it, at any time. */
  night?: NightWindow | undefined;
  /**
   * Set on a server: an automatic install that still waits for work when the night ends goes to the next
   * night. Without it, as on a desktop, it stays and installs at the first moment with no work.
   */
  nightOnly?: boolean | undefined;
  /** When this host last started a new version (`recordUpdateInstall`). Null or absent when not known. */
  lastInstalledAt?: number | null | undefined;
}

interface Schedule {
  /** Null when this host scheduled the restart itself. */
  memberId: string | null;
  requestedBy: string | null;
  mode: UpdateRestartMode;
  waitingFor: string[];
  /** A `timed` request of a person: the frozen mode `when-idle`, but running agent work does not hold it. */
  timed: boolean;
}

const DEFAULT_POLL_MS = 5_000;
const DEFAULT_GRACE_MS = 1_000;
/** A restart that no person asked to happen now waits this long after the last update install. */
export const MIN_INSTALL_SPACING_MS = 3 * 60 * 60_000;
/** A timer can fire just before its time. */
const NIGHT_TIMER_MARGIN_MS = 1_000;
/** The `waitingFor` reason while the host copies its data before the restart. Older clients show it as other work. */
const BACKUP_REASON = "backup";

/** `preference`: an admin of a joined server changed the preference; the host Settings show it. */
export class RequestedUpdate extends EventEmitter<{ preference: [UpdatePreference] }> {
  readonly #updater: RequestedUpdateUpdater;
  readonly #describeReadiness: () => RestartReadiness;
  readonly #savePreference: (change: UpdatePreferenceChange) => Effect.Effect<UpdatePreference, PreferenceFileFailure>;
  readonly #log: (message: string) => void;
  readonly #announce: (state: HostRestartState, version: string | null) => void;
  #announced: { state: HostRestartState; version: string | null } = { state: "none", version: null };
  readonly #pollMs: number;
  readonly #graceMs: number;
  readonly #resumeAgentsAfterRestart: (resume: boolean) => void;
  readonly #readProgress: (() => Promise<HostUpdateProgress>) | null;
  #allowed: boolean;
  #autoInstall: boolean;
  #autoUpdateProviders: boolean;
  readonly #clientInUse: (() => boolean) | null;
  readonly #night: NightWindow | null;
  readonly #nightOnly: boolean;
  readonly #lastInstalledAt: number | null;
  #nightTimer: ReturnType<typeof setTimeout> | null = null;
  /** This version is below the lowest one that the account service supports. */
  #required = false;
  /** The version whose restart was cancelled, or whose automatic restart failed. The next version schedules again. */
  #declinedVersion: string | null = null;
  #schedule: Schedule | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #installError: UpdateFailureCode | null = null;
  /**
   * An install attempt runs. The updater stays `ready` while it checks for other sessions, so a
   * cancel in that time would report a restart that then happens.
   */
  #installing = false;
  /** The host makes its backup copy while the server serves. The status changes then are not a step of the update. */
  #preparing = false;
  #publishing = false;
  readonly #workScope = Scope.makeUnsafe();
  readonly #onStatus = (status: UpdateStatus) => {
    Effect.runFork(Effect.forkIn(this.#advance(status), this.#workScope, { startImmediately: true }));
  };

  constructor(options: RequestedUpdateOptions) {
    super();
    this.#updater = options.updater;
    this.#describeReadiness = options.describeReadiness;
    this.#log = options.log;
    this.#announce = options.announce ?? (() => undefined);
    this.#savePreference = options.savePreference;
    this.#allowed = options.preference.allowRemoteUpdates;
    this.#autoInstall = options.preference.autoInstall;
    this.#autoUpdateProviders = options.preference.autoUpdateProviders;
    this.#clientInUse = options.clientInUse ?? null;
    this.#night = options.night ?? null;
    this.#nightOnly = options.nightOnly ?? false;
    this.#lastInstalledAt = options.lastInstalledAt ?? null;
    this.#pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.#graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
    this.#resumeAgentsAfterRestart = options.resumeAgentsAfterRestart ?? (() => undefined);
    this.#readProgress = options.readProgress ?? null;
    this.#updater.on("status", this.#onStatus);
    this.#onStatus(this.#updater.getStatus());
  }

  snapshot(): HostUpdateStatus {
    const status = this.#updater.getStatus();
    // `stagedVersion` stays local: released `host-update-v1` has no field for it. The member's check
    // (`check`) still gets a release in its staged rollout.
    const schedule = this.#schedule;
    return {
      phase: status.phase,
      currentVersion: status.currentVersion,
      availableVersion: status.availableVersion,
      progress: status.progress === null ? null : Math.min(100, Math.max(0, Math.round(status.progress))),
      errorCode: status.errorCode ?? this.#installError,
      remoteUpdates: status.managedByHost ? "managed" : this.#allowed ? "allowed" : "disabled",
      autoDownload: this.#updater.getAutoDownload(),
      autoInstall: this.#installsAutomatically(),
      restart: schedule
        ? { requestedBy: schedule.requestedBy, mode: schedule.mode, waitingFor: [...schedule.waitingFor] }
        : null,
    };
  }

  /**
   * The step that runs now, for `host-update-progress-v1`. A server's host names the step. Without
   * it, the updater phase names a download or a restart.
   */
  progress(): Effect.Effect<HostUpdateProgress> {
    const read = this.#readProgress;
    return Effect.gen({ self: this }, function* () {
      const host = read ? yield* Effect.promise(read) : { step: null, percent: null, restartSeconds: null };
      const status = this.#updater.getStatus();
      const phase = status.phase === "downloading" ? "download" : status.phase === "installing" ? "restart" : null;
      const step = host.step ?? (this.#preparing ? "prepare" : phase);
      const percent = host.percent ?? (step === "download" ? status.progress : null);
      return {
        step,
        percent: percent === null ? null : Math.min(100, Math.max(0, Math.round(percent))),
        restartSeconds: host.restartSeconds,
      };
    });
  }

  /** Asks the updater for a check. The answer shows the check under way; the client reads it again. */
  readonly check = Effect.fn("RequestedUpdate.check")(function* (this: RequestedUpdate) {
    yield* remoteDecode(() => this.#assertAllowed());
    yield* Effect.forkIn(this.#updater.checkForUpdates(), this.#workScope, { startImmediately: true });
    return this.snapshot();
  }).bind(this);

  /**
   * Checks, downloads, and restarts into the update. A second request replaces the mode of the first,
   * which is how an admin skips the wait. Nothing is scheduled when there is no update to install.
   * `timed` does not wait for agent work: the turns that the restart stops continue after it.
   */
  readonly start = Effect.fn("RequestedUpdate.start")(function* (
    this: RequestedUpdate,
    member: RequestedUpdateMember,
    mode: UpdateRestartRequest,
  ) {
    yield* remoteDecode(() => this.#assertAllowed());
    const status = this.#updater.getStatus();
    if (this.#restarting()) return yield* new RemoteWorkflowError({ cause: new RequestedUpdateRefusal("restarting") });
    // A failed install has run shutdown preparation already, so only a relaunch can recover.
    if (status.phase === "error" && status.errorCode === "install_failed") return this.snapshot();
    // A second request, such as one from another client of the same user, must not start the time again.
    // The automatic schedule does not count: it can wait hours, and a person who asks must not wait with it.
    if (mode === "timed" && this.#schedule?.timed) return this.snapshot();
    this.#installError = null;
    this.#declinedVersion = null;
    this.#schedule = this.#newSchedule(member, mode);
    this.#log(`Member ${member.id} asked for an update restart (${mode}).`);
    this.#publish();
    if (status.phase === "ready") this.#scheduleAttempt(this.#graceMs);
    else if (canDownload(status))
      yield* Effect.forkIn(this.#updater.downloadUpdate(), this.#workScope, { startImmediately: true });
    else if (status.phase !== "checking" && status.phase !== "downloading")
      yield* Effect.forkIn(this.#updater.checkForUpdates(), this.#workScope, { startImmediately: true });
    return this.snapshot();
  }).bind(this);

  /**
   * A member can request an idle update but cannot replace the schedule of another member. It
   * replaces the automatic one, which on a hosted server also waits for the member's own use.
   */
  readonly requestWhenIdle = Effect.fn("RequestedUpdate.requestWhenIdle")(function* (
    this: RequestedUpdate,
    member: RequestedUpdateMember,
  ) {
    yield* remoteDecode(() => this.#assertAllowed());
    if (this.#schedule && this.#schedule.memberId !== null) return this.snapshot();
    return yield* this.start(member, "when-idle");
  }).bind(this);

  readonly changeSettings = Effect.fn("RequestedUpdate.changeSettings")(function* (
    this: RequestedUpdate,
    change: HostUpdateSettingsChange,
  ) {
    yield* remoteDecode(() => this.#assertAllowed());
    this.emit("preference", yield* this.setPreference(change));
    return this.snapshot();
  }).bind(this);

  /** The "Update providers automatically" switch, as `host-provider-update-v1` reads it. */
  providerUpdates(): HostProviderUpdates {
    return { autoUpdateProviders: this.#autoUpdateProviders };
  }

  /**
   * Sets the switch. The provider CLIs are this computer's own downloads, so a Host Manager that installs
   * the app, or a build that cannot update itself, does not block it. A host user who turned remote
   * updates off does.
   */
  readonly changeProviderUpdates = Effect.fn("RequestedUpdate.changeProviderUpdates")(function* (
    this: RequestedUpdate,
    autoUpdateProviders: boolean,
  ) {
    yield* remoteDecode(() => {
      if (!this.#allowed) throw new RequestedUpdateRefusal("disabled");
    });
    this.emit("preference", yield* this.setPreference({ autoUpdateProviders }));
    return this.providerUpdates();
  }).bind(this);

  readonly setPreference = Effect.fn("RequestedUpdate.setPreference")(function* (
    this: RequestedUpdate,
    change: UpdatePreferenceChange,
  ) {
    const preference = yield* this.#savePreference(change).pipe(
      Effect.mapError(({ cause }) => new RemoteWorkflowError({ cause })),
    );
    yield* this.#updater.setAutoDownload(preference.autoDownload);
    this.#allowed = preference.allowRemoteUpdates;
    this.#autoInstall = preference.autoInstall;
    this.#autoUpdateProviders = preference.autoUpdateProviders;
    if (this.#schedule && !this.#restarting()) {
      // Each switch removes only the restart it allowed: remote access a member's, auto-install its own.
      const automatic = this.#schedule.memberId === null;
      if (automatic ? !this.#installsByItself() : !this.#allowed) this.#clear();
    }
    yield* this.#advance(this.#updater.getStatus());
    return preference;
  }).bind(this);

  /**
   * This version is below the supported minimum (`RequiredUpdate`). Installs the next release as the
   * automatic install does: only when no agent turn or other work runs, and once per version.
   */
  setRequired(required: boolean): void {
    if (this.#required === required) return;
    this.#required = required;
    Effect.runFork(Effect.forkIn(this.#applyRequired(), this.#workScope, { startImmediately: true }));
  }

  readonly #applyRequired = Effect.fn("RequestedUpdate.applyRequired")(function* (this: RequestedUpdate) {
    const status = this.#updater.getStatus();
    if (!this.#required) {
      if (this.#schedule?.memberId === null && !this.#installsByItself() && !this.#restarting()) this.#clear();
      return;
    }
    if (status.managedByHost || status.phase === "unsupported") return;
    // A periodic check may not have found the release yet.
    if (status.phase === "idle" || status.phase === "up-to-date" || status.errorCode === "check_failed")
      yield* Effect.forkIn(this.#updater.checkForUpdates(), this.#workScope, { startImmediately: true });
    else yield* this.#advance(status);
  });

  /**
   * Removes the schedule. A download under way continues; it is the same one auto-download runs. A
   * cancelled restart stays cancelled for that version, so the automatic install does not schedule
   * it again.
   */
  cancel(): HostUpdateStatus {
    const status = this.#updater.getStatus();
    if (this.#restarting()) throw new RequestedUpdateRefusal("restarting");
    if (this.#schedule) {
      this.#log(`The update restart that ${describe(this.#schedule)} asked for was cancelled.`);
      this.#declinedVersion = status.availableVersion;
      this.#clear();
    }
    return this.snapshot();
  }

  readonly dispose = Effect.fn("RequestedUpdate.dispose")(function* (this: RequestedUpdate) {
    this.#updater.off("status", this.#onStatus);
    this.#schedule = null;
    this.#clearTimer();
    if (this.#nightTimer) clearTimeout(this.#nightTimer);
    yield* Scope.close(this.#workScope, Exit.void);
  }).bind(this);

  #assertAllowed(): void {
    const status = this.#updater.getStatus();
    if (status.managedByHost) throw new RequestedUpdateRefusal("managed");
    if (!this.#allowed) throw new RequestedUpdateRefusal("disabled");
    if (status.phase === "unsupported") throw new RequestedUpdateRefusal("unsupported");
  }

  readonly #advance = Effect.fn("RequestedUpdate.advance")(function* (this: RequestedUpdate, status: UpdateStatus) {
    // Publishing the schedule emits a status too. That one is not a step of the update.
    if (this.#publishing) return;
    if (!this.#schedule) {
      yield* this.#installAutomatically(status);
      return;
    }
    if (status.phase === "available")
      yield* Effect.forkIn(this.#updater.downloadUpdate(), this.#workScope, { startImmediately: true });
    else if (status.phase === "ready") {
      if (!this.#timer && !this.#installing) this.#scheduleAttempt(this.#graceMs);
    } else if (status.phase === "up-to-date" || status.phase === "error" || status.phase === "unsupported") {
      // Nothing to install, or the step failed: the admin reads the outcome and asks again.
      this.#clear();
    }
  });

  /** Downloads a new version and schedules the restart when the host user or an admin turned it on. */
  readonly #installAutomatically = Effect.fn("RequestedUpdate.installAutomatically")(function* (
    this: RequestedUpdate,
    status: UpdateStatus,
  ) {
    if (!this.#installsByItself() || status.managedByHost || !status.availableVersion) return;
    if (status.availableVersion === this.#declinedVersion) return;
    if (status.phase === "available")
      yield* Effect.forkIn(this.#updater.downloadUpdate(), this.#workScope, { startImmediately: true });
    else if (status.phase === "ready") {
      // The switch installs the updates of a day together: it starts at night. A hosted server or a version
      // that is no longer supported starts at any time. Each waits until no work runs, with no limit, also
      // after the night ends.
      // On a server (`nightOnly`), one that still waits when the night ends goes to the next night.
      if (this.#waitsForNight()) {
        this.#waitForNight();
        return;
      }
      this.#installError = null;
      this.#schedule = this.#newSchedule(null, "when-idle");
      this.#log(`Scheduled the automatic restart into ${status.availableVersion}.`);
      this.#publish();
      this.#scheduleAttempt(this.#graceMs);
    }
  });

  /** Whether the automatic install must wait for a night to start. */
  #waitsForNight(): boolean {
    return this.#night !== null && this.#clientInUse === null && !this.#required && !this.#night.isOpen();
  }

  /** A computer that slept through the night fires this late, so the next check decides again. */
  #waitForNight(): void {
    if (!this.#night) return;
    if (this.#nightTimer) clearTimeout(this.#nightTimer);
    this.#nightTimer = setTimeout(() => {
      this.#nightTimer = null;
      Effect.runFork(
        Effect.forkIn(this.#advance(this.#updater.getStatus()), this.#workScope, { startImmediately: true }),
      );
    }, this.#night.msUntilNext() + NIGHT_TIMER_MARGIN_MS);
    this.#nightTimer.unref?.();
  }

  // Report existing work in the first response. The checks before and after preparation
  // still decide whether it is safe to restart.
  #newSchedule(member: RequestedUpdateMember | null, request: UpdateRestartRequest): Schedule {
    const timed = request === "timed";
    const mode = timed ? "when-idle" : request;
    const schedule: Schedule = {
      memberId: member?.id ?? null,
      requestedBy: member?.name ?? null,
      mode,
      waitingFor: [],
      timed,
    };
    if (mode === "when-idle") schedule.waitingFor = this.#blockers(schedule);
    if (this.#holdsForRecentInstall(schedule))
      this.#log("This restart waits: the last update was installed less than 3 hours ago.");
    return schedule;
  }

  #scheduleAttempt(delayMs: number): void {
    this.#clearTimer();
    if (this.#preparing) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void runCauseEffect(this.#attemptEffect());
    }, delayMs);
    this.#timer.unref?.();
  }

  readonly #attemptEffect = Effect.fn("RequestedUpdate.attempt")(function* (this: RequestedUpdate) {
    const schedule = this.#schedule;
    if (!schedule || this.#updater.getStatus().phase !== "ready") return;
    if (!this.#holdIfBusy(schedule)) return;
    if (this.#updater.prepareInstall) {
      // The server keeps serving while the host copies its data. Members hear of a restart only after.
      this.#log("Preparing the backup copy while the server serves.");
      this.#preparing = true;
      // The copy can take minutes. Clients show it as what the restart waits for, not as "in a moment".
      this.#setWaitingFor(schedule, [BACKUP_REASON]);
      const prepared = yield* this.#updater.prepareInstall().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#preparing = false;
          }),
        ),
      );
      this.#log(`The backup copy is ${prepared}.`);
      this.#setWaitingFor(schedule, []);
      // A second request can replace this one. Do not let two attempts share the host's request file.
      if (this.#updater.getStatus().phase !== "ready") return;
      if (this.#schedule !== schedule) {
        if (this.#schedule) this.#scheduleAttempt(this.#graceMs);
        return;
      }
      if (prepared === "failed") {
        // The path unit may be down. Shutting down now would leave nobody to restart the server.
        this.#installError = "install_failed";
        this.#declinedVersion = this.#updater.getStatus().availableVersion;
        this.#clear();
        return;
      }
    }
    this.#setWaitingFor(schedule, []);
    if (this.#updater.refreshReadyVersion) yield* this.#updater.refreshReadyVersion();
    // The last host read can also race a cancellation or new work.
    if (this.#schedule !== schedule || this.#updater.getStatus().phase !== "ready" || !this.#holdIfBusy(schedule))
      return;
    this.#log(`Restarting to install the update that ${describe(schedule)} asked for.`);
    this.#announceState("restarting");
    this.#installing = true;
    yield* installWithResumeMark(this.#updater, this.#resumeAgentsAfterRestart)
      .pipe(Effect.mapError(({ cause }) => new RemoteWorkflowError({ cause })))
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            const error = failure.cause;
            // A refusal before teardown (another macOS session runs Pokebots) leaves the update ready.
            this.#log(`The requested update restart failed: ${error instanceof Error ? error.message : String(error)}`);
            if (this.#schedule === schedule) {
              this.#installError = "install_failed";
              // Without this, the next status would schedule the same failing install again.
              if (schedule.memberId === null) this.#declinedVersion = this.#updater.getStatus().availableVersion;
              this.#clear();
            }
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            // The updater is `installing` from the end of its checks, so the latch can end here.
            this.#installing = false;
          }),
        ),
      );
  });

  #blockers(schedule: Schedule): string[] {
    const readiness = this.#describeReadiness();
    if (schedule.timed) return manualRestartBlockers(readiness);
    const { safeToRestart, reasons } = readiness;
    // A member who asks for the restart is a client too, so only the automatic one waits for clients.
    const clientUse = schedule.memberId === null && this.#clientInUse?.() === true;
    const recent = this.#holdsForRecentInstall(schedule);
    if (safeToRestart && !clientUse && !recent) return [];
    const blockers = new Set(reasons);
    if (clientUse) blockers.add("client-use");
    // `host-update-v1` is frozen and has no reason for the spacing.
    if (recent || (!safeToRestart && blockers.size === 0)) blockers.add("other");
    return [...blockers];
  }

  /**
   * The automatic install and a `when-idle` request wait after an install. A person who asked for the
   * restart now (`now` or `timed`) does not.
   */
  #holdsForRecentInstall(schedule: Schedule): boolean {
    if (schedule.mode !== "when-idle" || schedule.timed) return false;
    if (this.#lastInstalledAt === null) return false;
    const age = Date.now() - this.#lastInstalledAt;
    // A negative age is a clock that moved back. It must not hold the restart for more than the spacing.
    return Math.abs(age) < MIN_INSTALL_SPACING_MS;
  }

  /** Publishes what `schedule` waits for when it changed. */
  #setWaitingFor(schedule: Schedule, waitingFor: string[]): void {
    if (waitingFor.join() === schedule.waitingFor.join()) return;
    schedule.waitingFor = waitingFor;
    this.#publish();
  }

  #holdIfBusy(schedule: Schedule): boolean {
    if (schedule.mode !== "when-idle") return true;
    if (this.#nightOnly && schedule.memberId === null && this.#waitsForNight()) {
      this.#log("The night ended before the server was idle. The automatic install waits for the next night.");
      this.#clear();
      this.#waitForNight();
      return false;
    }
    const waitingFor = this.#blockers(schedule);
    if (waitingFor.length === 0) return true;
    this.#setWaitingFor(schedule, waitingFor);
    this.#scheduleAttempt(this.#pollMs);
    return false;
  }

  #installsAutomatically(): boolean {
    return this.#autoInstall || this.#clientInUse !== null;
  }

  #installsByItself(): boolean {
    return this.#installsAutomatically() || this.#required;
  }

  #restarting(): boolean {
    return this.#installing || this.#updater.getStatus().phase === "installing";
  }

  #clear(): void {
    this.#clearTimer();
    this.#schedule = null;
    this.#publish();
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** Members hear each change once. A schedule made before the check names its version later. */
  #announceState(state: HostRestartState): void {
    const version = state === "none" ? null : this.#updater.getStatus().availableVersion;
    if (state === this.#announced.state && version === this.#announced.version) return;
    this.#announced = { state, version };
    this.#announce(state, version);
  }

  #publish(): void {
    const schedule = this.#schedule;
    this.#announceState(schedule ? "waiting" : "none");
    this.#publishing = true;
    try {
      this.#updater.setScheduledRestart(
        schedule
          ? { requestedBy: schedule.requestedBy, mode: schedule.mode, waitingFor: [...schedule.waitingFor] }
          : null,
      );
    } finally {
      this.#publishing = false;
    }
  }
}

/** The log names a member by id only. */
function describe(schedule: Schedule): string {
  return schedule.memberId === null ? "the automatic install" : `member ${schedule.memberId}`;
}

function canDownload(status: UpdateStatus): boolean {
  if (status.phase === "available") return true;
  return status.phase === "error" && status.errorCode === "download_failed" && status.availableVersion !== null;
}

function refusalMessage(reason: RequestedUpdateRefusalReason): string {
  if (reason === "disabled") return sourceText("error.update.remoteDisabled");
  if (reason === "managed") return sourceText("error.update.managedByHost");
  if (reason === "unsupported") return sourceText("error.update.unsupported");
  return sourceText("error.update.restartStarted");
}
