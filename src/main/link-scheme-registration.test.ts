import { describe, expect, it } from "vitest";
import { type LinkSchemeApp, registerLinkSchemes } from "./link-scheme-registration";

/** A computer's scheme handlers: `openbot` starts with the named owner, and "" means none. */
function computer(pokebotsOwner: string, refused: string[] = []) {
  const owners = new Map([["openbot", pokebotsOwner]]);
  const registered: string[] = [];
  const app: LinkSchemeApp = {
    setAsDefaultProtocolClient: (scheme) => {
      registered.push(scheme);
      if (refused.includes(scheme)) return false;
      owners.set(scheme, "Pokebots");
      return true;
    },
    isDefaultProtocolClient: (scheme) => owners.get(scheme) === "Pokebots",
    getApplicationNameForProtocol: (url) => owners.get(url.replace("://", "")) ?? "",
    removeAsDefaultProtocolClient: (scheme) => owners.delete(scheme),
  };
  return { app, registered, owners };
}

describe("registerLinkSchemes", () => {
  it("never takes openbot from the official app in a Pokebots build", () => {
    const mac = computer("the official app");
    expect(registerLinkSchemes(mac.app, "pokebots")).toEqual([]);
    expect(mac.registered).toEqual(["pokebots"]);
    expect(mac.owners.get("openbot")).toBe("the official app");
  });
  it("opens released links in a Pokebots build when no app handles them", () => {
    const mac = computer("");
    registerLinkSchemes(mac.app, "pokebots");
    expect(mac.registered).toEqual(["pokebots", "openbot"]);
  });
  it("does not take openbot while the official app is installed, also when no app handles it", () => {
    const mac = computer("");
    registerLinkSchemes(mac.app, "pokebots", true);
    expect(mac.registered).toEqual(["pokebots"]);
  });
  it("gives openbot up when an earlier start took it and the official app is installed", () => {
    const mac = computer("Pokebots");
    expect(registerLinkSchemes(mac.app, "pokebots", true)).toEqual([]);
    expect(mac.registered).toEqual(["pokebots"]);
    expect(mac.owners.has("openbot")).toBe(false);
  });
  it("writes its own openbot handler again, as Windows needs after a move", () => {
    const pc = computer("Pokebots");
    registerLinkSchemes(pc.app, "pokebots");
    expect(pc.registered).toEqual(["pokebots", "openbot"]);
  });
  it("keeps both schemes in the build with the released identity", () => {
    const mac = computer("Another app");
    registerLinkSchemes(mac.app, "released");
    expect(mac.registered).toEqual(["pokebots", "openbot"]);
  });
  it("leaves openbot alone in a desktop beta, also when no app handles it", () => {
    const pc = computer("");
    registerLinkSchemes(pc.app, "beta");
    expect(pc.registered).toEqual(["pokebots"]);
  });
  it("returns the schemes that the system refused", () => {
    expect(registerLinkSchemes(computer("", ["openbot"]).app, "pokebots")).toEqual(["openbot"]);
  });
});
