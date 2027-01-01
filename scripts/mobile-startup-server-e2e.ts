// Checks which server the phone app opens at start, when the server that the user opened last is far
// away, asleep, refused or silent, and another server is online after 0.8 seconds.
//
// It renders the real `useStartupServer` hook and one real `ServerConnection` for each server with
// React, so the recovery, its retries, the quiet first attempt of a cached server and the server state
// are those of the app. Only the boundaries that need a phone are replaced: the hidden WebRTC page
// (`RemoteTeamTransport`), whose answers each case scripts, and the analytics, logs and network
// modules. The harness keeps the server list as `MobileWorkspaceProvider` does. The time is real, and
// the cases run together. Run it with `bun scripts/mobile-startup-server-e2e.ts`. Writes
// .openbot-build/mobile-startup-server-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import type { RemoteConnectionFailure, RemoteRecoveryStatus } from "@pokebots/team-client";
import { type OnLoadResultObject, plugin } from "bun";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mobile-startup-server-e2e");
const MOBILE_SRC = resolve(import.meta.dirname, "../apps/mobile/src");
const NEAR_ONLINE_MS = 800;
/** The waits that the app promises: for the first server of the list, and for the last server. */
const STARTUP_SERVER_WAIT_MS = 4_000;
const LAST_SERVER_WAIT_MS = 15_000;
/** The deadline that `remote-peer.ts` gives a connect attempt. */
const PEER_CONNECT_DEADLINE_MS = 30_000;
/** Timers of many cases run together, so an event can come this much later than its time. */
const TIMER_SLACK_MS = 1_200;
const logger = createPokebotsLogger("mobile-startup-server-e2e");
const require = createRequire(import.meta.url);

/** What the hidden page of a server answers to a connect. */
interface Path {
  /** The connection works this long after its attempt starts. */
  onlineAfterMs?: number;
  /** Each attempt fails after this time. */
  failsAfterMs?: number;
  /** Signal says after this time that the host is not connected, and holds the attempt. */
  hostOfflineAfterMs?: number;
}

const mobileRequire = createRequire(join(MOBILE_SRC, "../package.json"));
interface Root {
  render(element: unknown): void;
  unmount(): void;
}
interface React {
  createElement(component: unknown, props?: object | null, ...children: unknown[]): unknown;
  forwardRef(render: (props: TransportProps, ref: unknown) => null): unknown;
  useCallback<T>(value: T, deps: readonly unknown[]): T;
  useEffect(effect: () => undefined | (() => void), deps: readonly unknown[]): void;
  useImperativeHandle(ref: unknown, create: () => unknown, deps: readonly unknown[]): void;
  useRef<T>(value: T): { current: T };
  useState<T>(value: T): [T, (next: T | ((current: T) => T)) => void];
}
interface TransportProps {
  hostId: string;
  active: boolean;
  directory: { paths: Record<string, Path> };
  onConnectionUpdate(update: { hostId: string; state: "connecting"; hostOffline: true }): void;
}
const React: React = mobileRequire("react");
const { createRoot }: { createRoot(container: Element): Root } = mobileRequire("react-dom/client");

/** The hidden page: one scripted connect at a time, which the background ends as the real mailbox does. */
const FakeTransport = React.forwardRef((props, ref) => {
  const latest = React.useRef(props);
  latest.current = props;
  const endAttempt = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    if (!props.active) endAttempt.current?.();
    return undefined;
  }, [props.active]);
  React.useImperativeHandle(
    ref,
    () => ({
      disconnect: async () => undefined,
      networkChanged: () => undefined,
      connect: () =>
        new Promise<{ kept: boolean }>((done, fail) => {
          const { hostId, directory } = latest.current;
          const path = directory.paths[hostId] ?? {};
          const timers: ReturnType<typeof setTimeout>[] = [];
          const after = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));
          endAttempt.current = () => {
            for (const timer of timers) clearTimeout(timer);
            fail(new Error(sourceText("error.remote.appInBackground")));
          };
          if (path.onlineAfterMs !== undefined) after(path.onlineAfterMs, () => done({ kept: false }));
          else if (path.hostOfflineAfterMs !== undefined)
            after(path.hostOfflineAfterMs, () =>
              latest.current.onConnectionUpdate({ hostId, state: "connecting", hostOffline: true }),
            );
          else
            after(path.failsAfterMs ?? PEER_CONNECT_DEADLINE_MS, () =>
              fail(new Error(sourceText("error.remote.desktopDidNotConnect"))),
            );
        }),
    }),
    [],
  );
  return null;
});

