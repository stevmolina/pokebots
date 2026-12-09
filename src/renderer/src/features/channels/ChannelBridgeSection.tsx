import type { ChannelBridgeRoom } from "@pokebots/contracts/channel-bridge";
import type { Channel } from "@pokebots/contracts/ipc";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Copy,
  Dialog,
  Globe2,
  IconButton,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Link2,
  Link2Off,
  RadioGroup,
  X,
} from "@pokebots/ui";
import { BridgedServerMark } from "@pokebots/ui/features/channels/ChannelBridgeParts";
import { ServerMark } from "@pokebots/ui/features/servers/ServerRail";
import { useText } from "@pokebots/ui/text";
import { createSignal, createStore, For, onCleanup, onSettled, Show } from "solid-js";
import { ChannelBridgeSignIn } from "./ChannelBridgeSignIn";
import { useChannels } from "./channels-context";

const NEW_ROOM = "new";

/**
 * "Share across servers": the link of a channel to a room on Rooms. Linked, messages here go to the
 * room and the room's messages show here, so people and agents on other Pokebots servers talk in
 * this channel. Every reader sees the link; an owner or admin links, invites and unlinks.
 */
export function ChannelBridgeSection(props: { channel: Channel }) {
  const channels = useChannels();
  const { t, errorMessage } = useText();
  const [picking, setPicking] = createSignal(false);
  const [state, setState] = createStore({ busy: false, copied: false, error: "", needsSignIn: false });
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    clearTimeout(copyTimer);
  });
  const bridge = () => props.channel.bridge;
  const memberNames = () =>
    props.channel.members
      .map((member) => channels.agents().find((agent) => agent.id === member.agentId)?.name)
      .filter((name): name is string => Boolean(name));
  const totalMembers = () =>
    memberNames().length + (bridge()?.servers.reduce((sum, server) => sum + server.members.length, 0) ?? 0);
  async function run(action: () => Promise<void>) {
    setState((current) => {
      current.busy = true;
      current.error = "";
      current.needsSignIn = false;
    });
    try {
      await action();
    } catch (error) {
      setState((current) => {
        current.error = errorMessage(error, t("channel.bridge.failed"));
      });
    } finally {
      setState((current) => {
        current.busy = false;
      });
    }
  }
  const copyInvite = () =>
    run(async () => {
      const result = await channels.bridgeExecute({ kind: "invite", channelId: props.channel.id });
      if (!result.connected) {
        setState((current) => {
          current.needsSignIn = true;
        });
        return;
      }
      if (!result.invite) throw new Error(t("channel.bridge.failed"));
      await navigator.clipboard.writeText(result.invite);
      if (disposed) return;
      clearTimeout(copyTimer);
      setState((current) => {
        current.copied = true;
      });
      copyTimer = setTimeout(() => {
        setState((current) => {
          current.copied = false;
        });
      }, 2000);
    });
  const unlink = () =>
    run(async () => {
      await channels.bridgeExecute({ kind: "unlink", channelId: props.channel.id });
    });
  return (
    <section class="channel-members bridged-settings" aria-label={t("channel.bridge.section")}>
      <h3 class="channel-members-title">{t("channel.bridge.section")}</h3>
      <Show when={state.error}>
        {(message) => (
          <Alert tone="danger" role="alert">
            <AlertDescription>{message()}</AlertDescription>
          </Alert>
        )}
      </Show>
      <Show when={state.needsSignIn}>
        <ChannelBridgeSignIn serverId={channels.bridgeServer()?.id} />
      </Show>
      <Show
        when={bridge()}
        fallback={
          <>
            <p class="bridged-settings-copy">{t("channel.bridge.intro")}</p>
            <Show
              when={channels.bridgeCanManage()}
              fallback={<p class="channel-members-note">{t("channel.bridge.adminOnly")}</p>}
            >
              <Button
                variant="outline"
                size="sm"
                fullWidth
                disabled={props.channel.archived}
                onClick={() => setPicking(true)}
              >
                <Link2 aria-hidden="true" />
                {t("channel.bridge.link")}
              </Button>
            </Show>
          </>
        }
      >
        {(linked) => (
          <>
            <Item size="compact" class="bridged-room">
              <ItemMedia>
                <Globe2 aria-hidden="true" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{linked().roomName}</ItemTitle>
                <ItemDescription>
                  {t("channel.bridge.roomSummary", {
                    servers: t("channel.bridge.serverCount", { count: linked().servers.length + 1 }),
                    members: t("channel.bridge.memberCount", { count: totalMembers() }),
                  })}
                </ItemDescription>
              </ItemContent>
            </Item>
            <Show when={linked().paused}>
              <p class="bridged-settings-paused" role="status">
                {t("channel.bridge.paused")}
              </p>
            </Show>
            <ItemGroup class="channel-member-list">
              <Show when={channels.bridgeServer()}>
                {(server) => (
                  <Item size="compact" class="channel-member">
                    <ItemMedia>
                      <span class="bridged-server-mark bridged-server-mark-md" aria-hidden="true">
                        <ServerMark server={server()} />
                      </span>
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{server().name}</ItemTitle>
                      <ItemDescription>{memberNames().join(", ")}</ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Badge variant="secondary">{t("channel.bridge.thisServer")}</Badge>
                    </ItemActions>
                  </Item>
                )}
              </Show>
              <For each={linked().servers}>
                {(server) => (
                  <Item size="compact" class="channel-member">
                    <ItemMedia>
                      <BridgedServerMark server={server} size="md" />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{server.name}</ItemTitle>
                      <ItemDescription>{server.members.join(", ")}</ItemDescription>
                    </ItemContent>
                  </Item>
                )}
              </For>
            </ItemGroup>
            <Show when={channels.bridgeCanManage()}>
              <div class="bridged-settings-actions">
                <Button variant="secondary" size="sm" disabled={state.busy} onClick={() => void copyInvite()}>
                  <Copy aria-hidden="true" />
                  {state.copied ? t("channel.bridge.copied") : t("channel.bridge.copyInvite")}
                </Button>
                <Button variant="destructive-ghost" size="sm" disabled={state.busy} onClick={() => void unlink()}>
                  <Link2Off aria-hidden="true" />
                  {t("channel.bridge.unlink")}
                </Button>
              </div>
            </Show>
            <p class="channel-members-note">{t("channel.bridge.note")}</p>
          </>
        )}
      </Show>
      <Show when={picking()}>
        <ChannelLinkDialog channel={props.channel} onClose={() => setPicking(false)} />
      </Show>
    </section>
  );
}

