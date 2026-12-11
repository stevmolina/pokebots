import type { SessionRunnerServer } from "@pokebots/contracts/ipc";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  Square,
  Switch,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, Show } from "solid-js";
import { computerUsePort } from "./computer-use-port";
import { createSessionRunnerState } from "./use-session-runner";

/**
 * The switch that lets the bots of one joined server run sessions on this computer. It is a setting of
 * this computer and it starts off. A session that runs here uses this computer's files and sign-ins,
 * so each server has its own switch, and Stop ends the sessions of that server.
 */
export function SessionRunnerSettings() {
  const { t, errorMessage } = useText();
  const runner = createSessionRunnerState({ servers: true, sessions: true });
  const [busy, setBusy] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  /** Runs one change, and tells the person when main refused it. */
  async function change(serverId: string, run: () => Promise<void>): Promise<void> {
    if (busy()) return;
    setBusy(serverId);
    setError(null);
    try {
      await run();
    } catch (cause) {
      if (!runner.isDisposed()) setError(errorMessage(cause, t("computerUse.runner.error")));
    } finally {
      if (!runner.isDisposed()) setBusy(null);
    }
  }

  const setEnabled = (server: SessionRunnerServer, enabled: boolean) =>
    change(server.serverId, async () => {
      const next = await computerUsePort().computerUse.setSessionRunnerServer({ serverId: server.serverId, enabled });
      if (!runner.isDisposed()) runner.setServers(next);
    });

  const stop = (server: SessionRunnerServer) =>
    change(server.serverId, async () => {
      await computerUsePort().computerUse.stopSessionRunnerSessions(server.serverId);
      if (!runner.isDisposed()) runner.setSessions((current) => current.filter((s) => s.serverId !== server.serverId));
    });

  const state = (server: SessionRunnerServer) => {
    if (!server.supported && server.connected) return t("computerUse.runner.unsupported");
    if (!server.connected) return t("computerUse.runner.offline");
    return server.enabled ? t("computerUse.remote.on") : t("computerUse.remote.off");
  };
  const sessionsOf = (server: SessionRunnerServer) =>
    runner.sessions().filter((session) => session.serverId === server.serverId);

  return (
    <Show when={runner.servers().length > 0}>
      <SettingsSection
        data-settings-row="computerUse.runner.title"
        title={t("computerUse.runner.title")}
        description={t("computerUse.runner.description")}
      >
        <ItemGroup class="settings-modal-card computer-use-card">
          <For each={runner.servers()} keyed={(server) => server.serverId}>
            {(server) => (
              <>
                <Item class="settings-modal-row computer-use-row">
                  <ItemContent>
                    <ItemTitle>{server().serverName}</ItemTitle>
                    <ItemDescription>{state(server())}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Show when={sessionsOf(server()).length > 0}>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy() !== null}
                        onClick={() => void stop(server())}
                      >
                        <Square aria-hidden="true" />
                        {t("computerUse.runner.stopServer", { server: server().serverName })}
                      </Button>
                    </Show>
                    <Switch
                      aria-label={t("computerUse.runner.switchLabel", { server: server().serverName })}
                      checked={server().enabled}
                      disabled={busy() !== null || (!server().enabled && !server().supported)}
                      onChange={(enabled: boolean) => void setEnabled(server(), enabled)}
                    />
                  </ItemActions>
                </Item>
                <For each={sessionsOf(server())} keyed={(session) => session.sessionKey}>
                  {(session) => (
                    <Item class="settings-modal-row computer-use-row" data-session-row={session().sessionKey}>
                      <ItemContent>
                        <ItemTitle>
                          {t("computerUse.runner.sessionLine", {
                            agent: session().agentName,
                            title: session().title,
                          })}
                        </ItemTitle>
                        <ItemDescription>{session().workFolder}</ItemDescription>
                      </ItemContent>
                    </Item>
                  )}
                </For>
              </>
            )}
          </For>
        </ItemGroup>
        <Show when={error()}>
          {(message) => (
            <Alert tone="danger" class="computer-use-alert" role="alert">
              <AlertContent>
                <AlertDescription>{message()}</AlertDescription>
              </AlertContent>
            </Alert>
          )}
        </Show>
      </SettingsSection>
    </Show>
  );
}
