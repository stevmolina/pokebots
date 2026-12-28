import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listMobileAccounts,
  logoutMobileSession,
  readMobileSession,
  setAddingAccount,
  switchMobileAccount,
  validateMobileSession,
  verifyMobileEmailCode,
} from "./mobile-auth";

const { store, request } = vi.hoisted(() => ({ store: new Map<string, string>(), request: vi.fn() }));
vi.mock("expo-device", () => ({ deviceName: "test" }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => "test-phone" }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("@/shared/lib/app-brand", () => ({ BRAND_ACCOUNT_API_URL: "https://accounts.example.org" }));
vi.mock("@/shared/lib/text", () => ({ currentText: () => ({ t: (key: string) => key }) }));
vi.mock("@/shared/lib/platform", () => ({ isAndroid: false, isIOS: true }));
vi.mock("../../support/model/logged-fetch", () => ({ fetch: request }));
vi.mock("../../../shared/lib/locked-keychain", () => ({
  getItemAsync: async (key: string) => store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => store.set(key, value),
  deleteItemAsync: async (key: string) => store.delete(key),
}));

const login = (id: string) => ({
  apiUrl: "https://accounts.example.org",
  sessionToken: `mock-${id}`,
  signIn: "email" as const,
  user: { id, email: `${id}@example.org`, name: null, avatarUrl: null, analyticsEnabled: null },
});
const a = login("a");
const b = login("b");
const activeKey = "openbot.mobile.session.v1";
async function addSecond() {
  expect(setAddingAccount(a)).toBe(true);
  request.mockResolvedValueOnce(Response.json(b));
  return verifyMobileEmailCode("test", "ABCDEFGH");
}

describe("phone accounts", () => {
  beforeEach(() => {
    store.clear();
    store.set(activeKey, JSON.stringify(a));
    request.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    setAddingAccount(null);
  });
  it("keeps the previous single login after cancellation and refuses unsolicited replacement", async () => {
    setAddingAccount(a);
    setAddingAccount(null);
    await expect(verifyMobileEmailCode("test", "ABCDEFGH")).rejects.toThrow("alreadySignedIn");
    expect(await readMobileSession()).toEqual(a);
  });
  it("restores both logins and rejects a switch from a stale screen", async () => {
    await addSecond();
    expect(await readMobileSession()).toEqual(b);
    expect((await listMobileAccounts()).map((item) => item.user.id)).toEqual(["b", "a"]);
    request.mockResolvedValueOnce(Response.json(a.user));
    expect(await switchMobileAccount(b, a)).toEqual(a);
    await expect(switchMobileAccount(b, b)).rejects.toThrow("switchFailed");
    expect(await readMobileSession()).toEqual(a);
    expect(await listMobileAccounts()).not.toContainEqual(expect.objectContaining({ sessionToken: expect.anything() }));
  });
  it("refuses a revoked saved login before opening its workspace", async () => {
    await addSecond();
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(switchMobileAccount(b, a)).rejects.toThrow();
    expect(await readMobileSession()).toEqual(b);
    expect(await listMobileAccounts()).toHaveLength(1);
  });
  it("a late unauthorized response cannot remove the new login", async () => {
    await addSecond();
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await validateMobileSession(a)).toBeNull();
    expect(await readMobileSession()).toEqual(b);
    expect(await listMobileAccounts()).toHaveLength(1);
  });
  it("keeps the first account after signing out the second", async () => {
    await addSecond();
    await logoutMobileSession(b);
    expect(await readMobileSession()).toEqual(a);
    expect(await listMobileAccounts()).toHaveLength(1);
  });
  it("keeps other accounts after a profile refresh and ignores a late refresh", async () => {
    await addSecond();
    request.mockResolvedValueOnce(Response.json({ ...a.user, name: "old" }));
    await validateMobileSession(a);
    expect(await readMobileSession()).toEqual(b);
    request.mockResolvedValueOnce(Response.json({ ...b.user, name: "new" }));
    await validateMobileSession(b);
    expect((await readMobileSession())?.user.name).toBe("new");
    request.mockResolvedValueOnce(Response.json(a.user));
    expect(await switchMobileAccount(b, a)).toEqual(a);
  });
  it("replacing one login never duplicates it or drops a different account", async () => {
    await addSecond();
    setAddingAccount(b);
    const replaced = { ...a, sessionToken: "mock-new" };
    request.mockResolvedValueOnce(Response.json(replaced));
    await verifyMobileEmailCode("test", "ABCDEFGH");
    expect(await readMobileSession()).toEqual(replaced);
    expect((await listMobileAccounts()).map((item) => item.user.id)).toEqual(["a", "b"]);
  });
  it("a lock reset removes every account", async () => {
    await addSecond();
    await logoutMobileSession(b, true);
    expect(await readMobileSession()).toBeNull();
    expect(await listMobileAccounts()).toEqual([]);
  });
});
