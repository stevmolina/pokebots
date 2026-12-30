import { describe, expect, it, vi } from "vitest";
import { createAllMachinesPreference } from "./all-machines-preference";

function preference(read: () => Promise<string | null>) {
  const write = vi.fn(async () => undefined);
  return { ...createAllMachinesPreference({ getItemAsync: read, setItemAsync: write }), write };
}

describe("the saved machine view", () => {
  it.each([null, "true", "obsolete"])("starts on All machines when storage has %s", async (saved) => {
    const { loadAllMachines, useAllMachines } = preference(async () => saved);
    await loadAllMachines();
    expect(useAllMachines.getState()).toEqual({ on: true, ready: true });
  });

  it("keeps a returning user's deliberate single-machine view", async () => {
    const { loadAllMachines, useAllMachines } = preference(async () => "false");
    await loadAllMachines();
    expect(useAllMachines.getState()).toEqual({ on: false, ready: true });
  });

  it("keeps All machines when secure storage is unavailable", async () => {
    const { loadAllMachines, useAllMachines } = preference(async () => {
      throw new Error("storage unavailable");
    });
    await loadAllMachines();
    expect(useAllMachines.getState()).toEqual({ on: true, ready: true });
  });

  it("retains a user's machine switch while saved state is loading", async () => {
    const pending = Promise.withResolvers<string | null>();
    const { loadAllMachines, setAllMachines, useAllMachines, write } = preference(() => pending.promise);
    const ready = loadAllMachines();
    setAllMachines(false);
    pending.resolve(null);
    await ready;
    expect(useAllMachines.getState()).toEqual({ on: false, ready: true });
    expect(write).toHaveBeenLastCalledWith("openbot.mobile.all-machines.v1", "false");

    setAllMachines(true);
    expect(useAllMachines.getState()).toEqual({ on: true, ready: true });
    expect(write).toHaveBeenLastCalledWith("openbot.mobile.all-machines.v1", "true");
  });
});
