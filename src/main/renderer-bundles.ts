/**
 * Signed UI updates without a restart. The app asks for a signed manifest of the newest commit on
 * `main`, downloads the changed UI files, and reloads the app windows at a moment when the reload
 * loses nothing. When the new UI does not start, the app goes back to the UI that ran before.
 * The main process, the preload scripts and the hidden WebRTC window stay as they are.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Logger } from "@pokebots/logging";
import { toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import { z } from "zod";
import { MANIFEST_LIMITS, refusalReason, verifyManifest } from "./renderer-bundle-manifest";
import {
  attempt,
  createRendererBundleStore,
  type RendererBundle,
  type RendererBundleState,
  RendererUpdateFailure,
  toBundle,
} from "./renderer-bundle-store";

const UPDATE_BASE_URL = "https://updates.pokebots.xyz";
const FIRST_CHECK_MS = 30_000;
const CHECK_EVERY_MS = 5 * 60_000;
const SAFE_MOMENT_EVERY_MS = 5_000;
const START_LIMIT_MS = 20_000;
const START_POLL_MS = 250;
const PAGE_ANSWER_MS = 2_000;
const MANIFEST_TIMEOUT_MS = 20_000;
const FILE_TIMEOUT_MS = 120_000;
/** The hidden WebRTC window must run the code of the app that started it. */
const ALWAYS_EMBEDDED = new Set(["team-webrtc.html"]);

/** What a page answers: see `src/renderer/src/reload-safety.ts`. */
const BLOCKERS_SCRIPT = "window.pokebotsReload?.blockers() ?? ['not-started']";
const STARTED_SCRIPT = "window.pokebotsReload ? performance.timeOrigin : 0";

export interface RendererUpdateSettings {
  baseUrl: string;
  publicKeys: readonly string[];
  ipcContractVersion: string;
  /** `git rev-list --count` of the commit of this build. */
  sequence: number;
  firstCheckMs: number;
  checkEveryMs: number;
}

/** The settings of this build, or null when it must not update its UI. */
export function rendererUpdateSettings(input: {
  isPackaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
  publicKeys: readonly string[];
  commit: string | undefined;
  sequence: string | undefined;
  ipcContractVersion: string | undefined;
}): RendererUpdateSettings | null {
  const { env, isPackaged } = input;
  const sequence = Number(input.sequence);
  const ipcContractVersion = input.ipcContractVersion ?? "";
  if (!input.commit || !Number.isSafeInteger(sequence) || sequence < 1 || !ipcContractVersion) return null;
  // Only a test of a build from source may name another server and key.
  const testUrl = isPackaged ? undefined : env.POKEBOTS_UPDATE_TEST_URL;
  if (!isPackaged && !testUrl) return null;
  const publicKeys = testUrl ? [env.POKEBOTS_UPDATE_TEST_PUBLIC_KEY ?? ""] : input.publicKeys;
  if (publicKeys.length === 0) return null;
  const testCheckMs = testUrl ? Number(env.POKEBOTS_UPDATE_TEST_CHECK_MS) : 0;
  return {
    baseUrl: testUrl ?? UPDATE_BASE_URL,
    publicKeys,
    ipcContractVersion,
    sequence,
    firstCheckMs: testCheckMs || FIRST_CHECK_MS,
    checkEveryMs: testCheckMs || CHECK_EVERY_MS,
  };
}

/** The part of a `WebContents` that activation needs. */
export interface ReloadablePage {
  isDestroyed(): boolean;
  isLoading(): boolean;
  isCrashed(): boolean;
  reloadIgnoringCache(): void;
  forcefullyCrashRenderer(): void;
  executeJavaScript(code: string): Promise<unknown>;
  on(event: "render-process-gone", listener: () => void): void;
  off(event: "render-process-gone", listener: () => void): void;
}

export interface RendererBundlesOptions {
  /** `<userData>/renderer-bundles` */
  directory: string;
  embeddedRoot: string;
  /** Null: serve the embedded UI only. */
  settings: RendererUpdateSettings | null;
  /** The pages of the app windows. */
  appPages: () => ReloadablePage[];
  logger: Pick<Logger, "info" | "warn">;
  /** After each change of the saved state: the commits that did not start. */
  onFailedCommits?: (commits: readonly string[]) => void;
}

