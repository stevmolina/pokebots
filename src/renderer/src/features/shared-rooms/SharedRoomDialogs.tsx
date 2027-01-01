import {
  SHARED_ROOM_DEFAULT_SETTINGS,
  type SharedRoomContact,
  type SharedRoomFeature,
  type SharedRoomMe,
  type SharedRoomsResult,
  type SharedRoomView,
} from "@pokebots/contracts/shared-rooms";
import { ConfirmDialog } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { ChannelBridgeSignIn } from "../channels/ChannelBridgeSignIn";
import { useChannels } from "../channels/channels-context";
import type { RoomBot, RoomBotsStatus } from "./RoomBotPicker";
import {
  CreateRoomDialogView,
  InvitePeopleDialogView,
  JoinRoomDialogView,
  type RoomServerChoice,
  type SignInNotice,
} from "./SharedRoomDialogViews";

/** The shared-room dialog that is open, for both clients. */
export function SharedRoomDialogs() {
  const channels = useChannels();
  const store = channels.sharedRooms;
  return (
    <Show when={store.state.dialog} keyed>
      {(dialog) => <SharedRoomDialog dialog={dialog} />}
    </Show>
  );
}

type OpenDialog = NonNullable<ReturnType<typeof useChannels>["sharedRooms"]["state"]["dialog"]>;

function SharedRoomDialog(props: { dialog: OpenDialog }) {
  const channels = useChannels();
  const store = channels.sharedRooms;
  const { t } = useText();
  // The parent builds this component again for another dialog, so the kind holds for its whole life.
  const dialog = props.dialog;
  if (dialog.kind === "leave")
    return <LeaveRoomDialog channelId={dialog.channelId} serverId={dialog.serverId} room={dialog.room} />;

  const [serverId, setServerId] = createSignal(
    (dialog.kind === "open" ? undefined : dialog.serverId) ?? store.activeServerId(),
  );
  const here = () => serverId() === store.activeServerId();
  const setDisconnected = () => {
    if (!here()) setOtherConnected(false);
  };

  const [remoteBots, setRemoteBots] = createSignal<RoomBot[]>([]);
  const [botsRead, setBotsRead] = createSignal<"loading" | "failed" | "read">("read");
  function readBots(id: string): void {
    setBotsRead("loading");
    void store.agentsOf(id).then(
      (bots) => {
        if (serverId() !== id) return;
        setRemoteBots(bots);
        setBotsRead("read");
      },
      () => {
        if (serverId() === id) setBotsRead("failed");
      },
    );
  }
  const botsStatus = (): RoomBotsStatus => ({
    status: here() ? "read" : botsRead(),
    onRetry: () => {
      const target = serverId();
      store.connect(target);
      readBots(target);
    },
  });
  createEffect(
    () => serverId(),
    (id) => {
      setRemoteBots([]);
      setBotsRead("read");
      if (id === store.activeServerId()) return;
      readBots(id);
      // Another server has its own Rooms account.
      void store.execute({ kind: "state" }, id).then(
        (result) => {
          if (serverId() !== id) return;
          setOtherConnected(result.connected);
          setOther({ me: result.me ?? null, features: result.features ?? [] });
        },
        () => undefined,
      );
    },
  );
  const bots = (): RoomBot[] =>
    here() ? channels.agents().map((agent) => ({ id: agent.id, name: agent.name, profile: agent })) : remoteBots();
  const server = (): RoomServerChoice => ({
    servers:
      dialog.kind === "invitation" && dialog.serverIds
        ? store.targets().filter((target) => dialog.serverIds?.includes(target.id))
        : store.targets(),
    serverId: serverId(),
    onChange: setServerId,
  });

  const [otherConnected, setOtherConnected] = createSignal(true);
  const [other, setOther] = createSignal<{ me: SharedRoomMe | null; features: SharedRoomFeature[] }>({
    me: null,
    features: [],
  });
  const signedOut = () => (here() ? store.state.connected === false : !otherConnected());
  const signIn = (): SignInNotice =>
    signedOut()
      ? () => <ChannelBridgeSignIn serverId={serverId() || channels.bridgeServer()?.id} onOpen={store.close} />
      : undefined;

  const [contacts, setContacts] = createSignal<SharedRoomContact[]>([]);
  let query = "";
  let pause: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(pause));
  function ask(next: string) {
    const target = serverId();
    void store.execute({ kind: "contacts", query: next }, target).then(
      (result) => {
        if (query === next && serverId() === target) setContacts(result.contacts ?? []);
      },
      () => undefined,
    );
  }
  /** One request after the person stops typing. An empty field asks at once, for the first list. */
  function search(next: string) {
    query = next;
    clearTimeout(pause);
    if (next === "") ask(next);
    else pause = setTimeout(() => ask(next), 200);
  }
  createEffect(
    () => serverId(),
    () => {
      if (dialog.kind === "create" || dialog.kind === "invite") search("");
    },
  );
  const handles = () => (here() ? store.state.features : other().features).includes("handles");

  /** Shows the chat that the host made. False when the server is signed out, or the window moves to it. */
  async function arrive(result: SharedRoomsResult): Promise<boolean> {
    if (!result.connected) {
      setDisconnected();
      return false;
    }
    if (!result.channelId) return true;
    return !(await store.opened(result.channelId, serverId(), result.failed?.length ? result.failed : undefined));
  }

  /** A new room starts with the default. The room settings change it later. */
  const { guests } = SHARED_ROOM_DEFAULT_SETTINGS;
  async function join(request: Parameters<typeof store.execute>[0]) {
    await arrive(await store.execute(request, serverId()));
  }

  if (dialog.kind === "create") {
    return (
      <CreateRoomDialogView
        bots={bots()}
        botsStatus={botsStatus()}
        server={server()}
        initialAgentIds={dialog.agentIds}
        contacts={contacts()}
        onQuery={search}
        handles={handles()}
        signIn={signIn()}
        onCreate={async (name, people, agentIds) => {
          const target = serverId();
          const result = await store.execute({ kind: "create", name, people, agentIds, guests }, target);
          if (!(await arrive(result))) return;
          // The room exists; the people who got nothing are shown with the reason.
          if (result.failed?.length && result.channelId)
            store.show({ kind: "invite", channelId: result.channelId, serverId: target, failed: result.failed });
        }}
        onJoinLink={(link, agentIds) => join({ kind: "join", link, agentIds, guests })}
        onClose={store.close}
      />
    );
  }
  if (dialog.kind === "invitation") {
    const invitation = () =>
      dialog.invitation ?? store.state.invitations.find((entry) => entry.id === dialog.invitationId);
    // Kept, so the dialog does not go blank when a poll drops the invitation while it is open.
    const shown = invitation();
    return (
      <Show when={shown}>
        <JoinRoomDialogView
          roomName={shown?.roomName ?? ""}
          from={shown?.from.name}
          bots={bots()}
          botsStatus={botsStatus()}
          server={server()}
          signIn={signIn()}
          onJoin={(agentIds) => join({ kind: "accept", invitationId: dialog.invitationId, agentIds, guests })}
          onDecline={async () => {
            const result = await store.execute({ kind: "decline", invitationId: dialog.invitationId }, serverId());
            if (!result.connected) return setDisconnected();
            store.close();
            await store.refresh();
          }}
          onClose={store.close}
        />
      </Show>
    );
  }
  if (dialog.kind === "open") {
    return (
      <JoinRoomDialogView
        roomName={dialog.name}
        bots={bots()}
        botsStatus={botsStatus()}
        server={{ ...server(), servers: [] }}
        signIn={signIn()}
        onJoin={(agentIds) => join({ kind: "open", roomId: dialog.roomId, agentIds, guests })}
        onClose={store.close}
      />
    );
  }
  return (
    <InvitePeopleDialogView
      failed={dialog.failed ?? []}
      roomName={channels.state.channels.find((channel) => channel.id === dialog.channelId)?.room?.name ?? ""}
      me={here() ? store.state.me : other().me}
      contacts={contacts()}
      onQuery={search}
      handles={handles()}
      signIn={signIn()}
      onInvite={async (people) => {
        const result = await store.execute({ kind: "invite", channelId: dialog.channelId, people }, serverId());
        if (!result.connected) return void setDisconnected();
        void channels.refresh().catch(() => undefined);
        return result.failed ?? [];
      }}
      onLink={async () => {
        const result = await store.execute({ kind: "link", channelId: dialog.channelId }, serverId());
        if (!result.connected) return void setDisconnected();
        if (!result.link) throw new Error(t("sharedRooms.failed"));
        return result.link;
      }}
      onSaveAlias={async (alias) => {
        await store.execute({ kind: "alias", alias }, serverId());
      }}
      onClose={store.close}
    />
  );
}

