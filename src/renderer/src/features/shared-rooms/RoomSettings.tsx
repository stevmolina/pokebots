import {
  managesSharedRoom,
  type SharedRoomPendingInvite,
  type SharedRoomPerson,
  type SharedRoomSettingsPatch,
  type SharedRoomsRequest,
  type SharedRoomView,
} from "@pokebots/contracts/shared-rooms";
import {
  Alert,
  AlertDescription,
  Button,
  ConfirmDialog,
  DropdownMenu,
  Ellipsis,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Plus,
  SwitchField,
  UserAvatar,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, For, Show } from "solid-js";
import { useChannels } from "../channels/channels-context";
import { personName } from "./room-view";

/** The requests of the settings panel, with the words of the host when one fails. */
export function createRoomRequest() {
  const channels = useChannels();
  const { t, errorMessage } = useText();
  const [error, setError] = createSignal("");
  async function send(request: SharedRoomsRequest) {
    setError("");
    try {
      const result = await channels.sharedRooms.execute(request);
      if (!result.connected) throw new Error(t("sharedRooms.failed"));
      // A refresh failure does not undo a successful change.
      if (request.kind !== "people") void channels.refresh().catch(() => undefined);
      return result;
    } catch (cause) {
      setError(errorMessage(cause, t("sharedRooms.failed")));
      return undefined;
    }
  }
  return {
    error,
    clear: () => {
      setError("");
    },
    send,
  };
}

export function RoomError(props: { message: string }) {
  return (
    <Show when={props.message}>
      <Alert tone="danger" role="alert">
        <AlertDescription>{props.message}</AlertDescription>
      </Alert>
    </Show>
  );
}

/** Who is in the room and who is invited. The owner removes, revokes and invites. */
export function RoomPeople(props: { channelId: string; room: SharedRoomView }) {
  const channels = useChannels();
  const { t } = useText();
  const request = createRoomRequest();
  const [pending, setPending] = createSignal<SharedRoomPendingInvite[]>([]);
  const [links, setLinks] = createSignal(0);
  const [removing, setRemoving] = createSignal<SharedRoomPerson>();
  const [stoppingLinks, setStoppingLinks] = createSignal(false);
  const owner = () => props.room.role === "owner" && props.room.connection === "ok";
  const take = (result: { pending?: SharedRoomPendingInvite[]; links?: number } | undefined) => {
    if (result?.pending) setPending(result.pending);
    if (result?.links !== undefined) setLinks(result.links);
  };

  // Read when the panel opens, and again when a dialog that may have invited someone closes.
  // The key is one string: an effect on an object would read again after its own read.
  createEffect(
    () => (channels.sharedRooms.state.dialog === null ? props.channelId : ""),
    (channelId) => {
      if (channelId) void request.send({ kind: "people", channelId }).then(take);
    },
  );

  const detail = (person: SharedRoomPerson) =>
    [
      person.you ? t("sharedRooms.you") : undefined,
      person.role === "owner" ? t("sharedRooms.owner") : undefined,
      person.online === false && !person.you ? t("sharedRooms.offline") : undefined,
      ...person.agents.map((agent) => agent.name),
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
      <section class="channel-members" aria-label={t("sharedRooms.people")}>
        <h3 class="channel-members-title">{t("sharedRooms.people")}</h3>
        <RoomError message={request.error()} />
        <ItemGroup class="channel-member-list">
          <For each={props.room.people}>
            {(person) => (
              <Item size="compact" class="channel-member shared-person">
                <ItemMedia>
                  <UserAvatar
                    class="shared-avatar"
                    user={{ name: person.name, email: "", avatarUrl: null }}
                    decorative
                  />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    <bdi>{personName(props.room, person, t)}</bdi>
                  </ItemTitle>
                  <Show when={detail(person)}>
                    <ItemDescription>{detail(person)}</ItemDescription>
                  </Show>
                </ItemContent>
                <Show when={managesSharedRoom(props.room) && !person.you}>
                  <ItemActions>
                    <DropdownMenu.Root placement="bottom-end" gutter={4}>
                      <DropdownMenu.Trigger
                        class="ui-button ui-icon-button shared-person-menu"
                        data-variant="ghost"
                        data-size="icon-xs"
                        aria-label={t("sharedRooms.personActions", { name: person.name })}
                      >
                        <Ellipsis aria-hidden="true" />
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content>
                          <DropdownMenu.Item
                            class="ui-action-menu-danger"
                            onSelectAfterClose={() => setRemoving(person)}
                          >
                            {t("sharedRooms.remove")}
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </ItemActions>
                </Show>
              </Item>
            )}
          </For>
        </ItemGroup>
      </section>
      <Show when={owner()}>
        <section class="channel-members shared-invited" aria-label={t("sharedRooms.invited")}>
          <Show when={pending().length}>
            <h3 class="channel-members-title">{t("sharedRooms.invited")}</h3>
          </Show>
          <ItemGroup class="channel-member-list">
            <For each={pending()}>
              {(invite) => (
                <Item size="compact" class="channel-member shared-person">
                  <ItemMedia>
                    <UserAvatar
                      class="shared-avatar"
                      user={{ name: invite.person.name, email: "", avatarUrl: null }}
                      decorative
                    />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>
                      <bdi>{invite.person.name}</bdi>
                    </ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="xs"
                      variant="ghost"
                      type="button"
                      onClick={() =>
                        void request
                          .send({ kind: "revoke", channelId: props.channelId, inviteId: invite.id })
                          .then(take)
                      }
                    >
                      {t("sharedRooms.revoke")}
                    </Button>
                  </ItemActions>
                </Item>
              )}
            </For>
            <Button
              variant="ghost"
              type="button"
              class="channel-member-add"
              onClick={() => channels.sharedRooms.show({ kind: "invite", channelId: props.channelId })}
            >
              <Plus aria-hidden="true" />
              {t("sharedRooms.addPeople")}
            </Button>
          </ItemGroup>
          <Show when={links() > 0}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="shared-quiet-action"
              onClick={() => setStoppingLinks(true)}
            >
              {t("sharedRooms.stopLinks")}
            </Button>
          </Show>
        </section>
      </Show>
      <ConfirmDialog
        open={stoppingLinks()}
        title={t("sharedRooms.stopLinks")}
        description={t("sharedRooms.stopLinksConfirmation")}
        confirmLabel={t("sharedRooms.stopLinks")}
        tone="destructive"
        error={stoppingLinks() ? request.error() : ""}
        onCancel={() => setStoppingLinks(false)}
        onConfirm={async () => {
          const result = await request.send({ kind: "revoke-links", channelId: props.channelId });
          if (!result) return;
          take(result);
          setStoppingLinks(false);
        }}
      />
      <ConfirmDialog
        open={removing() !== undefined}
        title={t("sharedRooms.removeTitle", { name: removing()?.name ?? "" })}
        description={[
          t("sharedRooms.removeDescription", { name: removing()?.name ?? "" }),
          t("sharedRooms.savedHistory"),
        ].join(" ")}
        confirmLabel={t("sharedRooms.remove")}
        tone="destructive"
        error={removing() ? request.error() : ""}
        onCancel={() => setRemoving(undefined)}
        onConfirm={async () => {
          const person = removing();
          if (!person) return;
          const result = await request.send({ kind: "remove", channelId: props.channelId, personId: person.id });
          if (!result) return;
          take(result);
          setRemoving(undefined);
        }}
      />
    </>
  );
}