export function createRendererBundles(options: RendererBundlesOptions) {
  const { directory, embeddedRoot, settings, appPages, logger, onFailedCommits } = options;
  const store = createRendererBundleStore(directory, embeddedRoot);
  let state: RendererBundleState = {
    highestSequence: 0,
    active: null,
    previous: null,
    pending: null,
    activating: null,
    bad: [],
  };
  let active: RendererBundle | null = null;
  let pending: RendererBundle | null = null;
  /** Bundles that were active in this process, newest first: an open page still finds its lazy chunks. */
  let earlier: RendererBundle[] = [];
  let etag: string | null = null;
  let stopped = false;
  // A download and an activation do not run together: the activation deletes unused files.
  let checking = false;
  let confirming = false;
  let lastCheckFailure = "";
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let activationTimer: ReturnType<typeof setTimeout> | undefined;

  const save = async () => {
    await store.writeState(state);
    onFailedCommits?.(state.bad);
  };

  /** The answer of the page, or null when it gives none in time or one of the wrong shape. */
  async function answer<T>(page: ReloadablePage, script: string, shape: z.ZodType<T>): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), PAGE_ANSWER_MS);
    });
    try {
      const value = await Promise.race([page.executeJavaScript(script).catch(() => null), late]);
      return shape.safeParse(value).data ?? null;
    } finally {
      clearTimeout(timer);
    }
  }

  const livePages = () => appPages().filter((page) => !page.isDestroyed());

  async function reloadBlockers(): Promise<string[]> {
    const lists = await Promise.all(
      livePages().map(async (page) => {
        return (await answer(page, BLOCKERS_SCRIPT, z.array(z.string()))) ?? ["no-answer"];
      }),
    );
    return lists.flat();
  }

  function reload(): void {
    for (const page of livePages()) page.reloadIgnoringCache();
  }

  /** The pages that run each bundle still find it until the process ends. */
  function retire(bundle: RendererBundle | null): void {
    if (bundle) earlier = [bundle, ...earlier.filter((other) => other.commit !== bundle.commit)];
  }

  /** A file of a bundle changed on disk: use the embedded UI, and do not take that bundle again. */
  async function distrust(bundle: RendererBundle): Promise<void> {
    logger.warn(`A file of UI update ${bundle.commit.slice(0, 7)} changed on disk. The app uses its own UI.`);
    const wasActive = active?.commit === bundle.commit;
    active = null;
    earlier = [];
    state = {
      ...state,
      active: null,
      previous: null,
      activating: null,
      bad: [...state.bad, bundle.commit].slice(-100),
    };
    await save();
    if (wasActive) reload();
  }

  /** The bytes of one UI file. `path` is relative and already checked to be inside the UI folder. */
  async function read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    if (!ALWAYS_EMBEDDED.has(path)) {
      for (const bundle of active ? [active, ...earlier] : earlier) {
        const file = bundle.files.get(path);
        if (!file) continue;
        const bytes = await store.read(file);
        if (bytes) return bytes;
        await distrust(bundle);
        break;
      }
    }
    return new Uint8Array(await readFile(join(embeddedRoot, path)));
  }

  /** True when each app page runs a document that started after `since` and reported its start. */
  async function started(since: number): Promise<boolean> {
    const pages = livePages();
    for (const page of pages) {
      if (page.isLoading()) return false;
      const origin = await answer(page, STARTED_SCRIPT, z.number());
      if (origin === null || origin < since) return false;
    }
    return pages.length > 0;
  }

  /** Waits for the new UI to report its start, and goes back when it does not. */
  async function confirm(bundle: RendererBundle, since: number): Promise<void> {
    let crashed = false;
    const onGone = () => {
      crashed = true;
    };
    const watched = new Set<ReloadablePage>();
    let deadline: number | null = null;
    try {
      while (!stopped && active?.commit === bundle.commit) {
        const pages = livePages();
        for (const page of pages) {
          if (watched.has(page)) continue;
          watched.add(page);
          page.on("render-process-gone", onGone);
        }
        // With no window, the time limit starts when one opens.
        deadline = pages.length === 0 ? null : (deadline ?? Date.now() + START_LIMIT_MS);
        if (!crashed && (await started(since))) {
          state = { ...state, activating: null };
          await save();
          await store.prune([active, ...earlier, ...(pending ? [pending] : [])]);
          logger.info(`UI update ${bundle.commit.slice(0, 7)} is active.`);
          return;
        }
        if (crashed || pages.some((page) => page.isCrashed()) || (deadline !== null && Date.now() > deadline)) {
          await rollBack(bundle);
          return;
        }
        await new Promise((done) => setTimeout(done, START_POLL_MS));
      }
    } finally {
      for (const page of watched) if (!page.isDestroyed()) page.off("render-process-gone", onGone);
    }
  }

  async function rollBack(bundle: RendererBundle): Promise<void> {
    logger.warn(`UI update ${bundle.commit.slice(0, 7)} did not start. The app goes back.`);
    const previous = state.previous ? await store.load(state.previous, settings?.publicKeys ?? []) : null;
    active = previous;
    earlier = earlier.filter((other) => other.commit !== bundle.commit);
    state = {
      ...state,
      active: previous?.commit ?? null,
      previous: null,
      activating: null,
      bad: [...state.bad, bundle.commit].slice(-100),
    };
    await save();
    // A page that hangs takes no reload, so end its process first.
    for (const page of livePages()) {
      if ((await answer(page, "1", z.number())) !== 1 && !page.isCrashed()) page.forcefullyCrashRenderer();
    }
    reload();
  }

  /** Makes `bundle` the served UI. The mark stays until its UI started, so a crash counts as a failure. */
  async function switchTo(bundle: RendererBundle): Promise<void> {
    retire(active);
    pending = null;
    active = bundle;
    state = {
      ...state,
      highestSequence: Math.max(state.highestSequence, bundle.sequence),
      previous: state.active,
      active: bundle.commit,
      pending: null,
      activating: bundle.commit,
    };
    await save();
  }

  /** Activates the waiting bundle when each app window is at a safe moment, else asks again later. */
  async function activateWhenSafe(): Promise<void> {
    clearTimeout(activationTimer);
    const bundle = pending;
    if (!bundle || stopped) return;
    if (!checking && !confirming && (await reloadBlockers()).length === 0 && !confirming && pending === bundle) {
      // Set first: a second call must not activate while the state is written.
      confirming = true;
      try {
        await switchTo(bundle);
        const since = Date.now();
        reload();
        await confirm(bundle, since);
      } finally {
        confirming = false;
      }
      return;
    }
    activationTimer = setTimeout(() => void activateWhenSafe().catch(report), SAFE_MOMENT_EVERY_MS);
  }

  function report(error: unknown): void {
    logger.warn("A UI update step failed:", toLogValue(error));
  }

  /** One GET with no user data: no cookie, account or device id. */
  const download = (
    path: string,
    maxBytes: number,
    timeoutMs: number,
    headers: Record<string, string> = {},
  ): Effect.Effect<{ status: number; etag: string | null; bytes: Uint8Array }, RendererUpdateFailure> =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(`${settings?.baseUrl}/${path}`, {
          headers: { "User-Agent": "pokebots-update", ...headers },
          credentials: "omit",
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        });
        if (response.status === 304) return { status: 304, etag: null, bytes: new Uint8Array() };
        if (!response.ok || !response.body) throw new Error(`${path}: HTTP ${response.status}`);
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.byteLength;
          if (size > maxBytes) throw new Error(`${path} is too large.`);
          chunks.push(chunk);
        }
        return { status: response.status, etag: response.headers.get("etag"), bytes: Buffer.concat(chunks) };
      },
      catch: (cause) => new RendererUpdateFailure({ cause }),
    });

  const check = Effect.fn("RendererBundles.check")(function* () {
    if (!settings || stopped) return;
    const manifest = yield* download(
      "channels/main.json",
      MANIFEST_LIMITS.envelopeBytes,
      MANIFEST_TIMEOUT_MS,
      etag ? { "If-None-Match": etag } : {},
    );
    if (manifest.status === 304) return;
    const text = Buffer.from(manifest.bytes).toString("utf8");
    const payload = yield* Effect.try({
      try: () => verifyManifest(text, settings.publicKeys),
      catch: (cause) => new RendererUpdateFailure({ cause }),
    });
    const refused =
      refusalReason(payload, { ...settings, highestSequence: state.highestSequence }) ??
      (state.bad.includes(payload.commit) ? "it did not start before" : null);
    if (refused || payload.commit === active?.commit || payload.commit === pending?.commit) {
      etag = manifest.etag;
      if (refused) logger.info(`UI update ${payload.commit.slice(0, 7)} is not installed: ${refused}.`);
      return;
    }
    const bundle = toBundle(payload);
    const downloaded = yield* store.install(text, bundle, (name, maxBytes) =>
      download(name, maxBytes, FILE_TIMEOUT_MS).pipe(Effect.map((file) => file.bytes)),
    );
    // After the files: a failed download is tried again.
    etag = manifest.etag;
    pending = bundle;
    state = { ...state, pending: bundle.commit };
    yield* attempt(save);
    logger.info(`UI update ${bundle.commit.slice(0, 7)} is ready (${downloaded} new files).`);
  });

  function scheduleCheck(delayMs: number): void {
    if (stopped) return;
    checkTimer = setTimeout(() => {
      const again = () => scheduleCheck((settings?.checkEveryMs ?? 0) * (0.8 + Math.random() * 0.4));
      if (confirming) return again();
      checking = true;
      void Effect.runPromise(
        check().pipe(
          Effect.catch((failure) =>
            Effect.sync(() => {
              // Offline, or no update server: one line for each new reason.
              const reason = String(failure.cause);
              if (reason !== lastCheckFailure) logger.info("The UI update check failed:", toLogValue(failure.cause));
              lastCheckFailure = reason;
            }),
          ),
        ),
      )
        .catch(report)
        .finally(() => {
          checking = false;
          if (pending) void activateWhenSafe().catch(report);
          again();
        });
    }, delayMs);
    checkTimer.unref?.();
  }

  /** Restores the saved bundle. Call it before the first window loads. */
  async function start(): Promise<void> {
    if (!settings) return;
    await store.prepare();
    state = await store.readState();
    // The app ended while a bundle was activating, so that bundle counts as failed.
    if (state.activating) {
      state = {
        ...state,
        active: state.previous,
        previous: null,
        activating: null,
        bad: [...state.bad, state.activating].slice(-100),
      };
    }
    // A new build of the app can make a saved bundle old or of another contract.
    const usable = async (commit: string | null) => {
      if (!commit || state.bad.includes(commit)) return null;
      const bundle = await store.load(commit, settings.publicKeys);
      return bundle?.ipcContractVersion === settings.ipcContractVersion && bundle.sequence > settings.sequence
        ? bundle
        : null;
    };
    active = await usable(state.active);
    const previous = await usable(state.previous);
    const waiting = await usable(state.pending);
    state = {
      ...state,
      active: active?.commit ?? null,
      previous: previous?.commit ?? null,
      pending: waiting?.commit ?? null,
    };
    await save();
    await store.prune([active, previous, waiting].filter((bundle) => bundle !== null));
    // A start of the app is a safe moment.
    if (waiting) {
      await switchTo(waiting);
      confirming = true;
      void confirm(waiting, 0)
        .catch(report)
        .finally(() => {
          confirming = false;
        });
    }
    scheduleCheck(settings.firstCheckMs);
  }

  /** A quit during an activation is no failure: the bundle waits for the next start. */
  async function stop(): Promise<void> {
    stopped = true;
    clearTimeout(checkTimer);
    clearTimeout(activationTimer);
    if (!state.activating) return;
    state = { ...state, pending: state.activating, active: state.previous, previous: null, activating: null };
    await save();
  }

  return { read, start, stop };
}
