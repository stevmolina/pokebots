import { buttonVariants, DropdownMenu, Square } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, Show } from "solid-js";
import { computerUsePort } from "./computer-use-port";
import { createSessionRunnerState } from "./use-session-runner";

/**
 * A small pulsing dot at the top right while a bot of a joined server runs a session on this computer.
 * It stays for the whole session, as the session can run any command as the user. Its menu names each
 * server and has Stop for it: Stop ends the sessions of that server and turns off its switch.
 */
export function SessionRunnerIndicator() {
  const { t } = useText();
  const runner = createSessionRunnerState({ sessions: true });
  const [stopping, setStopping] = createSignal<string | null>(null);
  const serverNames = () => {
    const names = new Map<string, string>();
    for (const session of runner.sessions()) names.set(session.serverId, session.serverName);
    return [...names];
  };

  async function stop(serverId: string): Promise<void> {
    setStopping(serverId);
    try {
      await computerUsePort().computerUse.stopSessionRunnerSessions(serverId);
      if (!runner.isDisposed())
        runner.setSessions((current) => current.filter((session) => session.serverId !== serverId));
    } catch {
      // The session list from main stays the truth: a stop that failed leaves the indicator up.
    } finally {
      if (!runner.isDisposed()) setStopping(null);
    }
  }

  return (
    <Show when={serverNames().length > 0}>
      <div class="remote-computer-indicator session-runner-indicator" role="status" aria-live="polite">
        <DropdownMenu.Root placement="bottom-end" gutter={6} modal={false}>
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} ui-icon-button remote-computer-indicator-trigger`}
            aria-label={t("computerUse.runner.indicatorLabel", { server: serverNames()[0]?.[1] ?? "" })}
          >
            <span class="remote-computer-indicator-dot" aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="remote-computer-indicator-menu">
              <For each={serverNames()} keyed={([serverId]) => serverId}>
                {(entry) => (
                  <>
                    <p class="remote-computer-indicator-heading">
                      {t("computerUse.runner.indicatorLabel", { server: entry()[1] })}
                    </p>
                    <DropdownMenu.Item
                      class="ui-action-menu-danger"
                      disabled={stopping() === entry()[0]}
                      onSelect={() => void stop(entry()[0])}
                    >
                      <Square aria-hidden="true" />
                      {t("computerUse.runner.stopServer", { server: entry()[1] })}
                    </DropdownMenu.Item>
                  </>
                )}
              </For>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </Show>
  );
}
