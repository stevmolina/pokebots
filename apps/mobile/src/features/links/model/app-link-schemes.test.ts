import { createMobileConnectUrl, parseMobileConnectUrl } from "@pokebots/contracts/mobile-connect";
import { describe, expect, it } from "vitest";
import { isCompanySignInReturn } from "../../auth/model/company-sign-in-return";
import { acceptDevelopmentConnectLink, takeMobileConnectLink } from "../../auth/model/development-connect-link";
import { isLiveActivityLink } from "../../live-activity/model/live-activity-link";
import { isMessagingInstallReturn, messagingInstallGrant } from "../../servers/model/connectors";
import { isIncomingShareLink } from "../../share/model/share-link";

const schemes = ["pokebots", "openbot"];

describe("the phone reads both link schemes", () => {
  it("for the links that open a screen", () => {
    for (const scheme of schemes) {
      expect(isLiveActivityLink(`${scheme}://live-activity?list=1`)).toBe(true);
      expect(isIncomingShareLink(`${scheme}://expo-sharing`)).toBe(true);
    }
    expect(isIncomingShareLink("https://expo-sharing")).toBe(false);
  });

  it("for the returns of a sign-in, with the same nonce rule", () => {
    for (const scheme of schemes) {
      expect(isCompanySignInReturn(`${scheme}://company-sign-in?code=c&state=s`)).toBe(true);
      const url = `${scheme}://slack-workspace?nonce=n1&grant=g1`;
      expect(isMessagingInstallReturn(url)).toBe(true);
      expect(messagingInstallGrant("slack", url, "n1")).toEqual({ nonce: "n1", grant: "g1" });
      expect(messagingInstallGrant("slack", url, "other")).toBeNull();
      expect(messagingInstallGrant("discord", url, "n1")).toBeNull();
    }
    expect(isCompanySignInReturn("pokebots://company-sign-in-other")).toBe(false);
    expect(isMessagingInstallReturn("pokebots://slack-workspace-other")).toBe(false);
  });

  it("for a pairing code, and still writes the scheme that installed phones scan", () => {
    const payload = { apiUrl: "http://127.0.0.1:8787", ticket: "t".repeat(32) };
    const code = createMobileConnectUrl(payload);
    expect(code.startsWith("openbot://mobile-connect?")).toBe(true);
    expect(parseMobileConnectUrl(code.replace("openbot:", "pokebots:"))).toEqual(payload);
    const development = createMobileConnectUrl({ ...payload, host: { hostId: "h", fingerprint: "f".repeat(43) } });
    expect(acceptDevelopmentConnectLink(development.replace("openbot:", "pokebots:"), true)).toBe(true);
    expect(takeMobileConnectLink()).toContain("pokebots://mobile-connect");
  });
});
