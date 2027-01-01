import { createAgentTemplateShareUrl } from "@pokebots/contracts/agent-template-links";
import {
  createEntityShareUrl,
  createPokebotsEntityUrl,
  createWebAppEntityPath,
  entityLinkFromWebAppSearch,
  isEntityLinkUrl,
  parseEntityLinkUrl,
} from "@pokebots/contracts/entity-links";
import { createInviteUrl } from "@pokebots/contracts/invite-links";
import { WEB_BUTTON_LINK_SCHEME } from "@pokebots/contracts/link-schemes";
import { createMarketplaceShareUrl } from "@pokebots/contracts/marketplace-links";
import { createPluginShareUrl } from "@pokebots/contracts/plugin-links";
import { describe, expect, it } from "vitest";
import { findDeepLink, parseDeepLink } from "./deep-link-router";

const SERVER_UUID = "11111111-2222-4333-8444-555555555555";
const SECRET_32 = "abcdefghijklmnopqrstuvwxyzABCDEF";
const TEMPLATE_ID = "abcdefghijklmnopqrstuv";

describe("entity-links contract", () => {
  it("builds and parses server, bot, session, and channel links in web and custom-scheme forms", () => {
    const cases = [
      { serverId: SERVER_UUID, agentId: null, sessionId: null, channelId: null },
      { serverId: null, agentId: "agent-alpha", sessionId: null, channelId: null },
      { serverId: SERVER_UUID, agentId: "agent-alpha", sessionId: null, channelId: null },
      { serverId: SERVER_UUID, agentId: "agent-alpha", sessionId: "task-42", channelId: null },
      { serverId: SERVER_UUID, agentId: null, sessionId: null, channelId: "chan-ops" },
      { serverId: null, agentId: null, sessionId: null, channelId: "chan-ops" },
    ];

    for (const target of cases) {
      const shareUrl = createEntityShareUrl(target);
      expect(shareUrl.startsWith("https://app.pokebots.xyz/app?")).toBe(true);
      expect(parseEntityLinkUrl(shareUrl)).toEqual(target);

      const nativeUrl = createPokebotsEntityUrl(target);
      expect(nativeUrl.startsWith(`${WEB_BUTTON_LINK_SCHEME}://open?`)).toBe(true);
      expect(parseEntityLinkUrl(nativeUrl)).toEqual(target);

      const path = createWebAppEntityPath(target);
      expect(path.startsWith("/app?")).toBe(true);
      expect(entityLinkFromWebAppSearch(new URL(path, "https://app.pokebots.xyz").search)).toEqual(target);
    }
  });

  it("accepts openbot.run web origin, pokebots:// scheme, and ergonomic custom-scheme aliases", () => {
    expect(parseEntityLinkUrl(`https://openbot.run/app?host=${SERVER_UUID}&bot=coder&session=s1`)).toEqual({
      serverId: SERVER_UUID,
      agentId: "coder",
      sessionId: "s1",
      channelId: null,
    });
    expect(parseEntityLinkUrl(`pokebots://open?server=${SERVER_UUID}&agent=coder&thread=t1`)).toEqual({
      serverId: SERVER_UUID,
      agentId: "coder",
      sessionId: "t1",
      channelId: null,
    });
    expect(
      parseEntityLinkUrl("http://localhost:5173/app?host=local&bot=coder", { allowLocalDevelopmentOrigin: true }),
    ).toEqual({
      serverId: "local",
      agentId: "coder",
      sessionId: null,
      channelId: null,
    });
  });

  it("rejects empty, malformed, conflicting, or foreign-origin entity links", () => {
    const invalid = [
      "https://app.pokebots.xyz/app",
      "https://app.pokebots.xyz/app?session=s1",
      "https://app.pokebots.xyz/app?bot=a1&channel=c1",
      "https://app.pokebots.xyz/app?host=..&bot=a1",
      "https://app.pokebots.xyz/app?host=bad/id",
      `https://app.pokebots.xyz/app?host=${"a".repeat(129)}`,
      "https://app.pokebots.xyz/app?host=s1&host=s2",
      "https://app.pokebots.xyz/app?host=s1&unknown=1",
      "https://app.pokebots.xyz/app?host=s1#frag",
      "https://evil.example.com/app?host=s1",
      "https://app.pokebots.xyz/other?host=s1",
      "openbot://open",
      "openbot://open?session=s1",
      "openbot://other?host=s1",
    ];
    for (const url of invalid) {
      expect(isEntityLinkUrl(url)).toBe(false);
      expect(() => parseEntityLinkUrl(url)).toThrow();
    }
  });
});

describe("desktop deep-link-router entity links", () => {
  it("routes web and custom-scheme entity links without shadowing existing link types", () => {
    const webEntity = createEntityShareUrl({ serverId: SERVER_UUID, agentId: "bot-1", sessionId: "sess-9" });
    const nativeEntity = createPokebotsEntityUrl({ serverId: SERVER_UUID, agentId: "bot-1", sessionId: "sess-9" });

    expect(parseDeepLink(webEntity)).toEqual({
      kind: "entity",
      target: { serverId: SERVER_UUID, agentId: "bot-1", sessionId: "sess-9", channelId: null },
    });
    expect(parseDeepLink(nativeEntity)).toEqual({
      kind: "entity",
      target: { serverId: SERVER_UUID, agentId: "bot-1", sessionId: "sess-9", channelId: null },
    });
    expect(findDeepLink(["--flag", "not-a-link", nativeEntity])).toEqual({
      kind: "entity",
      target: { serverId: SERVER_UUID, agentId: "bot-1", sessionId: "sess-9", channelId: null },
    });

    // Existing link types must keep their exact precedence.
    const invite = createInviteUrl({
      apiUrl: "https://api.openbot.run/",
      serverId: SERVER_UUID,
      fingerprint: SECRET_32,
      token: SECRET_32,
    });
    expect(parseDeepLink(invite)?.kind).toBe("invite");
    expect(parseDeepLink(createPluginShareUrl("demo-plugin"))?.kind).toBe("plugin");
    expect(parseDeepLink(createAgentTemplateShareUrl(TEMPLATE_ID))?.kind).toBe("agent-template");
    expect(parseDeepLink(createMarketplaceShareUrl({ kind: "skill", id: "demo-skill" }))?.kind).toBe("marketplace");
    expect(parseDeepLink("openbot://mcp-auth?code=abc&state=xyz")?.kind).toBe("mcp-auth");
    expect(parseDeepLink("openbot://slack-workspace?nonce=n1&grant=g1")?.kind).toBe("slack-workspace");
    expect(parseDeepLink("openbot://discord-guild?nonce=n1&grant=g1")?.kind).toBe("discord-guild");
  });
});