function LeaveRoomDialog(props: {
  channelId: string;
  serverId?: string | undefined;
  room?: SharedRoomView | undefined;
}) {
  const channels = useChannels();
  const store = channels.sharedRooms;
  const { t, errorMessage } = useText();
  const [error, setError] = createSignal("");
  const room = () => props.room ?? channels.state.channels.find((channel) => channel.id === props.channelId)?.room;
  // Read once: the room goes while the dialog closes, and its text must stay.
  const shown = room();
  const description = () => {
    const leaving =
      shown?.role === "owner"
        ? t(shown.people.length > 1 ? "sharedRooms.leaveOwner" : "sharedRooms.leaveLast")
        : t("sharedRooms.leaveMember");
    return [leaving, t("sharedRooms.savedHistory")].join(" ");
  };
  return (
    <ConfirmDialog
      open
      title={t("sharedRooms.leaveTitle", { name: shown?.name ?? "" })}
      description={description()}
      confirmLabel={t("sharedRooms.leave")}
      tone="destructive"
      error={error()}
      onCancel={store.close}
      onConfirm={async () => {
        try {
          const result = await store.execute({ kind: "leave", channelId: props.channelId }, props.serverId);
          if (!result.connected) throw new Error(t("sharedRooms.failed"));
          store.close();
          await channels.refresh();
          await store.refresh();
        } catch (cause) {
          setError(errorMessage(cause, t("sharedRooms.failed")));
        }
      }}
    />
  );
}
