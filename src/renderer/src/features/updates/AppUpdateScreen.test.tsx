import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { AppUpdateScreen } from "@pokebots/ui/features/updates/AppUpdateScreen";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { expect, it, vi } from "vitest";

function showScreen(phase: UpdateStatus["phase"]) {
  const onUpdate = vi.fn(async () => {});
  const onDismiss = vi.fn();
  const status: UpdateStatus = {
    phase,
    currentVersion: "1.0.0",
    availableVersion: "1.1.0",
    progress: null,
    checkedAt: null,
    message: null,
    errorCode: null,
  };
  const { container } = render(() => <AppUpdateScreen status={status} onUpdate={onUpdate} onDismiss={onDismiss} />);
  return { container, onUpdate, onDismiss };
}

it("keeps the restart button and offers background mode at once", () => {
  const { container, onDismiss } = showScreen("installing");
  expect(container.textContent).not.toContain("1.1.0");
  expect(screen.getByRole("button", { name: /Restarting/ })).toBeDisabled();
  fireEvent.click(screen.getByText("Continue in background"));
  expect(onDismiss).toHaveBeenCalledOnce();
});

it.each(["ready", "error"] as const)("runs the primary action when %s", (phase) => {
  const { onUpdate } = showScreen(phase);
  fireEvent.click(screen.getByRole("button", { name: phase === "ready" ? "Restart to update" : "Retry" }));
  expect(onUpdate).toHaveBeenCalledOnce();
});
