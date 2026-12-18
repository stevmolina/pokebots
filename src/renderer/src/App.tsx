import { NotificationObserver, Toaster } from "@pokebots/ui";
import { AppAccessGate } from "./AppView";
import { appPort } from "./app-port";
import { type AppProps, AppProviders } from "./app-providers";
import { reportNotification } from "./error-reports";
import { IndependentAccess } from "./features/agent-threads/IndependentAccess";
import { ConnectionNoiseToasts } from "./features/updates/connection-noise-toasts";
import { nativeBrowserPageShown } from "./native-browser-page";

export function App(props: AppProps = {}) {
  return (
    <NotificationObserver onShown={reportNotification}>
      <IndependentAccess transport={appPort().independent?.request} />
      <AppProviders
        landingPreview={props.landingPreview}
        peopleEnabled={props.peopleEnabled}
        chatWindow={props.chatWindow}
      >
        <ConnectionNoiseToasts />
        <AppAccessGate />
      </AppProviders>
      <Toaster hidden={nativeBrowserPageShown()} onToastShown={reportNotification} />
    </NotificationObserver>
  );
}
