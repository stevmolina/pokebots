import { useRef, useState } from "react";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** One request at a time, with its haptic and its error text. */
export function useRoomAction() {
  const { t, errorMessage } = useText();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
      void haptics.notification("success");
      return true;
    } catch (cause) {
      void haptics.notification("error");
      setError(errorMessage(cause, t("mobile.channel.room.failed")));
      return false;
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return { pending, error, setError, run };
}