plugin({
  name: "startup-server-phone-boundaries",
  setup(build) {
    build.onResolve({ filter: /^@\// }, ({ path }) => ({ path: require.resolve(join(MOBILE_SRC, path.slice(2))) }));
    const replace = (filter: RegExp, exports: OnLoadResultObject["exports"]) =>
      build.onLoad({ filter }, () => ({ loader: "object", exports }));
    replace(/react-native[/\\]index\.js$/, { Platform: { OS: "ios", isPad: false } });
    replace(/components[/\\]remote-team-transport\.tsx$/, { RemoteTeamTransport: FakeTransport });
    replace(/analytics[/\\]mobile-analytics\.ts$/, {
      mobileAnalytics: { scope: () => ({ track: () => undefined }), track: () => undefined, retryReports: () => {} },
    });
    replace(/model[/\\]connection-log-store\.ts$/, { recordMobileConnection: () => undefined });
    replace(/shared[/\\]lib[/\\]network-path\.ts$/, { subscribeNetworkMoves: () => () => undefined });
  },
});

// React DOM reads the global window. The components render nothing.
const { JSDOM }: { JSDOM: new (html: string) => { window: Window & typeof globalThis } } = require("jsdom");
const dom = new JSDOM("<!doctype html><div></div>");
Object.assign(globalThis, { window: dom.window, document: dom.window.document });

/** The mobile modules load at run time, so the Node typecheck does not read the app sources. */
const mobileUrl = (path: string) => pathToFileURL(join(MOBILE_SRC, path)).href;

interface Server {
  id: string;
  state: string;
  resuming?: boolean;
  hosted?: boolean;
  hostOffline?: boolean;
}
interface ConnectionHandle {
  quietStart(): void;
}
const { ServerConnection }: { ServerConnection: unknown } = await import(
  mobileUrl("features/workspace/components/server-connection.tsx")
);
const {
  applyServerRecovery,
}: {
  applyServerRecovery(
    server: Server,
    status: RemoteRecoveryStatus,
    failure: string | null,
    details: RemoteConnectionFailure | null,
    resuming: boolean,
  ): Server;
} = await import(mobileUrl("features/workspace/model/server-status.ts"));
const {
  useStartupServer,
}: {
  useStartupServer(input: {
    servers: readonly Server[];
    activeServerId: string | null;
    lastServerId: string | null;
    foreground: boolean;
    sortByPreference(servers: readonly Server[]): Server[];
    open(serverId: string): void;
  }): () => void;
} = await import(mobileUrl("features/workspace/context/use-startup-server.ts"));

interface Controls {
  /** As `selectServer`: the user picks a server. */
  select(serverId: string): void;
  /** As the account list without this server: the first server of the list opens. */
  remove(serverId: string): void;
  setForeground(value: boolean): void;
}
interface Case {
  name: string;
  /** The servers in the order of the list. */
  servers: readonly (Path & { id: string; hosted?: boolean; cached?: boolean })[];
  lastServerId: string | null;
  steps?: readonly { atMs: number; run(controls: Controls): void }[];
  /** How long the case runs. No later change is possible or of interest. */
  untilMs: number;
  /** The server that is open at the end. */
  opens: string;
  /** When the app opened it by itself. Null: the app opened no other server. */
  openedAtMs: number | null;
}

const NEAR = { id: "near", onlineAfterMs: NEAR_ONLINE_MS };
/** Each attempt hangs until the deadline of the peer, and longer than any wait of the app. */
const HUNG = {};
const cases: readonly Case[] = [
  ...[6_000, 10_000].flatMap((onlineAfterMs) =>
    [false, true].map((cached) => ({
      name: `last server online after ${onlineAfterMs / 1_000} s${cached ? ", shown from the cache" : ""}`,
      servers: [NEAR, { id: "last", onlineAfterMs, cached }],
      lastServerId: "last",
      untilMs: LAST_SERVER_WAIT_MS + 2_000,
      opens: "last",
      openedAtMs: null,
    })),
  ),
  {
    name: "last server refuses each attempt",
    servers: [NEAR, { id: "last", failsAfterMs: 300 }],
    lastServerId: "last",
    untilMs: 6_000,
    opens: "near",
    openedAtMs: NEAR_ONLINE_MS,
  },
  {
    name: "last server fails each attempt after 5 s: two attempts, then another server",
    servers: [NEAR, { id: "last", failsAfterMs: 5_000 }],
    lastServerId: "last",
    untilMs: 13_000,
    opens: "near",
    openedAtMs: 10_000,
  },
  {
    name: "last server is asleep: Signal holds the attempt with no deadline",
    servers: [NEAR, { id: "last", hostOfflineAfterMs: 1_000 }],
    lastServerId: "last",
    untilMs: 7_000,
    opens: "near",
    openedAtMs: STARTUP_SERVER_WAIT_MS,
  },
  {
    name: "last server goes to sleep after the short wait",
    servers: [NEAR, { id: "last", hostOfflineAfterMs: 7_000 }],
    lastServerId: "last",
    untilMs: 10_000,
    opens: "near",
    openedAtMs: 7_000,
  },
  ...[false, true].map((cached) => ({
    name: `last server never answers${cached ? ", shown from the cache" : ""}`,
    servers: [NEAR, { id: "last", ...HUNG, cached }],
    lastServerId: "last",
    untilMs: LAST_SERVER_WAIT_MS + 3_000,
    opens: "near",
    openedAtMs: LAST_SERVER_WAIT_MS,
  })),
  {
    name: "no last server is saved: the first one keeps the short wait",
    servers: [{ id: "first", onlineAfterMs: 6_000 }, NEAR],
    lastServerId: null,
    untilMs: 8_000,
    opens: "near",
    openedAtMs: STARTUP_SERVER_WAIT_MS,
  },
  {
    name: "the account list drops the last server during the wait",
    servers: [{ id: "first", ...HUNG }, NEAR, { id: "last", ...HUNG }],
    lastServerId: "last",
    steps: [{ atMs: 2_000, run: (app) => app.remove("last") }],
    untilMs: 8_000,
    opens: "near",
    openedAtMs: STARTUP_SERVER_WAIT_MS,
  },
  {
    name: "the user picks a server that never answers during the wait",
    servers: [NEAR, { id: "picked", ...HUNG }, { id: "last", ...HUNG }],
    lastServerId: "last",
    steps: [{ atMs: 2_000, run: (app) => app.select("picked") }],
    untilMs: LAST_SERVER_WAIT_MS + 5_000,
    opens: "picked",
    openedAtMs: null,
  },
  {
    name: "the app goes to the background for 14 s, then the last server needs 8 s",
    servers: [NEAR, { id: "last", onlineAfterMs: 8_000 }],
    lastServerId: "last",
    steps: [
      { atMs: 3_000, run: (app) => app.setForeground(false) },
      { atMs: 17_000, run: (app) => app.setForeground(true) },
    ],
    untilMs: 17_000 + LAST_SERVER_WAIT_MS + 2_000,
    opens: "last",
    openedAtMs: null,
  },
  {
    name: "the app goes to the background for 14 s, then the last server never answers",
    servers: [NEAR, { id: "last", ...HUNG }],
    lastServerId: "last",
    steps: [
      { atMs: 3_000, run: (app) => app.setForeground(false) },
      { atMs: 17_000, run: (app) => app.setForeground(true) },
    ],
    untilMs: 17_000 + LAST_SERVER_WAIT_MS + 3_000,
    opens: "near",
    openedAtMs: 17_000 + LAST_SERVER_WAIT_MS,
  },
  {
    name: "a hosted last server that starts stays open",
    servers: [NEAR, { id: "last", ...HUNG, hosted: true }],
    lastServerId: "last",
    untilMs: LAST_SERVER_WAIT_MS + 3_000,
    opens: "last",
    openedAtMs: null,
  },
];

const ignore = () => undefined;

async function runCase(test: Case) {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const opened: { serverId: string; atMs: number }[] = [];
  const states: string[] = [];
  const directory = { paths: Object.fromEntries(test.servers.map(({ id, ...path }) => [id, path])) };
  const cached = new Set(test.servers.filter((server) => server.cached).map(({ id }) => id));
  let controls: Controls | null = null;
  let activeAtEnd: string | null = null;

  function App() {
    const [servers, setServers] = React.useState<readonly Server[]>(
      test.servers.map(({ id, hosted }) => ({ id, state: "unknown", ...(hosted ? { hosted } : {}) })),
    );
    const [activeServerId, setActiveServerId] = React.useState<string | null>(
      test.lastServerId ?? test.servers[0]?.id ?? null,
    );
    const [foreground, setForeground] = React.useState(true);
    const sortByPreference = React.useCallback((list: readonly Server[]) => [...list], []);
    const open = React.useCallback((serverId: string) => {
      opened.push({ serverId, atMs: elapsed() });
      setActiveServerId(serverId);
    }, []);
    const endStartup = useStartupServer({
      servers,
      activeServerId,
      lastServerId: test.lastServerId,
      foreground,
      sortByPreference,
      open,
    });
    const update = React.useCallback((serverId: string, change: (server: Server) => Server) => {
      setServers((current) => current.map((server) => (server.id === serverId ? change(server) : server)));
    }, []);
    const onStatus = React.useCallback(
      (serverId: string, status: RemoteRecoveryStatus, failure: RemoteConnectionFailure | null, resuming: boolean) =>
        update(serverId, (server) => applyServerRecovery(server, status, failure?.message ?? null, failure, resuming)),
      [update],
    );
    const onHostOffline = React.useCallback(
      (serverId: string) => update(serverId, (server) => ({ ...server, hostOffline: true })),
      [update],
    );
    const load = React.useCallback(
      async (
        serverId: string,
        publicKey: string,
        client: { connect(serverId: string, publicKey: string): Promise<unknown> },
      ) => {
        await client.connect(serverId, publicKey);
      },
      [],
    );
    const register = React.useCallback((serverId: string, handle: ConnectionHandle | null) => {
      if (handle && cached.has(serverId)) handle.quietStart();
    }, []);
    const hasWorkspace = React.useCallback((serverId: string) => cached.has(serverId), []);
    controls = {
      select: (serverId) => {
        endStartup();
        setActiveServerId(serverId);
      },
      remove: (serverId) => {
        const rest = servers.filter((server) => server.id !== serverId);
        setServers(rest);
        if (activeServerId === serverId) setActiveServerId(rest[0]?.id ?? null);
      },
      setForeground,
    };
    activeAtEnd = activeServerId;
    const active = servers.find((server) => server.id === activeServerId);
    const state = `${activeServerId}: ${active?.state}${active?.resuming ? " (resuming)" : ""}${active?.hostOffline ? " (host offline)" : ""}`;
    if (states.at(-1)?.replace(/^\d+ ms /u, "") !== state) states.push(`${elapsed()} ms ${state}`);
    return servers.map((server) =>
      React.createElement(ServerConnection, {
        key: server.id,
        hostId: server.id,
        publicKey: "key",
        active: foreground,
        directory,
        peerHints: null,
        hasWorkspace,
        register,
        load,
        onStatus,
        onTeamEvent: ignore,
        onHostOffline,
      }),
    );
  }

  const root = createRoot(dom.window.document.createElement("div"));
  root.render(React.createElement(App));
  const timers = (test.steps ?? []).map(({ atMs, run }) =>
    setTimeout(() => {
      assert.ok(controls);
      run(controls);
    }, atMs),
  );
  await new Promise((done) => setTimeout(done, test.untilMs));
  for (const timer of timers) clearTimeout(timer);
  root.unmount();

  const errors: string[] = [];
  if (activeAtEnd !== test.opens) errors.push(`"${activeAtEnd}" is open, not "${test.opens}".`);
  const expected = test.openedAtMs;
  const [first, ...more] = opened;
  if (more.length > 0) errors.push("The app changed the server more than once.");
  if (expected === null && first) errors.push(`The app opened "${first.serverId}" after ${first.atMs} ms.`);
  if (expected !== null && !first) errors.push("The app opened no other server.");
  if (expected !== null && first && (first.atMs < expected - 50 || first.atMs > expected + TIMER_SLACK_MS))
    errors.push(`The app opened "${first.serverId}" after ${first.atMs} ms, not after about ${expected} ms.`);
  return { name: test.name, passed: errors.length === 0, errors, opened, states };
}

const results = await Promise.all(cases.map(runCase));
for (const result of results)
  logger.info(
    `${result.passed ? "PASS" : "FAIL"} ${result.name}${result.errors.map((error) => `\n  ${error}`).join("")}`,
  );
mkdirSync(OUT, { recursive: true });
const report = {
  createdAt: new Date().toISOString(),
  waitsMs: { firstServer: STARTUP_SERVER_WAIT_MS, lastServer: LAST_SERVER_WAIT_MS },
  passed: results.every((result) => result.passed),
  results,
};
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
const failed = results.filter((result) => !result.passed).length;
logger.info(`${results.length - failed} of ${results.length} cases passed. Wrote ${join(OUT, "report.json")}.`);
process.exit(failed === 0 ? 0 : 1);
