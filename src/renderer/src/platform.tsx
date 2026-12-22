import type { AppInfo } from "@pokebots/contracts/ipc";
import { WINDOW_UNFOCUSED_ATTRIBUTE } from "@pokebots/ui/document-rendering";
import { createSignal, flush, onSettled } from "solid-js";
import { appPort } from "./app-port";
import type { AppProps } from "./app-providers";
import { setDrawsOnCpu } from "./motion-preference";
import { createSimpleContext } from "./simple-context";

/**
 * What the renderer is running inside: which build and OS, whether the window
 * has focus, and the flags fixed by how the app was mounted.
 *
 * The outermost domain, and deliberately ungated. Gating it on `appInfo` would
 * read well - everything below could treat the build as known - but it would
 * also hold back every provider under it, and with them the bootstrap loads
 * that run in parallel with `getAppInfo` today. The view already gates on
 * `appInfo()` where the null actually matters, so the gate would buy a narrower
 * type nowhere and cost a serialized startup everywhere.
 *
 * `appFocused` is maintained here and read by anything that treats a focused
 * window as "the user is looking at this". Domains that need to *act* when
 * focus returns listen for the event themselves rather than reacting to this
 * signal: the listener registered here runs first, because this provider is
 * created first, so the flag is already true by the time theirs runs.
 */
const Platform = createSimpleContext({
  name: "Platform",
  init: (props: AppProps & { appInfo?: AppInfo }) => {
    const [appInfo, setAppInfo] = createSignal<AppInfo | null>(props.appInfo ?? null);
    const [appFocused, setAppFocused] = createSignal(document.hasFocus() && !document.hidden);
    // Whether `appInfo` is what main reported, as opposed to the fallback below.
    // Analytics attribution is only honest about the former.
    let infoFromHost = false;
    let appFrame: HTMLDivElement | undefined;

    onSettled(() => {
      const syncFocus = (focused: boolean) => {
        const active = focused && !document.hidden;
        document.documentElement.toggleAttribute(WINDOW_UNFOCUSED_ATTRIBUTE, !active);
        flush(() => setAppFocused(active));
      };
      const handleBlur = () => syncFocus(false);
      const handleFocus = () => syncFocus(true);
      const handleVisibilityChange = () => syncFocus(document.hasFocus());
      document.documentElement.toggleAttribute(WINDOW_UNFOCUSED_ATTRIBUTE, !document.hasFocus() || document.hidden);
      window.addEventListener("blur", handleBlur);
      window.addEventListener("focus", handleFocus);
      document.addEventListener("visibilitychange", handleVisibilityChange);
      // The web client has no main process to ask, so it passes a fixed `appInfo`.
      if (!props.appInfo)
        void appPort()
          .getAppInfo()
          .then((info) => {
            infoFromHost = true;
            // Turns off backdrop blur and moving avatars, which cost the most on the CPU, unless the
            // user turned them on in Settings.
            if (info.softwareRendering) setDrawsOnCpu(true);
            setAppInfo(info);
          })
          .catch(() =>
            setAppInfo({
              name: "Pokebots",
              version: "unavailable",
              platform: "darwin",
              variant: "production",
            }),
          );
      return () => {
        window.removeEventListener("blur", handleBlur);
        window.removeEventListener("focus", handleFocus);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTRIBUTE);
      };
    });

    return {
      appInfo,
      appFocused,
      appInfoLoadedFromHost: () => infoFromHost,
      landingPreview: props.landingPreview === true,
      peopleEnabled: props.peopleEnabled === true,
      /** The one chat of a window that main opened for it, or null in the main window. */
      chatWindow: props.chatWindow ?? null,
      /** The element the remote-desktop workspace makes inert while it is up. */
      appFrame: () => appFrame,
      setAppFrameElement: (element: HTMLDivElement) => {
        appFrame = element;
      },
    };
  },
});

export const PlatformProvider = Platform.provider;
export const usePlatform = Platform.use;
