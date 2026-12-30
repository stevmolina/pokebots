import type * as SecureStore from "expo-secure-store";
import { create } from "zustand";

const key = "openbot.mobile.all-machines.v1";

/**
 * Whether home shows All machines: one list of the agents of every joined server, as the desktop
 * sidebar does. A server chip or a tile of the Machines grid opens one server again. Only that
 * explicit choice leaves All machines. The choice stays on this phone.
 */
export function createAllMachinesPreference(storage: Pick<typeof SecureStore, "getItemAsync" | "setItemAsync">) {
  const useAllMachines = create<{ on: boolean; ready: boolean }>(() => ({ on: true, ready: false }));

  async function loadAllMachines(): Promise<void> {
    if (useAllMachines.getState().ready) return;
    try {
      const stored = await storage.getItemAsync(key);
      if (!useAllMachines.getState().ready) useAllMachines.setState({ on: stored !== "false" });
    } catch {
      // Keep the default if storage is unavailable.
    } finally {
      useAllMachines.setState({ ready: true });
    }
  }

  function setAllMachines(on: boolean): void {
    useAllMachines.setState({ on, ready: true });
    storage.setItemAsync(key, String(on)).catch(() => undefined);
  }

  return { useAllMachines, loadAllMachines, setAllMachines };
}
