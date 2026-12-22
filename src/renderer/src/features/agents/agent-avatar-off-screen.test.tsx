import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { render, waitFor } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stops the portrait of a working agent while it is off screen", async () => {
  let report: ((isIntersecting: boolean) => void) | undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        report = (isIntersecting) =>
          callback(
            targets.map((target) => ({ target, isIntersecting }) as unknown as IntersectionObserverEntry),
            this as unknown as IntersectionObserver,
          );
        const targets: Element[] = [];
        this.observe = (target) => targets.push(target);
      }
      observe: (target: Element) => void;
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const { container } = render(() => <AgentAvatar seed="agent" mood="working" motion="idle" />);
  const animated = () => container.querySelector(".pokebots-portrait")?.getAttribute("data-animate");

  await waitFor(() => expect(animated()).toBe("true"));
  report?.(false);
  await waitFor(() => expect(animated()).toBeNull());
  report?.(true);
  await waitFor(() => expect(animated()).toBe("true"));
});
