// The Shiply operations of this host, for the member key that the caller takes from its session.
// It merges the devices of Shiply with the devices of the Device pane, and keeps the paid requests
// that wait for a person. Every operation uses the link of that member only.

import { createHash, randomUUID } from "node:crypto";
import {
  SHIPLY_MAX_FRAME_BASE64,
  SHIPLY_MAX_REPLAY_BYTES,
  SHIPLY_MAX_SESSIONS,
  SHIPLY_REPLAY_CHUNK_BYTES,
  type ShiplyApproval,
  type ShiplyApproveInput,
  type ShiplyControlInput,
  type ShiplyControlResult,
  type ShiplyDevice,
  type ShiplyDeviceList,
  type ShiplyFrameInput,
  type ShiplyFrameResult,
  type ShiplyInputAction,
  type ShiplyReplayChunk,
  type ShiplyReplayInput,
  type ShiplyRequest,
  type ShiplyRoute,
  type ShiplyRouteInput,
  type ShiplySession,
  type ShiplySessionList,
  type ShiplySessionRef,
  type ShiplySessionsInput,
  type ShiplyStartInput,
  type ShiplyStartResult,
  type ShiplyStatus,
  type ShiplyStopResult,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { registerSecretValues } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentDeviceAction, AgentDeviceOrigin } from "../backend/agent-devices/device-host";
import type { DeviceSource } from "./device-service";
import { type ShiplyAccounts, toShiplyFailed } from "./shiply-accounts";
import { includedShiplyFailure, parseJson, type ShiplyFailed, shiplyFailure } from "./shiply-api";
import {
  badAnswer,
  hostDeviceId,
  list,
  record,
  type ShiplyRecord,
  sessionDevice,
  shiplyApproval,
  shiplyConnections,
  shiplyDevices,
  shiplyIncludedUsage,
  shiplyPolicy,
  shiplyRoute,
  shiplySession,
  words,
} from "./shiply-mapping";

const REQUEST_TTL_MS = 30 * 60_000;
const MAX_REQUESTS = 100;
// This prefix only selects a credential for a saved chat card. Shiply always checks its owner.
const INCLUDED_TASK = "included:";
function upstreamTask(task: string) {
  return task.startsWith(INCLUDED_TASK) ? task.slice(INCLUDED_TASK.length) : task;
}
const FRAME_WIDTHS = [900, 600, 400];

interface PendingRequest {
  member: string;
  input: ShiplyStartInput;
  quoteId: string;
  shiplyDeviceId: string;
  value: ShiplyRequest;
  origin: AgentDeviceOrigin | null;
}

export interface ShiplyServiceOptions {
  accounts: ShiplyAccounts;
  /** The Device pane devices of this computer. */
  devices: DeviceSource | null;
  /** True when this computer can offer its simulators. */
  offerSupported: boolean;
  owner: () => string;
  /** True while Shiply accepts the polls of the host bridge. */
  offerConnected?: () => boolean;
  frameSize: (bytes: Uint8Array) => { width: number; height: number };
  /** Makes a picture that is too large for a client smaller. */
  shrinkFrame?: ((bytes: Uint8Array, maxWidth: number) => Uint8Array) | undefined;
  now?: () => number;
}

export class ShiplyService {
  readonly #options: ShiplyServiceOptions;
  readonly #requests = new Map<string, PendingRequest>();
  readonly #sizes = new Map<string, { width: number; height: number }>();
  readonly #replays = new Map<string, { id: string; mime: string }>();
  readonly #changed = new Set<(member: string) => void>();
  readonly #used = new Set<(member: string) => void>();
  readonly #sessionSeen = new Set<(member: string, session: ShiplySession) => void>();
  readonly #approved = new Set<(origin: AgentDeviceOrigin, session: ShiplySession, member: string) => void>();

  constructor(options: ShiplyServiceOptions) {
    this.#options = options;
    options.accounts.onChanged((member) => this.notify(member));
  }

  get accounts(): ShiplyAccounts {
    return this.#options.accounts;
  }

