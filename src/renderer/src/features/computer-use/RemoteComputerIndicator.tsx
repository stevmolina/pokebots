import type { RemoteComputerSession } from "@pokebots/contracts/ipc";
import { buttonVariants, DropdownMenu, Square } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { computerUsePort } from "./computer-use-port";

/**
 * A small pulsing dot at the top right while an agent on a joined server acts on this computer. It shows
 * only while a request runs and a few seconds after, not for the whole session. Its menu names the
 * servers and has Stop for each: Stop turns off the switch of that server and ends its session, so
 * the next request is refused.
 */
export function RemoteComputerIndicator() {
  const { t } = useText();
  const [sessions, setSessions] = createSignal<RemoteComputerSession[]>([]);
  const [stopping, setStopping] = createSignal<string | null>(null);
  const busy = () => sessions().filter((session) => session.busy);
  let disposed = false;

  const stopListening = computerUsePort().computerUse.onRemoteSessions((next) => {
    if (!disposed) setSessions(next);
  });
  onSettled(() => {
    void computerUsePort()
      .computerUse.getRemoteSessions()
      .then((next) => {
        if (!disposed) setSessions(next);
      })
      .catch(() => undefined);
  });
  onCleanup(() => {
    disposed = true;
    stopListening();
  });

  async function stop(serverId: string): Promise<void> {
    setStopping(serverId);
    try {
      await computerUsePort().computerUse.stopRemoteSession(serverId);
      if (!disposed) setSessions((current) => current.filter((session) => session.serverId !== serverId));
    } catch {
      // The session list from main stays the truth: a stop that failed leaves the indicator up.
    } finally {
      if (!disposed) setStopping(null);
    }
  }

  return (
    <Show when={busy().length > 0}>
      <div class="remote-computer-indicator" role="status" aria-live="polite">
        <DropdownMenu.Root placement="bottom-end" gutter={6} modal={false}>
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} ui-icon-button remote-computer-indicator-trigger`}
            aria-label={t("computerUse.remote.indicatorLabel")}
          >
            <span class="remote-computer-indicator-dot" aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="remote-computer-indicator-menu">
              <p class="remote-computer-indicator-heading">{t("computerUse.remote.indicatorLabel")}</p>
              <For each={busy()}>
                {(session) => (
                  <DropdownMenu.Item
                    class="ui-action-menu-danger"
                    disabled={stopping() === session.serverId}
                    onSelect={() => void stop(session.serverId)}
                  >
                    <Square aria-hidden="true" />
                    {t("computerUse.remote.stopServer", { server: session.serverName })}
                  </DropdownMenu.Item>
                )}
              </For>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </Show>
  );
}
