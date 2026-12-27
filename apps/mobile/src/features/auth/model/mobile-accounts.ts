import type { MobileSession } from "../api/mobile-auth";

export type MobileAccount = Pick<MobileSession, "apiUrl" | "user">;

export function accountKey(account: MobileAccount): string {
  return JSON.stringify([account.apiUrl, account.user.id]);
}

/** One login per account. The first is active and the rest are in last-used order. */
export function activateAccount(accounts: MobileSession[], session: MobileSession): MobileSession[] {
  return [session, ...accounts.filter((item) => accountKey(item) !== accountKey(session))];
}

/** Old bundles still see an ordinary active session. One keychain write switches both sides. */
export function encodeAccounts([active, ...others]: MobileSession[]): string | null {
  if (!active) return null;
  return JSON.stringify(others.length ? { ...active, otherAccounts: others } : active);
}

export function decodeAccounts(value: unknown, decode: (value: unknown) => MobileSession): MobileSession[] {
  const active = decode(value);
  const accounts = [active];
  if (value && typeof value === "object" && "otherAccounts" in value && Array.isArray(value.otherAccounts)) {
    for (const entry of value.otherAccounts) {
      try {
        const session = decode(entry);
        if (!accounts.some((item) => accountKey(item) === accountKey(session))) accounts.push(session);
      } catch {
        // A damaged secondary login cannot invalidate the active account.
      }
    }
  }
  return accounts;
}