/** Room-level toggles after Your bots: collaboration (when off) and pause controls. */
export function RoomBotSettings(props: { channelId: string; room: SharedRoomView; hasBots: boolean }) {
  const { t } = useText();
  const request = createRoomRequest();
  const save = (settings: SharedRoomSettingsPatch) =>
    void request.send({ kind: "settings", channelId: props.channelId, settings });
  const ownerPauses = () => props.room.role === "owner" && props.room.features.includes("members");
  const showTogether = () => props.hasBots && !props.room.settings.together;
  const showOwnPause = () => props.hasBots && (!ownerPauses() || props.room.settings.paused);
  const showAny = () => showTogether() || showOwnPause() || ownerPauses();
  return (
    <Show when={showAny()}>
      <div class="shared-settings">
        <RoomError message={request.error()} />
        {/* On in each new room. Only a room where it is off shows it, so that it can be turned on. */}
        <Show when={showTogether()}>
          <SwitchField checked={false} onChange={(together) => save({ together })} label={t("sharedRooms.together")} />
        </Show>
        {/* The owner has one pause, for every bot. Their own pause shows only while it is on. */}
        <Show when={showOwnPause()}>
          <SwitchField
            checked={props.room.settings.paused}
            onChange={(paused) => save({ paused })}
            label={t("sharedRooms.pauseMine")}
          />
        </Show>
        <Show when={ownerPauses()}>
          <SwitchField
            checked={props.room.paused}
            onChange={(paused) => void request.send({ kind: "pause", channelId: props.channelId, paused })}
            label={t("sharedRooms.pauseAll")}
          />
        </Show>
      </div>
    </Show>
  );
}

/** The last thing in the settings of a room, after everything that changes it. */
export function RoomLeave(props: { channelId: string }) {
  const channels = useChannels();
  const { t } = useText();
  return (
    <Button
      variant="destructive-ghost"
      size="sm"
      type="button"
      class="shared-quiet-action"
      onClick={() => channels.sharedRooms.show({ kind: "leave", channelId: props.channelId })}
    >
      {t("sharedRooms.leave")}
    </Button>
  );
}