  get #hostId(): string {
    return this.accounts.store.hostId;
  }

  onChanged(listener: (member: string) => void): () => void {
    this.#changed.add(listener);
    return () => this.#changed.delete(listener);
  }

  /** A client or an agent of the member reads or uses devices, so live updates are worth it. */
  onUsed(listener: (member: string) => void): void {
    this.#used.add(listener);
  }

  onSessionSeen(listener: (member: string, session: ShiplySession) => void): void {
    this.#sessionSeen.add(listener);
  }

  /** A person approved the paid device that an agent asked for, and it started. */
  onApproved(listener: (origin: AgentDeviceOrigin, session: ShiplySession, member: string) => void): void {
    this.#approved.add(listener);
  }

  notify(member: string): void {
    for (const listener of this.#changed) listener(member);
  }

  status(member: string, options: { owner: boolean }): ShiplyStatus {
    return {
      ...this.accounts.status(member),
      ...(this.accounts.included(member) ? { included: true } : {}),
      hostOffer: options.owner
        ? {
            supported: this.#options.offerSupported,
            enabled: this.accounts.linked(member) && this.accounts.store.hostOffer(member),
            connected: member === this.#options.owner() && (this.#options.offerConnected?.() ?? false),
          }
        : null,
    };
  }

  linkStart(member: string, options: { owner: boolean }): Effect.Effect<ShiplyStatus, ShiplyFailed> {
    return this.accounts
      .linkStart(member, { host: options.owner && this.#options.offerSupported })
      .pipe(Effect.map(() => this.status(member, options)));
  }

  linkCancel(member: string, options: { owner: boolean }): Effect.Effect<ShiplyStatus> {
    return this.accounts.linkCancel(member).pipe(Effect.map(() => this.status(member, options)));
  }

  unlink(member: string, options: { owner: boolean }): Effect.Effect<ShiplyStatus, ShiplyFailed> {
    return this.accounts.unlink(member).pipe(
      Effect.map(() => {
        this.#forget(member);
        return this.status(member, options);
      }),
    );
  }

  /** "Offer this computer's devices". Only the owner of the host changes it. */
  setHostOffer(member: string, enabled: boolean, options: { owner: boolean }) {
    return this.#effect(async (): Promise<ShiplyStatus> => {
      if (!options.owner) throw shiplyFailure("OWNER_ONLY", sourceText("error.shiply.ownerOnly"), 403);
      if (enabled && !this.#options.offerSupported)
        throw shiplyFailure("UNSUPPORTED", sourceText("error.shiply.offerUnsupported"), 400);
      if (enabled && !this.accounts.hasHostScope(member))
        throw shiplyFailure("NOT_LINKED", sourceText("error.shiply.notLinked"), 409);
      await Effect.runPromise(this.accounts.store.setHostOffer(member, enabled));
      this.notify(member);
      return this.status(member, options);
    });
  }

  devices(member: string) {
    return this.#effect(async (): Promise<ShiplyDeviceList> => {
      this.#use(member);
      let remote: ShiplyDeviceList = { devices: [], connections: [], policy: null };
      const included = this.accounts.included(member);
      if (this.accounts.canUse(member)) {
        try {
          const answer = await this.#operation(member, "device_list", {});
          remote = {
            devices: shiplyDevices(this.#hostId, answer.devices),
            connections: shiplyConnections(answer.connections),
            policy: shiplyPolicy(answer.policy),
            ...(included ? shiplyIncludedUsage(answer.usage) : {}),
          };
        } catch (error) {
          // The devices of this computer stay. The status says why the others are gone.
          const failure = toShiplyFailed(error);
          if (failure.code === "BAD_ANSWER" || failure.code === "INTERNAL") throw failure;
          if (included) remote = { ...remote, includedIssue: failure.message };
        }
      }
      return {
        ...remote,
        devices: member === this.#options.owner() ? await this.#merged(remote.devices) : remote.devices,
      };
    });
  }

  route(member: string, input: ShiplyRouteInput) {
    return this.#effect(async (): Promise<ShiplyRoute> => {
      this.#use(member);
      const included = this.accounts.included(member);
      const route = shiplyRoute(this.#hostId, await this.#operation(member, "device_route", this.#goal(input)));
      if (included && route.approval)
        throw shiplyFailure("INCLUDED_UNAVAILABLE", sourceText("error.shiply.includedUnavailable"), 409);
      return route;
    });
  }

  start(member: string, input: ShiplyStartInput, origin: AgentDeviceOrigin | null = null) {
    return this.#effect(async (): Promise<ShiplyStartResult> => {
      this.#use(member);
      if (
        input.device?.startsWith("local:") &&
        (member !== this.#options.owner() || !this.accounts.store.hostOffer(member))
      )
        return { state: "unavailable", reason: sourceText("error.shiply.offerOff"), action: null };
      const known = this.#requestByKey(member, input.key);
      if (known?.value.state === "started" && known.value.session) {
        const session = await this.#session(member, known.value.session);
        return { state: "ready", session, reason: session.reason };
      }
      const included = this.accounts.included(member);
      try {
        const answer = await this.#operation(member, "device_start", {
          ...this.#goal(input),
          key: input.key,
        });
        if (included && answer.state === "approval_required")
          throw shiplyFailure("INCLUDED_UNAVAILABLE", sourceText("error.shiply.includedUnavailable"), 409);
        const result = this.#startResult(member, input, origin, answer);
        return included ? { ...result, ...shiplyIncludedUsage(answer.usage) } : result;
      } catch (error) {
        const failure = toShiplyFailed(error);
        if (!included || !includedShiplyFailure(failure.code)) throw failure;
        return {
          state: "unavailable",
          reason: failure.message,
          code: failure.code,
          action: null,
          ...shiplyIncludedUsage(failure.usage),
        };
      }
    });
  }

  /** A person approves the highest cost that they saw. The approval token stays in this process. */
  approve(member: string, input: ShiplyApproveInput) {
    return this.#effect(async (): Promise<ShiplyStartResult> => {
      const pending = this.#ownRequest(member, input.requestId);
      if (pending.value.state === "started" && pending.value.session) {
        const session = await this.#session(member, pending.value.session);
        return { state: "ready", session, reason: session.reason };
      }
      if (pending.value.state !== "pending")
        throw shiplyFailure("REQUEST_ENDED", sourceText("error.shiply.requestEnded"), 409);
      if (input.maxCents !== pending.value.approval.maxCents)
        throw shiplyFailure("COST_CHANGED", sourceText("error.shiply.costChanged"), 409);
      this.#setRequest(pending, { state: "starting" });
      try {
        const answer = await this.#post(member, "/api/v1/spend/approve", {
          goal: pending.input.goal,
          device: pending.shiplyDeviceId,
          minutes: pending.value.approval.minutes,
          quoteId: pending.quoteId,
          maxCents: pending.value.approval.maxCents,
        });
        const approval = answer.approval;
        if (typeof approval !== "string" || !approval) throw badAnswer();
        registerSecretValues([approval]);
        const started = await this.#operation(member, "device_start", {
          ...this.#goal(pending.input),
          key: pending.input.key,
          approval,
        });
        if (started.state === "ready") {
          const session = shiplySession(this.#hostId, started.session);
          this.#setRequest(pending, { state: "started", session: { task: session.task, lease: session.lease } });
          this.#seen(member, session);
          if (pending.origin) for (const listener of this.#approved) listener(pending.origin, session, member);
          return { state: "ready", session, reason: words(started.reason) };
        }
        this.#setRequest(pending, { state: "failed" });
        return this.#startResult(member, pending.input, pending.origin, started);
      } catch (error) {
        // The same key never books twice, so the person can press Approve again.
        if (this.#requestState(pending) === "starting") this.#setRequest(pending, { state: "pending" });
        throw error;
      }
    });
  }

  request(member: string, requestId: string) {
    return this.#effect(async (): Promise<ShiplyRequest> => this.#ownRequest(member, requestId).value);
  }

  sessions(member: string, input: ShiplySessionsInput = {}) {
    return this.#effect(async (): Promise<ShiplySessionList> => {
      this.#use(member);
      this.#prune();
      const requests = [...this.#requests.values()]
        .filter((pending) => pending.member === member && pending.value.state === "pending")
        .map((pending) => pending.value)
        .slice(0, SHIPLY_MAX_SESSIONS);
      if (!this.accounts.canUse(member)) return { sessions: [], requests };
      const answer = await this.#operation(member, "session_list", { limit: input.limit ?? 30 });
      const sessions = list(answer.sessions)
        .slice(0, SHIPLY_MAX_SESSIONS)
        .map((item) => shiplySession(this.#hostId, item));
      for (const session of sessions) this.#seen(member, session);
      return { sessions, requests };
    });
  }

  session(member: string, ref: ShiplySessionRef) {
    return this.#effect(async () => {
      this.#use(member);
      return this.#session(member, ref);
    });
  }

  frame(member: string, input: ShiplyFrameInput) {
    return this.#effect(async (): Promise<ShiplyFrameResult> => {
      this.#use(member);
      const response = await this.#upstreamFrame(member, input, input.etag);
      if (response.bytes.length) this.#rememberSize(member, input, response.bytes);
      if (response.status === 304) return { frame: null, unchanged: true };
      if (response.status === 204 || response.bytes.length === 0) return { frame: null, unchanged: false };
      const etag =
        response.headers.get("etag")?.slice(0, 200) ?? createHash("sha256").update(response.bytes).digest("base64url");
      if (etag === input.etag) return { frame: null, unchanged: true };
      let bytes: Uint8Array = response.bytes;
      for (const width of FRAME_WIDTHS) {
        if (base64Length(bytes) <= SHIPLY_MAX_FRAME_BASE64 || !this.#options.shrinkFrame) break;
        bytes = this.#options.shrinkFrame(response.bytes, width);
      }
      if (base64Length(bytes) > SHIPLY_MAX_FRAME_BASE64) return { frame: null, unchanged: false };
      const png = bytes[0] === 0x89 && bytes[1] === 0x50;
      return {
        frame: { mime: png ? "image/png" : "image/jpeg", data: Buffer.from(bytes).toString("base64"), etag },
        unchanged: false,
      };
    });
  }

  control(member: string, input: ShiplyControlInput) {
    return this.#effect(async (): Promise<ShiplyControlResult> => {
      this.#use(member);
      const body =
        input.op === "input" ? { ...input, action: await this.#pixelAction(member, input, input.action) } : input;
      const answer = await this.#post(member, "/api/v1/session/control", body);
      if (input.op === "take" || input.op === "resume") this.notify(member);
      const holder = answer.control;
      if (holder === "agent" || holder === "you" || holder === "person") return { control: holder };
      throw badAnswer();
    });
  }

  stopSession(member: string, ref: ShiplySessionRef) {
    return this.#effect(async (): Promise<ShiplyStopResult> => {
      this.#use(member);
      await this.#operation(member, "device_release", { task: ref.task, lease: ref.lease });
      const session = await this.#session(member, ref);
      this.notify(member);
      return { session };
    });
  }

  /** One action of an agent on its device. Shiply refuses it while a person has control. */
  act(member: string, ref: ShiplySessionRef, action: AgentDeviceAction) {
    return this.#effect(async () => {
      this.#use(member);
      return this.#operation(member, "device_act", { task: ref.task, lease: ref.lease, action });
    });
  }

  /** The next stage of a plan, after the agent saw the result of this one. */
  next(member: string, input: { task: string; key: string; outcome: "passed" | "app_defect" | "infrastructure" }) {
    return this.#effect(async () => {
      this.#use(member);
      const answer = await this.#operation(member, "device_next", input);
      this.notify(member);
      return {
        answer,
        session:
          typeof answer.session === "object" && answer.session ? shiplySession(this.#hostId, answer.session) : null,
      };
    });
  }

  replay(member: string, input: ShiplyReplayInput) {
    return this.#effect(async (): Promise<ShiplyReplayChunk> => {
      this.#use(member);
      const cacheKey = `${member}\n${input.task}\n${input.lease}`;
      let replay = this.#replays.get(cacheKey);
      if (!replay) {
        const session = await this.#session(member, input);
        if (session.replay.state !== "ready" || !session.replay.id)
          throw shiplyFailure("REPLAY_NOT_READY", sourceText("error.shiply.replayNotReady"), 409);
        replay = { id: session.replay.id, mime: session.replay.mime ?? "video/mp4" };
        this.#replays.set(cacheKey, replay);
        if (this.#replays.size > 50) this.#replays.delete(this.#replays.keys().next().value ?? "");
      }
      const response = await this.accounts.call(
        member,
        {
          method: "GET",
          path: `/api/v1/replays/${encodeURIComponent(replay.id)}`,
          headers: { range: `bytes=${input.offset}-${input.offset + SHIPLY_REPLAY_CHUNK_BYTES - 1}` },
          maxBytes: SHIPLY_MAX_REPLAY_BYTES,
          timeoutMs: 120_000,
        },
        input.task.startsWith(INCLUDED_TASK),
      );
      const partial = response.status === 206;
      const data = partial
        ? response.bytes.subarray(0, SHIPLY_REPLAY_CHUNK_BYTES)
        : response.bytes.subarray(input.offset, input.offset + SHIPLY_REPLAY_CHUNK_BYTES);
      const total = Number(/\/(\d+)$/u.exec(response.headers.get("content-range") ?? "")?.[1]);
      const size = partial ? total : response.bytes.length;
      if (!Number.isSafeInteger(size) || size > SHIPLY_MAX_REPLAY_BYTES) throw badAnswer();
      return {
        mime: replay.mime,
        size,
        offset: input.offset,
        data: data.toString("base64"),
        done: input.offset + data.length >= size || data.length === 0,
      };
    });
  }

  #upstreamFrame(member: string, ref: ShiplySessionRef, etag?: string) {
    return this.accounts.call(
      member,
      {
        method: "GET",
        path: `/api/v1/session/frame?${query(ref)}`,
        maxBytes: 8 * 1024 * 1024,
        ...(etag ? { headers: { "if-none-match": etag } } : {}),
      },
      ref.task.startsWith(INCLUDED_TASK),
    );
  }

  #rememberSize(member: string, ref: ShiplySessionRef, bytes: Uint8Array) {
    const size = this.#options.frameSize(bytes);
    if (!size.width || !size.height) return null;
    this.#sizes.set(JSON.stringify([member, ref.task, ref.lease]), size);
    if (this.#sizes.size > 50) this.#sizes.delete(this.#sizes.keys().next().value ?? "");
    return size;
  }

  async #pixelAction(member: string, ref: ShiplySessionRef, action: ShiplyInputAction) {
    if (action.type === "type" || action.type === "press-key") return action;
    const size =
      this.#sizes.get(JSON.stringify([member, ref.task, ref.lease])) ??
      this.#rememberSize(member, ref, (await this.#upstreamFrame(member, ref)).bytes);
    if (!size) throw shiplyFailure("FRAME_NOT_READY", sourceText("error.shiply.unavailable"), 409);
    const point = (fraction: number, length: number) => Math.round(fraction * (length - 1));
    const position = { x: point(action.x, size.width), y: point(action.y, size.height) };
    return action.type === "drag"
      ? { ...action, ...position, endX: point(action.endX, size.width), endY: point(action.endY, size.height) }
      : { ...action, ...position };
  }

  #startResult(
    member: string,
    input: ShiplyStartInput,
    origin: AgentDeviceOrigin | null,
    answer: ShiplyRecord,
  ): ShiplyStartResult {
    if (answer.state === "ready") {
      const session = shiplySession(this.#hostId, answer.session);
      this.#seen(member, session);
      this.notify(member);
      return { state: "ready", session, reason: words(answer.reason) };
    }
    if (answer.state === "approval_required") {
      const choice = record(answer.choice);
      const approval: ShiplyApproval | null = shiplyApproval(answer.approval);
      if (!approval || typeof choice.quoteId !== "string" || typeof choice.id !== "string") throw badAnswer();
      this.#prune();
      const previous = this.#requestByKey(member, input.key);
      const same = previous?.value.state === "pending" && previous.value.approval.maxCents === approval.maxCents;
      const value: ShiplyRequest = {
        requestId: same && previous ? previous.value.requestId : randomUUID(),
        goal: input.goal,
        reason: words(answer.reason),
        device: sessionDevice(this.#hostId, choice),
        approval,
        state: "pending",
        session: null,
        createdAt: this.#now(),
      };
      if (previous && !same) this.#requests.delete(previous.value.requestId);
      this.#requests.set(value.requestId, {
        member,
        input,
        quoteId: choice.quoteId,
        shiplyDeviceId: choice.id,
        value,
        origin: origin ?? previous?.origin ?? null,
      });
      this.notify(member);
      return { state: "approval_required", request: value };
    }
    if (answer.state === "unavailable")
      return {
        state: "unavailable",
        reason: words(answer.reason),
        ...(answer.code === "INCLUDED_UNSUPPORTED" || answer.code === "INCLUDED_UNAVAILABLE"
          ? { code: answer.code }
          : {}),
        action:
          typeof answer.action === "string"
            ? words(answer.action)
            : answer.action
              ? words(record(answer.action).message) || null
              : null,
      };
    throw badAnswer();
  }

  /** The goal fields of a request to Shiply, with the Shiply id of the device. */
  #goal(input: ShiplyRouteInput) {
    const { goal, platform, device, minutes } = input;
    return {
      goal,
      ...(platform ? { platform } : {}),
      ...(minutes ? { minutes } : {}),
      ...(device
        ? { device: device.startsWith("local:") ? hostDeviceId(this.#hostId, device.slice("local:".length)) : device }
        : {}),
    };
  }

  /** The devices of this computer come first. One that Shiply also lists appears once, as local. */
  async #merged(remote: ShiplyDevice[]): Promise<ShiplyDevice[]> {
    const source = this.#options.devices;
    const own = source?.available ? await Effect.runPromise(source.list().pipe(Effect.orElseSucceed(() => []))) : [];
    const byId = new Map(remote.map((device) => [device.id, device]));
    const local = own
      .filter((device) => device.source === "simulator")
      .map((device): ShiplyDevice => {
        const id = `local:${device.id}`;
        const offered = byId.get(id);
        byId.delete(id);
        if (offered) return { ...offered, name: device.name };
        return {
          id,
          shiplyId: null,
          name: device.name,
          where: "local",
          computer: null,
          os: device.platform,
          kind: "simulator",
          model: device.simulatorModel ?? null,
          browser: null,
          provider: null,
          availability: "available",
          note: null,
          free: true,
          estimatedCents: 0,
          maxCents: 0,
          capabilities: ["screen", "tap", "input"],
        };
      });
    return [...local, ...byId.values()];
  }

  async #session(member: string, ref: ShiplySessionRef): Promise<ShiplySession> {
    const answer = await this.#operation(member, "session_get", { task: ref.task, lease: ref.lease });
    const session = shiplySession(this.#hostId, answer.session ?? answer);
    this.#seen(member, session);
    return session;
  }

  #operation(member: string, name: string, body: ShiplyRecord): Promise<ShiplyRecord> {
    return this.#post(member, `/api/v1/${name}`, body);
  }

  async #post(member: string, path: string, body: ShiplyRecord): Promise<ShiplyRecord> {
    const task = typeof body.task === "string" ? body.task : null;
    const existingIncluded = task?.startsWith(INCLUDED_TASK) ?? false;
    const included = existingIncluded || (!task && this.accounts.included(member));
    const response = await this.accounts.call(
      member,
      {
        method: "POST",
        path,
        json: task ? { ...body, task: upstreamTask(task) } : body,
        // A start can wait for a provider.
        timeoutMs: path.endsWith("device_start") || path.endsWith("device_next") ? 240_000 : 90_000,
        maxBytes: 8 * 1024 * 1024,
      },
      existingIncluded,
    );
    const answer = parseJson(response);
    if (included) {
      const tag = (item: unknown) => {
        if (typeof item === "object" && item && "task" in item && typeof item.task === "string")
          item.task = INCLUDED_TASK + item.task;
      };
      tag(answer);
      tag(answer.session);
      if (Array.isArray(answer.sessions)) for (const session of answer.sessions) tag(session);
    }
    return answer;
  }

  #ownRequest(member: string, requestId: string): PendingRequest {
    this.#prune();
    const pending = this.#requests.get(requestId);
    if (!pending || pending.member !== member)
      throw shiplyFailure("REQUEST_NOT_FOUND", sourceText("error.shiply.requestNotFound"), 404);
    return pending;
  }

  #requestByKey(member: string, key: string): PendingRequest | undefined {
    return [...this.#requests.values()].find((pending) => pending.member === member && pending.input.key === key);
  }

  /** Read through a method, because the compiler does not see that an `await` changed it. */
  #requestState(pending: PendingRequest): ShiplyRequest["state"] {
    return pending.value.state;
  }

  #setRequest(pending: PendingRequest, change: Partial<ShiplyRequest>): void {
    pending.value = { ...pending.value, ...change };
    this.notify(pending.member);
  }

  #prune(): void {
    const oldest = this.#now() - REQUEST_TTL_MS;
    for (const [requestId, pending] of this.#requests)
      if (pending.value.createdAt < oldest || this.#requests.size > MAX_REQUESTS) this.#requests.delete(requestId);
  }

  #forget(member: string): void {
    for (const [requestId, pending] of this.#requests) if (pending.member === member) this.#requests.delete(requestId);
    for (const key of this.#replays.keys()) if (key.startsWith(`${member}\n`)) this.#replays.delete(key);
  }

  #use(member: string): void {
    for (const listener of this.#used) listener(member);
  }

  #seen(member: string, session: ShiplySession): void {
    for (const listener of this.#sessionSeen) listener(member, session);
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #effect<A>(run: () => Promise<A>): Effect.Effect<A, ShiplyFailed> {
    return Effect.tryPromise({ try: run, catch: toShiplyFailed });
  }
}

function query(ref: ShiplySessionRef): string {
  return new URLSearchParams({ task: upstreamTask(ref.task), lease: ref.lease }).toString();
}

function base64Length(bytes: Uint8Array): number {
  return Math.ceil(bytes.length / 3) * 4;
}
