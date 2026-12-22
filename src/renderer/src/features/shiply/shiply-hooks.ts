import { createSignal, onSettled } from "solid-js";
import type { ShiplyCalls } from "./shiply-port";

export interface ShiplyRead<T> {
  value: () => T | undefined;
  /** True after the last read failed. The last value stays. */
  failed: () => boolean;
  reload: () => Promise<void>;
  /** Takes a newer value that a call answered. */
  accept: (value: T) => void;
}

/**
 * One read that stays current: it runs again when Shiply reports a change and when the window gets
 * the focus back. `calls` must be the same object for the life of the view.
 */
export function createShiplyRead<T>(
  calls: ShiplyCalls,
  read: () => Promise<T>,
  keepPreviousOnError = true,
): ShiplyRead<T> {
  const [state, setState] = createSignal<{ value?: T; failed: boolean }>({ failed: false });
  let latest: T | undefined;
  let generation = 0;
  let disposed = false;
  const accept = (value: T) => {
    generation += 1;
    latest = value;
    setState({ value, failed: false });
  };
  const reload = async () => {
    const current = ++generation;
    try {
      const value = await read();
      if (disposed || current !== generation) return;
      latest = value;
      setState({ value, failed: false });
    } catch {
      if (disposed || current !== generation) return;
      if (!keepPreviousOnError) latest = undefined;
      setState(latest === undefined ? { failed: true } : { value: latest, failed: true });
    }
  };
  onSettled(() => {
    const unsubscribe = calls.onChanged(() => void reload());
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    void reload();
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  });
  return { value: () => state().value, failed: () => state().failed, reload, accept };
}

/** The time, updated each second while `running` is true. */
export function createNow(running: () => boolean): () => number {
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const timer = window.setInterval(() => {
      if (running()) setNow(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  });
  return now;
}

/** True while the element is on the screen and the window shows. */
export function createVisible(): { visible: () => boolean; watch: (element: Element) => void } {
  const [onScreen, setOnScreen] = createSignal(typeof IntersectionObserver === "undefined");
  const [shown, setShown] = createSignal(typeof document === "undefined" || document.visibilityState !== "hidden");
  let element: Element | undefined;
  onSettled(() => {
    const onVisibility = () => setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    let observer: IntersectionObserver | undefined;
    if (element && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => setOnScreen(entries.some((entry) => entry.isIntersecting)));
      observer.observe(element);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
    };
  });
  return {
    visible: () => onScreen() && shown(),
    watch: (next) => {
      element = next;
    },
  };
}
