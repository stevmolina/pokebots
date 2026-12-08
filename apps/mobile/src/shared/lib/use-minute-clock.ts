import { useEffect, useState } from "react";

/** The time now, read again once a minute: a snooze ends by itself, and a working card counts its minutes. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
