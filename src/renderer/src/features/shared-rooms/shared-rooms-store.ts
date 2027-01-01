import type {
  SharedRoomFeature,
  SharedRoomInvitation,
  SharedRoomMe,
  SharedRoomsRequest,
  SharedRoomsResult,
  SharedRoomView,
} from "@pokebots/contracts/shared-rooms";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createStore, onCleanup, onSettled, untrack } from "solid-js";
import type { RoomBot } from "./RoomBotPicker";
import type { RoomMachine } from "./room-machine-bots";
import { watchRoomRefresh } from "./room-refresh";

/** Keep the open server current while the user works here. */
const POLL_MS = 20_000;

export interface SharedRoomsEnvironment {
  /** Whether the host has shared rooms and this reader owns it. */
  supported: () => boolean;
  /** `serverId` names a server other than the open one. */
  execute: (request: SharedRoomsRequest, serverId?: string) => Promise<SharedRoomsResult>;
  /** The servers that can take a new room. Fewer than two: no server picker. */
  targets?: () => Array<{ id: string; name: string }>;
  /** The open server, as `targets` names it. */
  activeServerId?: () => string;
  /** The bots of another server than the open one. */
  agentsOf?: (serverId: string) => Promise<RoomBot[]>;
  /**
   * The person's own machines, for the bots of a room. Only a client that holds several servers has it.
   */
  machines?: () => RoomMachine[];
  /** The bots of a machine from the last time it answered, for one that does not answer now. */
  savedAgentsOf?: (serverId: string) => RoomBot[];
  /** Connects to a machine that is not connected. */
  connect?: (serverId: string) => void;
  /** A request changed something on a server, so other views of the rooms read again. */
  changed?: (request: SharedRoomsRequest) => void;
  /**
   * Opens a room of another server than the open one. False when the window stays where it is.
   */
  openElsewhere?: (serverId: string, channelId: string, failed?: SharedRoomsResult["failed"]) => boolean;
}

export type SharedRoomsDialog =
  /** `serverId` names the server that the dialog starts with, when it is not the open one. */
  | { kind: "create"; agentIds: string[]; serverId?: string }
  | {
      kind: "invitation";
      invitationId: string;
      serverId?: string;
      /** The servers that have this invitation, when the list merges several. */
      serverIds?: string[];
      /** The invitation, when the open server may not have it. */
      invitation?: SharedRoomInvitation;
    }
  | { kind: "open"; roomId: string; name: string }
  | { kind: "invite"; channelId: string; serverId?: string; failed?: SharedRoomsResult["failed"] }
  /** `room` is set for a room of another server than the open one. */
  | { kind: "leave"; channelId: string; serverId?: string; room?: SharedRoomView };

interface SharedRoomsState {
  me: SharedRoomMe | null;
  features: SharedRoomFeature[];
  invitations: SharedRoomInvitation[];
  open: { roomId: string; channelId: string }[];
  /** Undefined until the host answers. False: the server has no Rooms account. */
  connected: boolean | undefined;
  dialog: SharedRoomsDialog | null;
}

export function createSharedRoomsStore(options: {
  env: SharedRoomsEnvironment | undefined;
  supported: () => boolean;
  /** Who reads which server. A change drops what was read. */
  scopeKey: () => string;
  /** Reads the channels again, then opens `channelId` when it is given. */
  reload: (channelId?: string) => Promise<void>;
}) {
  const [state, setState] = createStore<SharedRoomsState>({
    me: null,
    features: [],
    invitations: [],
    open: [],
    connected: undefined,
    dialog: null,
  });
  /** A new scope makes every older answer stale. */
  let scope = 0;
  let stateRead: symbol | undefined;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  async function execute(request: SharedRoomsRequest, serverId?: string): Promise<SharedRoomsResult> {
    const env = options.env;
    if (!env) throw new Error(currentText().t("error.team.sharedRoomsUnavailable"));
    const asked = scope;
    const here = !serverId || serverId === env.activeServerId?.();
    const read = here && request.kind === "state" ? Symbol() : undefined;
    if (read) stateRead = read;
    let result: SharedRoomsResult;
    try {
      result = await env.execute(request, serverId);
      if (disposed || asked !== scope || (read && read !== stateRead)) return result;
    } finally {
      if (read && stateRead === read) stateRead = undefined;
    }
    if (result.connected && request.kind !== "state" && request.kind !== "contacts" && request.kind !== "people")
      env.changed?.(request);
    if (!here || !options.supported()) return result;
    setState((current) => {
      current.connected = result.connected;
      if (!result.connected && request.kind === "state") {
        current.me = null;
        current.features = [];
        current.invitations = [];
        current.open = [];
        return;
      }
      if (result.me) current.me = result.me;
      if (result.features) current.features = result.features;
      if (result.invitations) current.invitations = result.invitations;
      if (result.open) current.open = result.open;
    });
    return result;
  }

  async function refresh(): Promise<void> {
    if (disposed || !options.supported()) return;
    try {
      await execute({ kind: "state" });
    } catch {
      // The next poll reads again. What was read stays on screen.
    }
  }

  const close = () =>
    setState((current) => {
      current.dialog = null;
    });

  // One string, so that the state drops only when the reader or the support changes.
  createEffect(
    () => `${options.supported() ? "1" : "0"}:${options.scopeKey()}`,
    (key) => {
      scope += 1;
      stateRead = undefined;
      setState((current) => {
        current.me = null;
        current.features = [];
        current.invitations = [];
        current.open = [];
        current.connected = undefined;
        current.dialog = null;
      });
      if (key.startsWith("1")) void untrack(refresh);
    },
  );
  onSettled(() =>
    watchRoomRefresh((periodic) => {
      if (!periodic || !stateRead) void refresh();
    }, POLL_MS),
  );

  return {
    state,
    supported: options.supported,
    execute,
    refresh,
    targets: () => options.env?.targets?.() ?? [],
    activeServerId: () => options.env?.activeServerId?.() ?? "",
    agentsOf: (serverId: string) => options.env?.agentsOf?.(serverId) ?? Promise.resolve([]),
    machines: () => options.env?.machines?.() ?? [],
    savedAgentsOf: (serverId: string) => options.env?.savedAgentsOf?.(serverId) ?? [],
    connect: (serverId: string) => options.env?.connect?.(serverId),
    /**
     * Closes the dialog and shows the chat that the host made. A chat on another server stays there, unless
     * the environment can open it: then the result is true, and `failed` goes with it.
     */
    opened: async (channelId: string, serverId?: string, failed?: SharedRoomsResult["failed"]): Promise<boolean> => {
      close();
      if (serverId && serverId !== options.env?.activeServerId?.())
        return options.env?.openElsewhere?.(serverId, channelId, failed) ?? false;
      await options.reload(channelId);
      await refresh();
      return false;
    },
    show: (dialog: SharedRoomsDialog) =>
      setState((current) => {
        current.dialog = dialog;
      }),
    close,
  };
}
