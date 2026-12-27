// One observer for all elements: a sidebar can hold a hundred agents, each with an avatar and a badge.
const onScreenListeners = new WeakMap<Element, (onScreen: boolean) => void>();
let onScreenObserver: IntersectionObserver | undefined;

/**
 * Tells `onChange` when `element` enters or leaves the screen. A row scrolled out of its list is off
 * screen too: the observer counts the clip of each scrolling ancestor. Without an observer, the element
 * counts as on screen. Returns the function that stops the observation.
 */
export function observeOnScreen(element: Element, onChange: (onScreen: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  onScreenObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) onScreenListeners.get(entry.target)?.(entry.isIntersecting);
  });
  onScreenListeners.set(element, onChange);
  onScreenObserver.observe(element);
  return () => {
    onScreenObserver?.unobserve(element);
    onScreenListeners.delete(element);
  };
}

/**
 * Reports when `element` comes within `margin` of the screen and when it leaves, also in a list that
 * scrolls. Without an observer, it is always near. Returns the function that stops the observation.
 */
export function observeNear(element: Element, margin: number, onChange: (near: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    onChange(true);
    return () => {};
  }
  const observer = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      if (last) onChange(last.isIntersecting);
    },
    // The first margin is for the window, the second one is for each list around the element.
    { rootMargin: `${margin}px`, scrollMargin: `${margin}px` },
  );
  observer.observe(element);
  return () => observer.disconnect();
}
