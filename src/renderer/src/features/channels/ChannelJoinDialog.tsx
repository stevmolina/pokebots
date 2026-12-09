import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  Field,
  IconButton,
  Input,
  ItemGroup,
  RadioGroup,
  Text,
  X,
} from "@pokebots/ui";
import { ChannelMemberRow } from "@pokebots/ui/features/channels/ChannelMemberRow";
import { ServerMark } from "@pokebots/ui/features/servers/ServerRail";
import { useText } from "@pokebots/ui/text";
import { createEffect, createStore, For, Show } from "solid-js";
import { ChannelBridgeSignIn } from "./ChannelBridgeSignIn";
import { useChannels } from "./channels-context";

/**
 * "Join a shared channel": a person opens an invite link to a room on Rooms, picks which of their
 * servers gets the channel (one where they are an owner or admin), and which agents join it. The
 * server joins the room with its Rooms account and makes a new channel linked to it.
 */
export function ChannelJoinDialog() {
  const channels = useChannels();
  const { t, errorMessage } = useText();
  const targets = () => channels.bridgeJoinTargets();
  const [state, setState] = createStore<{
    invite: string;
    serverId: string;
    agents: Array<{ id: string; name: string }>;
    chosen: string[];
    loading: boolean;
    busy: boolean;
    error: string;
    disconnectedServerId: string;
  }>({
    invite: "",
    serverId: targets()[0]?.id ?? "",
    agents: [],
    chosen: [],
    loading: false,
    busy: false,
    error: "",
    disconnectedServerId: "",
  });
  createEffect(
    () => state.serverId,
    (serverId) => {
      if (!serverId) return;
      setState((current) => {
        current.loading = true;
        current.agents = [];
        current.chosen = [];
      });
      void channels
        .bridgeAgentsOf(serverId)
        .then((agents) =>
          setState((current) => {
            if (current.serverId !== serverId) return;
            current.loading = false;
            current.agents = agents;
            current.chosen = agents.slice(0, 1).map((agent) => agent.id);
          }),
        )
        .catch((error: unknown) =>
          setState((current) => {
            current.loading = false;
            current.error = errorMessage(error, t("channel.bridge.failed"));
          }),
        );
    },
  );
  const toggle = (agentId: string, checked: boolean) =>
    setState((current) => {
      current.chosen = checked
        ? [...current.chosen.filter((id) => id !== agentId), agentId]
        : current.chosen.filter((id) => id !== agentId);
    });
  async function join() {
    const serverId = state.serverId;
    setState((current) => {
      current.busy = true;
      current.disconnectedServerId = "";
      current.error = "";
    });
    try {
      const result = await channels.bridgeJoin(serverId, state.invite.trim(), [...state.chosen]);
      if (!result.connected) {
        setState((current) => {
          current.disconnectedServerId = serverId;
        });
        return;
      }
      channels.closeEditor();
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
        if (!open) channels.closeEditor();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="channel-dialog-backdrop">
          <Dialog.Content class="channel-create-dialog">
            <header class="channel-dialog-header">
              <Dialog.Title>{t("channel.bridge.joinTitle")}</Dialog.Title>
              <IconButton label={t("channel.create.close")} variant="ghost" onClick={channels.closeEditor}>
                <X />
              </IconButton>
            </header>
            <form
              class="channel-create-form bridged-dialog-content"
              onSubmit={(event) => {
                event.preventDefault();
                void join();
              }}
            >
              <Show when={state.disconnectedServerId && state.disconnectedServerId === state.serverId}>
                <ChannelBridgeSignIn serverId={state.serverId} onOpen={channels.closeEditor} />
              </Show>
              <Show when={state.error}>
                {(message) => (
                  <Alert tone="danger" role="alert">
                    <AlertDescription>{message()}</AlertDescription>
                  </Alert>
                )}
              </Show>
              <Show
                when={targets().length}
                fallback={<p class="bridged-settings-copy">{t("channel.bridge.joinNoServer")}</p>}
              >
                <Field label={t("channel.bridge.joinInvite")}>
                  <Input
                    size="lg"
                    required
                    placeholder={t("channel.bridge.joinInvitePlaceholder")}
                    value={state.invite}
                    onValueChange={(invite) =>
                      setState((current) => {
                        current.invite = invite;
                      })
                    }
                  />
                </Field>
                <div class="bridged-dialog-section">
                  <Text variant="label">{t("channel.bridge.joinServer")}</Text>
                  <RadioGroup.Root
                    class="settings-mobile-route-choice"
                    aria-label={t("channel.bridge.joinServer")}
                    value={state.serverId}
                    onChange={(value) =>
                      setState((current) => {
                        current.serverId = value;
                      })
                    }
                  >
                    <For each={targets()}>
                      {(server) => (
                        <RadioGroup.Item class="settings-mobile-route-option" value={server.id}>
                          <RadioGroup.ItemInput />
                          <RadioGroup.ItemControl class="settings-mobile-route-card">
                            <span class="settings-mobile-route-dot" aria-hidden="true" />
                            <span class="bridged-server-mark bridged-server-mark-md" aria-hidden="true">
                              <ServerMark server={server} />
                            </span>
                            <span class="settings-mobile-route-text">
                              <RadioGroup.ItemLabel class="settings-mobile-route-name">
                                {server.name}
                              </RadioGroup.ItemLabel>
                              <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                                {server.local
                                  ? t("channel.bridge.joinThisComputer")
                                  : t("channel.bridge.joinServerHint")}
                              </RadioGroup.ItemDescription>
                            </span>
                          </RadioGroup.ItemControl>
                        </RadioGroup.Item>
                      )}
                    </For>
                  </RadioGroup.Root>
                </div>
                <div class="bridged-dialog-section">
                  <Text variant="label">{t("channel.bridge.joinAgents")}</Text>
                  <ItemGroup class="channel-member-list">
                    <For each={state.agents}>
                      {(agent) => (
                        <label class="bridged-join-agent" for={`bridged-join-${agent.id}`}>
                          <ChannelMemberRow
                            agent={channels.agents().find((candidate) => candidate.id === agent.id)}
                            fallbackName={agent.name}
                            description={
                              state.chosen.includes(agent.id)
                                ? t("channel.bridge.joinAgentIn")
                                : t("channel.bridge.joinAgentOut")
                            }
                            leading={
                              <Checkbox
                                id={`bridged-join-${agent.id}`}
                                checked={state.chosen.includes(agent.id)}
                                onChange={(event) => toggle(agent.id, event.currentTarget.checked)}
                              />
                            }
                          />
                        </label>
                      )}
                    </For>
                  </ItemGroup>
                  <Text tone="muted" variant="body-sm">
                    {t("channel.bridge.joinPrivacy")}
                  </Text>
                </div>
              </Show>
              <footer class="channel-editor-footer bridged-dialog-actions">
                <Button
                  type="submit"
                  disabled={
                    state.busy || state.loading || !state.invite.trim() || !state.chosen.length || !state.serverId
                  }
                >
                  {t("channel.bridge.join", { count: state.chosen.length })}
                </Button>
                <Button variant="ghost" type="button" onClick={channels.closeEditor}>
                  {t("channel.bridge.notNow")}
                </Button>
              </footer>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
