import type { LocalAccessDesktopApi, LocalAccessStatus } from "@pokebots/contracts/ipc";

export interface MockLocalAccessOptions {
  /** The switch is on, but the listener does not start, as when the folder is not writable. */
  localAccessFails?: boolean;
}

export function createMockLocalAccess(options: MockLocalAccessOptions = {}): LocalAccessDesktopApi {
  let enabled = options.localAccessFails === true;
  const status = (): LocalAccessStatus => ({
    available: true,
    enabled,
    state: enabled ? (options.localAccessFails ? "failed" : "on") : "off",
  });
  return {
    get: async () => status(),
    setEnabled: async (next) => {
      enabled = next;
      return status();
    },
  };
}
