import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { render, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

const observers = new Set<ScrollObserver>();

/** An observer that reports only when the test scrolls. */
class ScrollObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "0px";
  readonly thresholds = [0];
  readonly scrollMargin = "0px";
  readonly #targets = new Set<Element>();
  constructor(private readonly callback: IntersectionObserverCallback) {
    observers.add(this);
  }
  observe(target: Element): void {
    this.#targets.add(target);
  }
  unobserve(target: Element): void {
    this.#targets.delete(target);
  }
  disconnect(): void {
    this.#targets.clear();
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  report(isIntersecting: boolean): void {
    const entries = [...this.#targets].map((target) => {
      const bounds = target.getBoundingClientRect();
      return {
        target,
        isIntersecting,
        intersectionRatio: isIntersecting ? 1 : 0,
        time: 0,
        boundingClientRect: bounds,
        intersectionRect: bounds,
        rootBounds: null,
      };
    });
    this.callback(entries, this);
  }
}

function scroll(isIntersecting: boolean) {
  for (const observer of observers) observer.report(isIntersecting);
}

afterEach(() => {
  observers.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stops the portrait of a working agent while it is off screen", async () => {
  vi.stubGlobal("IntersectionObserver", ScrollObserver);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const { container } = render(() => <AgentAvatar seed="agent" mood="working" motion="idle" />);
  const animated = () => container.querySelector(".pokebots-portrait")?.getAttribute("data-animate");

  await waitFor(() => expect(animated()).toBe("true"));
  scroll(false);
  await waitFor(() => expect(animated()).toBeNull());
  scroll(true);
  await waitFor(() => expect(animated()).toBe("true"));
});
