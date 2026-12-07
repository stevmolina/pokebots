import { AppUpdateScreen } from "@pokebots/ui/features/updates/AppUpdateScreen";
import { createEffect, createSignal, Show } from "solid-js";
import { appPort } from "../../app-port";
import { useUpdates } from "./updates-context";

export interface AppUpdateOverlayProps {
  /** Only show in the main desktop window when the workspace is not already replaced by UpdateRequiredScreen. */
  enabled: boolean;
}

/**
 * Full-screen update overlay shown when the user restarts to install a staged update.
 * Can be dismissed to continue in the background while local agents finish.
 */
export function AppUpdateOverlay(props: AppUpdateOverlayProps) {
  const updates = useUpdates();
  const [dismissed, setDismissed] = createSignal(false);

  const active = () =>
    props.enabled && updates.status().phase === "installing" && updates.status().managedByHost !== true;

  createEffect(
    () => updates.status().phase,
    (phase) => {
      if (phase !== "installing") setDismissed(false);
    },
  );

  return (
    <Show when={active() && !dismissed()}>
      <AppUpdateScreen
        status={updates.status()}
        onUpdate={updates.runAction}
        onOpenDownloadPage={() => void appPort().openExternal("download")}
        onDismiss={() => setDismissed(true)}
      />
    </Show>
  );
}