/** Link to a room: a new room named after the channel, or a room the server's Rooms account is in. */
function ChannelLinkDialog(props: { channel: Channel; onClose: () => void }) {
  const channels = useChannels();
  const { t, errorMessage } = useText();
  const [state, setState] = createStore<{
    loading: boolean;
    connected: boolean;
    rooms: ChannelBridgeRoom[];
    choice: string;
    busy: boolean;
    error: string;
  }>({
    loading: true,
    connected: true,
    rooms: [],
    choice: NEW_ROOM,
    busy: false,
    error: "",
  });
  const roomName = () => props.channel.title.trim() || props.channel.name;
  onSettled(() => {
    void channels
      .bridgeExecute({ kind: "rooms" })
      .then((result) =>
        setState((current) => {
          current.loading = false;
          current.connected = result.connected;
          current.rooms = result.rooms ?? [];
        }),
      )
      .catch((error: unknown) =>
        setState((current) => {
          current.loading = false;
          current.error = errorMessage(error, t("channel.bridge.failed"));
        }),
      );
  });
  async function link() {
    setState((current) => {
      current.busy = true;
      current.error = "";
    });
    try {
      const result = await channels.bridgeExecute(
        state.choice === NEW_ROOM
          ? { kind: "create", channelId: props.channel.id, roomName: roomName() }
          : { kind: "link", channelId: props.channel.id, roomId: state.choice },
      );
      if (!result.connected) {
        setState((current) => {
          current.connected = false;
        });
        return;
      }
      props.onClose();
    } catch (error) {
      setState((current) => {
        current.error = errorMessage(error, t("channel.bridge.failed"));
      });
    } finally {
      setState((current) => {
        current.busy = false;
      });
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="channel-dialog-backdrop">
          <Dialog.Content class="channel-create-dialog">
            <header class="channel-dialog-header">
              <Dialog.Title>{t("channel.bridge.link")}</Dialog.Title>
              <IconButton label={t("channel.create.close")} variant="ghost" onClick={props.onClose}>
                <X />
              </IconButton>
            </header>
            <div class="channel-create-form bridged-dialog-content">
              <Show when={state.error}>
                {(message) => (
                  <Alert tone="danger" role="alert">
                    <AlertDescription>{message()}</AlertDescription>
                  </Alert>
                )}
              </Show>
              <Show
                when={state.connected}
                fallback={<ChannelBridgeSignIn serverId={channels.bridgeServer()?.id} onOpen={props.onClose} />}
              >
                <RadioGroup.Root
                  class="settings-mobile-route-choice"
                  aria-label={t("channel.bridge.link")}
                  value={state.choice}
                  onChange={(value) =>
                    setState((current) => {
                      current.choice = value;
                    })
                  }
                >
                  <RadioGroup.Item class="settings-mobile-route-option" value={NEW_ROOM}>
                    <RadioGroup.ItemInput />
                    <RadioGroup.ItemControl class="settings-mobile-route-card">
                      <span class="settings-mobile-route-dot" aria-hidden="true" />
                      <span class="settings-mobile-route-text">
                        <RadioGroup.ItemLabel class="settings-mobile-route-name">
                          {t("channel.bridge.newRoom")}
                        </RadioGroup.ItemLabel>
                        <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                          {t("channel.bridge.newRoomHint", { name: roomName() })}
                        </RadioGroup.ItemDescription>
                      </span>
                    </RadioGroup.ItemControl>
                  </RadioGroup.Item>
                  <For each={state.rooms}>
                    {(room) => (
                      <RadioGroup.Item class="settings-mobile-route-option" value={room.id}>
                        <RadioGroup.ItemInput />
                        <RadioGroup.ItemControl class="settings-mobile-route-card">
                          <span class="settings-mobile-route-dot" aria-hidden="true" />
                          <span class="settings-mobile-route-text">
                            <RadioGroup.ItemLabel class="settings-mobile-route-name">{room.name}</RadioGroup.ItemLabel>
                            <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                              {t("channel.bridge.existingRoomHint")}
                            </RadioGroup.ItemDescription>
                          </span>
                        </RadioGroup.ItemControl>
                      </RadioGroup.Item>
                    )}
                  </For>
                </RadioGroup.Root>
                <p class="bridged-settings-copy">{t("channel.bridge.privacy")}</p>
                <footer class="channel-editor-footer">
                  <Button disabled={state.loading || state.busy} onClick={() => void link()}>
                    {t("channel.bridge.linkConfirm")}
                  </Button>
                </footer>
              </Show>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
