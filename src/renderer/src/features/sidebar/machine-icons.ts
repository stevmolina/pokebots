import { createSignal } from "solid-js";

// These are personal shortcuts. A shared server's logo and appearance stay unchanged.
export function createMachineIcons() {
  const [choices, setChoices] = createSignal(new Map<string, string | null>());
  const key = (id: string) => `sidebar.machine-icon.v1:${id}`;
  return {
    read(id: string) {
      const current = choices();
      if (current.has(id)) return current.get(id) ?? null;
      try {
        return window.localStorage.getItem(key(id));
      } catch {
        return null;
      }
    },
    write(id: string, icon: string | null) {
      setChoices((old) => new Map(old).set(id, icon));
      try {
        if (icon === null) window.localStorage.removeItem(key(id));
        else window.localStorage.setItem(key(id), icon);
      } catch {
        // Private browsing can block storage. Keep the selection for this session.
      }
    },
  };
}
