// The Shiply parts of this host, wired together: the links, the operations, the live updates, the
// host bridge and the view that the agent tools get.

import { hostname } from "node:os";
import { LOCAL_SERVER_ID, SIGNED_OUT_CHANNEL_MEMBER_ID } from "@pokebots/contracts/ipc";
import type { ShiplySession } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentDeviceHost, AgentDeviceOrigin } from "../backend/agent-devices/device-host";
import type { DeviceSource } from "./device-service";
import type { SecretCipher } from "./provider-credential-store";
import { ShiplyAccounts, type ShiplyWait } from "./shiply-accounts";
import { SHIPLY_ORIGIN, ShiplyApi, type ShiplyFetch } from "./shiply-api";
import { recordSimulator, ShiplyHostBridge, type ShiplyRecorder } from "./shiply-host-bridge";
import type { ShiplyIncludedSource } from "./shiply-included-account";
import { ShiplyLinkStore } from "./shiply-link-store";
import { ShiplyLive } from "./shiply-live";
import { ShiplyService } from "./shiply-service";

const logger = createPokebotsLogger("shiply-host");
/** The member key of a person at this computer who is signed out. */
export const SHIPLY_LOCAL_MEMBER = LOCAL_SERVER_ID;

export interface ShiplyHostOptions {
  path: string;
  cipher: SecretCipher;
  devices: DeviceSource | null;
  /** The member key of the person at this computer, or of the owner of the host. */
  owner: () => string;
  /** `OPENBOT_SHIPLY_URL`. */
  url?: string | undefined;
  fetch?: ShiplyFetch | undefined;
  computerName?: () => string;
  frameSize: (bytes: Uint8Array) => { width: number; height: number };
  shrinkFrame?: ((bytes: Uint8Array, maxWidth: number) => Uint8Array) | undefined;
  record?: ShiplyRecorder | undefined;
  wait?: ShiplyWait | undefined;
  now?: () => number;
  included?: (member: string) => ShiplyIncludedSource | null;
}

export type ShiplyHost = Awaited<ReturnType<typeof createShiplyHost>>;

export async function createShiplyHost(options: ShiplyHostOptions) {
  const computerName = options.computerName ?? (() => hostname().replace(/\.local$/u, ""));
  let url = options.url;
  let api: ShiplyApi;
  try {
    api = new ShiplyApi({ origin: url, fetch: options.fetch });
  } catch {
    logger.warn("OPENBOT_SHIPLY_URL is not valid. Shiply uses its released address.");
    url = undefined;
    api = new ShiplyApi({ fetch: options.fetch });
  }
  const store = new ShiplyLinkStore(options.path, options.cipher);
  await Effect.runPromise(store.load().pipe(Effect.ignore));
  // A development override cannot receive production proofs or included tokens.
  const included = api.origin === SHIPLY_ORIGIN ? options.included : undefined;
  const accounts = new ShiplyAccounts({ api, store, computerName, wait: options.wait, now: options.now, included });
  const bridge = new ShiplyHostBridge({
    accounts,
    devices: options.devices,
    owner: options.owner,
    computerName,
    record: options.record ?? recordSimulator,
    frameSize: options.frameSize,
    shrinkFrame: options.shrinkFrame,
    wait: options.wait,
    onStateChanged: (member) => service.notify(member),
  });
  const service: ShiplyService = new ShiplyService({
    accounts,
    devices: options.devices,
    offerSupported: bridge.supported,
    owner: options.owner,
    offerConnected: () => bridge.connected(),
    frameSize: options.frameSize,
    shrinkFrame: options.shrinkFrame,
    ...(options.now ? { now: options.now } : {}),
  });
  const live = new ShiplyLive({ service, wait: options.wait, ...(options.now ? { now: options.now } : {}) });
  service.onChanged(bridge.sync);
  bridge.sync();

  const agentHost: AgentDeviceHost = {
    memberKey: (memberId) =>
      memberId === null || memberId === SIGNED_OUT_CHANNEL_MEMBER_ID ? options.owner() : memberId,
    linked: (member) => accounts.linked(member),
    included: (member) => accounts.included(member),
    devices: (member) => service.devices(member),
    start: (member, input, origin) => service.start(member, input, origin),
    act: (member, ref, action) => service.act(member, ref, action),
    session: (member, ref) => service.session(member, ref),
    sessions: (member) => service.sessions(member),
    next: (member, input) => service.next(member, input),
    stopSession: (member, ref) => service.stopSession(member, ref),
  };

  return {
    service,
    bridge,
    /** The member key of the person at this computer. */
    member: options.owner,
    agentHost,
    /** Actual device access is checked for the member on every call. */
    toolsShown: () => Boolean(included) || accounts.linkedMembers().length > 0 || (options.devices?.available ?? false),
    /** A person approved what an agent asked for: its chat gets the session card. */
    onApproved(listener: (member: string, origin: AgentDeviceOrigin, session: ShiplySession) => void) {
      service.onApproved((origin, session, member) => listener(member, origin, session));
    },
    stop: () =>
      Effect.gen(function* () {
        live.stop();
        accounts.stop();
        yield* bridge.stop();
      }),
  };
}
