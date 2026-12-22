import type { HostUpdateStatus } from "@pokebots/contracts/ipc";
import { toast } from "@pokebots/ui";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import type { HostRestartView } from "../updates/host-restart-toast";
import {
  checkServerUpdate,
  followsServerUpdate,
  offerServerUpdate,
  openServerUpdate,
  ServerUpdateDialogHost,
  type ServerUpdateTarget,
  serverUpdateBadge,
  serverUpdateRows,
  showServerUpdate,
} from "./server-update-flow";

function makeStatus(overrides: Partial<HostUpdateStatus> = {}): HostUpdateStatus {
  return {
    phase: "available",
    currentVersion: "0.72.0",
    availableVersion: "0.73.0",
    progress: null,
    errorCode: null,
    remoteUpdates: "allowed",
    autoDownload: true,
    autoInstall: false,
    restart: null,
    ...overrides,
  };
}

function makeHost(id: string, overrides: Partial<HostRestartView> = {}): HostRestartView {
  return {
    id,
    name: "Personal VPS",
    online: true,
    restart: null,
    version: "0.73.0",
    ...overrides,
  };
}

describe("ServerUpdateDialogHost auto-hide", () => {
  let successSpy: ReturnType<typeof vi.spyOn>;
  let dismissSpy: ReturnType<typeof vi.spyOn>;
  const activeServerIds: string[] = [];

  beforeEach(() => {
    dismissSpy = vi.spyOn(toast, "dismiss").mockImplementation(() => "");
    successSpy = vi.spyOn(toast, "success").mockImplementation(() => "");
    vi.spyOn(toast, "error").mockImplementation(() => "");
  });

  afterEach(() => {
    // Clean up any active flows left in module state by removing their hosts.
    if (activeServerIds.length > 0) {
      render(() => (
        <StaticI18nProvider locale="en">
          <ServerUpdateDialogHost hosts={[]} />
        </StaticI18nProvider>
      ));
      activeServerIds.length = 0;
    }
  });

  function mountHost(initialHosts: HostRestartView[]) {
    const [hosts, setHosts] = createSignal<readonly HostRestartView[]>(initialHosts);
    render(() => (
      <StaticI18nProvider locale="en">
        <ServerUpdateDialogHost hosts={hosts()} />
      </StaticI18nProvider>
    ));
    return { setHosts };
  }

  function makeTarget(serverId: string, calls: Partial<ServerUpdateTarget["calls"]> = {}): ServerUpdateTarget {
    activeServerIds.push(serverId);
    return {
      serverId,
      name: "Personal VPS",
      canManage: true,
      calls: {
        getUpdateStatus: calls.getUpdateStatus ?? vi.fn(async () => makeStatus()),
        checkForUpdate: calls.checkForUpdate ?? vi.fn(async () => makeStatus()),
        startUpdate:
          calls.startUpdate ??
          vi.fn(async (mode) =>
            makeStatus({
              phase: mode === "now" ? "installing" : "ready",
              progress: 100,
              restart: {
                requestedBy: "Steven",
                mode: mode === "now" ? "now" : "when-idle",
                waitingFor: mode === "now" ? [] : ["agent-turn"],
              },
            }),
          ),
        cancelUpdate:
          calls.cancelUpdate ?? vi.fn(async () => makeStatus({ phase: "ready", progress: 100, restart: null })),
      },
    };
  }

  it("checks the active server on entry without showing a dialog or starting an update", async () => {
    const target = makeTarget("active-on-entry");
    await offerServerUpdate(target);
    expect(target.calls.getUpdateStatus).toHaveBeenCalledOnce();
    expect(serverUpdateRows().find((row) => row.serverId === target.serverId)?.state).toBe("available");
    expect(followsServerUpdate(target.serverId)).toBe(false);
    expect(target.calls.startUpdate).not.toHaveBeenCalled();
    await offerServerUpdate(null);
  });

  it("keeps offers, failures and disabled servers separate without starting an update", async () => {
    const offer = makeTarget("row-offer");
    const failed = makeTarget("row-failure", {
      getUpdateStatus: async () => makeStatus({ phase: "error", errorCode: "install_failed" }),
    });
    await checkServerUpdate(offer);
    await checkServerUpdate(failed);
    const rows = () => serverUpdateRows().filter((row) => row.serverId.startsWith("row-"));
    expect(rows()).toMatchObject([
      { serverId: offer.serverId, state: "available", opensHere: true },
      { serverId: failed.serverId, state: "failed", opensHere: false },
    ]);
    await checkServerUpdate(
      makeTarget(offer.serverId, {
        getUpdateStatus: async () => makeStatus({ remoteUpdates: "disabled" }),
      }),
    );
    expect(rows().map((row) => row.serverId)).toEqual([failed.serverId]);
    expect(offer.calls.startUpdate).not.toHaveBeenCalled();
    expect(failed.calls.startUpdate).not.toHaveBeenCalled();
  });

  it("automatically hides the dialog when starting an update and keeps tracking it", async () => {
    const serverId = "srv-auto-hide-start";
    const runningStatus = makeStatus({
      phase: "installing",
      progress: 100,
      restart: { requestedBy: "Steven", mode: "when-idle", waitingFor: [] },
    });
    const completedStatus = makeStatus({
      phase: "up-to-date",
      currentVersion: "0.73.0",
      availableVersion: null,
      restart: null,
    });
    let currentStatus = makeStatus({ phase: "ready", progress: 100 });
    const target = makeTarget(serverId, {
      getUpdateStatus: vi.fn(async () => currentStatus),
      startUpdate: vi.fn(async () => {
        currentStatus = runningStatus;
        return runningStatus;
      }),
    });

    const { setHosts } = mountHost([makeHost(serverId)]);
    openServerUpdate(target, currentStatus);

    expect(await screen.findByText("Update Personal VPS")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restart when idle" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(followsServerUpdate(serverId)).toBe(true);
    expect(serverUpdateBadge(serverId)).toEqual({ version: "0.73.0", running: true });

    // Reopening from the sidebar keeps the dialog open so the user can inspect progress.
    await showServerUpdate(serverId);
    expect(await screen.findByText("Updating Personal VPS")).toBeInTheDocument();
    expect(dismissSpy).toHaveBeenCalledWith(`server-update:${serverId}`);

    // Hide manually, then simulate host going offline and coming back on 0.73.0.
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    setHosts([makeHost(serverId, { online: false, restart: "restarting" })]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    currentStatus = completedStatus;
    setHosts([makeHost(serverId, { online: true, restart: null })]);

    await waitFor(() => {
      expect(followsServerUpdate(serverId)).toBe(false);
    });
    await waitFor(() => {
      expect(successSpy).toHaveBeenCalled();
    });
  });

  it("automatically hides the dialog when clicking Restart now on a waiting update", async () => {
    const serverId = "srv-auto-hide-restart-now";
    const waitingStatus = makeStatus({
      phase: "ready",
      progress: 100,
      restart: { requestedBy: "Steven", mode: "when-idle", waitingFor: ["agent-turn"] },
    });
    const installingStatus = makeStatus({
      phase: "installing",
      progress: 100,
      restart: { requestedBy: "Steven", mode: "now", waitingFor: [] },
    });
    let currentStatus = waitingStatus;
    const target = makeTarget(serverId, {
      getUpdateStatus: vi.fn(async () => currentStatus),
      startUpdate: vi.fn(async () => {
        currentStatus = installingStatus;
        return installingStatus;
      }),
    });

    mountHost([makeHost(serverId)]);
    openServerUpdate(target, waitingStatus);

    expect(await screen.findByText("Updating Personal VPS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart now" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(followsServerUpdate(serverId)).toBe(true);
    expect(serverUpdateBadge(serverId)).toEqual({ version: "0.73.0", running: true });
  });

  it("keeps the dialog open when Cancel restart succeeds or when startUpdate fails", async () => {
    const serverId = "srv-keep-open";
    const cancelServerId = "srv-cancel-stays-open";
    const offerStatus = makeStatus({ phase: "ready", progress: 100 });
    const waitingStatus = makeStatus({
      phase: "ready",
      progress: 100,
      restart: { requestedBy: "Steven", mode: "when-idle", waitingFor: ["agent-turn"] },
    });
    const startUpdate = vi
      .fn<ServerUpdateTarget["calls"]["startUpdate"]>()
      .mockRejectedValueOnce(new Error("Host busy"));
    const target = makeTarget(serverId, {
      getUpdateStatus: vi.fn(async () => offerStatus),
      startUpdate,
      cancelUpdate: vi.fn(async () => offerStatus),
    });

    mountHost([makeHost(serverId), makeHost(cancelServerId)]);
    openServerUpdate(target, offerStatus);

    expect(await screen.findByText("Update Personal VPS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart when idle" }));

    expect(await screen.findByText("Host busy")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    // Cancel restart on a waiting update returns to the offer without hiding.
    const cancelTarget = makeTarget(cancelServerId, {
      getUpdateStatus: vi.fn(async () => waitingStatus),
      cancelUpdate: vi.fn(async () => offerStatus),
    });
    openServerUpdate(cancelTarget, waitingStatus);

    expect(await screen.findByText("Updating Personal VPS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel restart" }));

    expect(await screen.findByText("Update Personal VPS")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("keeps the dialog open when startUpdate returns install_failed", async () => {
    const serverId = "srv-install-failed";
    const offerStatus = makeStatus({ phase: "ready", progress: 100 });
    const failedStatus = makeStatus({
      phase: "error",
      errorCode: "install_failed",
      restart: null,
    });
    const target = makeTarget(serverId, {
      getUpdateStatus: vi.fn(async () => offerStatus),
      startUpdate: vi.fn(async () => failedStatus),
    });

    mountHost([makeHost(serverId)]);
    openServerUpdate(target, offerStatus);

    expect(await screen.findByText("Update Personal VPS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart when idle" }));

    expect(await screen.findByText("Personal VPS did not update")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
