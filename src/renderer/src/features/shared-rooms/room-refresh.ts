/** Host events still arrive between checks. A hidden window needs no timer. */
const BACKGROUND_MS = 5 * 60_000;

export function watchRoomRefresh(refresh: (periodic: boolean) => void, focusedMs: number): () => void {
  let timer: number | undefined;
  let visible = false;
  let focused = false;

  function schedule(initial: boolean) {
    const nextVisible = document.visibilityState === "visible";
    const nextFocused = nextVisible && document.hasFocus();
    if (visible === nextVisible && focused === nextFocused) return;
    const returning = !visible || nextFocused;
    window.clearInterval(timer);
    visible = nextVisible;
    focused = nextFocused;
    if (!visible) return;
    timer = window.setInterval(() => refresh(true), focused ? focusedMs : BACKGROUND_MS);
    // The scope already reads once on mount. Read again on return, including a restored window.
    if (!initial && returning) refresh(false);
  }

  const update = () => schedule(false);
  schedule(true);
  window.addEventListener("focus", update);
  window.addEventListener("blur", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", update);
    window.removeEventListener("blur", update);
    document.removeEventListener("visibilitychange", update);
  };
}
