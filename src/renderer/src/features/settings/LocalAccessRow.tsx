import type { LocalAccessStatus } from "@pokebots/contracts/ipc";
import { SwitchField, toast } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, Show, untrack } from "solid-js";
import { appPort } from "../../app-port";

/**
 * The switch that lets a program on this computer, such as Bot OS, manage the agents of this app. The
 * listener can fail to start after the switch is saved, so the row says when nothing listens.
 */
export function LocalAccessRow() {
  const { t, errorMessage } = useText();
  const [status, setStatus] = createSignal<LocalAccessStatus | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

  const load = () =>
    appPort()
      .localAccess.get()
      .then(
        (next) => {
          setStatus(next);
          setLoadError(null);
        },
        (error: unknown) => {
          setLoadError(errorMessage(error, t("settings.preferences.loadFailed")));
        },
      );
  // The row mounts when the page opens, so each visit reads the state again.
  void untrack(load);

  async function change(enabled: boolean): Promise<void> {
    setSaving(true);
    try {
      setStatus(await appPort().localAccess.setEnabled(enabled));
    } catch (error) {
      toast.error(errorMessage(error, t("settings.preferences.saveFailed")), { error });
      // Off can stop the listener and then fail to save, so the state is read again.
      await load();
    } finally {
      setSaving(false);
    }
  }

  const description = () =>
    loadError() ??
    (status()?.state === "failed" ? t("settings.localAccess.failed") : t("settings.localAccess.description"));
  return (
    <Show when={status()?.available !== false}>
      <SwitchField
        data-settings-row="settings.localAccess.title"
        checked={status()?.enabled === true}
        disabled={status() === null || saving()}
        onChange={(checked) => void change(checked)}
        label={t("settings.localAccess.title")}
        description={description()}
      />
    </Show>
  );
}
