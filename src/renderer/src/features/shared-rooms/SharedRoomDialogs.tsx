import type { SharedRoomContact, SharedRoomGuests, SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { ConfirmDialog } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { ChannelBridgeSignIn } from "../channels/ChannelBridgeSignIn";
import { useChannels } from "../channels/channels-context";
import type { RoomBot } from "./RoomBotPicker";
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
  if (dialog.kind === "leave") return <LeaveRoomDialog channelId={dialog.channelId} />;

  const [serverId, setServerId] = createSignal(
    (dialog.kind === "invite" ? dialog.serverId : undefined) ?? store.activeServerId(),
  );
  const here = () => serverId() === store.activeServerId();

  const [remoteBots, setRemoteBots] = createSignal<RoomBot[]>([]);
  createEffect(
    () => serverId(),
    (id) => {
      setRemoteBots([]);
      if (id === store.activeServerId()) return;
      void store
        .agentsOf(id)
        .then((bots) => {
          if (serverId() === id) setRemoteBots(bots);
        })
        .catch(() => undefined);
      // Another server has its own Rooms account.
      void store.execute({ kind: "state" }, id).then(
        (result) => setOtherConnected(result.connected),
        () => undefined,
      );
    },
  );
  const bots = (): RoomBot[] =>
    here() ? channels.agents().map((agent) => ({ id: agent.id, name: agent.name, profile: agent })) : remoteBots();
  const server = (): RoomServerChoice => ({
    servers: store.targets(),
    serverId: serverId(),
    onChange: setServerId,
  });

  const [otherConnected, setOtherConnected] = createSignal(true);
  const [connected, setConnected] = createSignal(true);
  const signedOut = () => (here() ? store.state.connected === false || !connected() : !otherConnected());
  const signIn = (): SignInNotice =>
    signedOut()
      ? () => <ChannelBridgeSignIn serverId={serverId() || channels.bridgeServer()?.id} onOpen={store.close} />
      : undefined;

  const [contacts, setContacts] = createSignal<SharedRoomContact[]>([]);
  let query = "";
  let pause: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(pause));
  function ask(next: string) {
    void store.execute({ kind: "contacts", query: next }, serverId()).then(
      (result) => {
        if (query === next) setContacts(result.contacts ?? []);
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
  const handles = () => store.state.features.includes("handles");

  /** Shows the chat that the host made. False when the server is signed out. */
  async function arrive(result: SharedRoomsResult): Promise<boolean> {
    if (!result.connected) {
      if (here()) setConnected(false);
      else setOtherConnected(false);
      return false;
    }
    if (result.channelId) await store.opened(result.channelId, serverId());
    return true;
  }

  async function join(
    request: (agentIds: string[], guests: SharedRoomGuests) => Parameters<typeof store.execute>[0],
    agentIds: string[],
    guests: SharedRoomGuests,
  ) {
    await arrive(await store.execute(request(agentIds, guests), serverId()));
  }

  if (dialog.kind === "create") {
    return (
      <CreateRoomDialogView
        bots={bots()}
        server={server()}
        initialAgentIds={dialog.agentIds}
        contacts={contacts()}
        onQuery={search}
        handles={handles()}
        signIn={signIn()}
        onCreate={async (name, people, agentIds, guests) => {
          const target = serverId();
          const result = await store.execute({ kind: "create", name, people, agentIds, guests }, target);
          if (!(await arrive(result))) return;
          // The room exists; the people who got nothing are shown with the reason.
          if (result.failed?.length && result.channelId)
            store.show({ kind: "invite", channelId: result.channelId, serverId: target, failed: result.failed });
        }}
        onJoinLink={(link, agentIds, guests) =>
          join((ids, open) => ({ kind: "join", link, agentIds: ids, guests: open }), agentIds, guests)
        }
        onClose={store.close}
      />
    );
  }
  if (dialog.kind === "invitation") {
    const invitation = () => store.state.invitations.find((entry) => entry.id === dialog.invitationId);
    // Kept, so the dialog does not go blank when a poll drops the invitation while it is open.
    const shown = invitation();
    return (
      <Show when={shown}>
        <JoinRoomDialogView
          roomName={shown?.roomName ?? ""}
          from={shown?.from.name}
          bots={bots()}
          server={server()}
          signIn={signIn()}
          onJoin={(agentIds, guests) =>
            join(
              (ids, open) => ({ kind: "accept", invitationId: dialog.invitationId, agentIds: ids, guests: open }),
              agentIds,
              guests,
            )
          }
          onDecline={async () => {
            await store.execute({ kind: "decline", invitationId: dialog.invitationId }, serverId());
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
        server={{ ...server(), servers: [] }}
        signIn={signIn()}
        onJoin={(agentIds, guests) =>
          join((ids, open) => ({ kind: "open", roomId: dialog.roomId, agentIds: ids, guests: open }), agentIds, guests)
        }
        onClose={store.close}
      />
    );
  }
  return (
    <InvitePeopleDialogView
      failed={dialog.failed ?? []}
      me={store.state.me}
      contacts={contacts()}
      onQuery={search}
      handles={handles()}
      signIn={signIn()}
      onInvite={async (people) => {
        const result = await store.execute({ kind: "invite", channelId: dialog.channelId, people }, serverId());
        if (!result.connected) {
          setConnected(false);
          throw new Error(t("sharedRooms.signedOut"));
        }
        await channels.refresh();
        return result.failed ?? [];
      }}
      onLink={async () => {
        const result = await store.execute({ kind: "link", channelId: dialog.channelId }, serverId());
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

function LeaveRoomDialog(props: { channelId: string }) {
  const channels = useChannels();
  const store = channels.sharedRooms;
  const { t, errorMessage } = useText();
  const [error, setError] = createSignal("");
  const room = () => channels.state.channels.find((channel) => channel.id === props.channelId)?.room;
  // Read once: the room goes while the dialog closes, and its text must stay.
  const shown = room();
  const description = () => {
    if (shown?.role !== "owner") return t("sharedRooms.leaveMember");
    return t(shown.people.length > 1 ? "sharedRooms.leaveOwner" : "sharedRooms.leaveLast");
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
          await store.execute({ kind: "leave", channelId: props.channelId });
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
