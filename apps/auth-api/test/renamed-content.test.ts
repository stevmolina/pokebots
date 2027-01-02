import { describe, expect, it } from "vitest";
import { GUIDES_COLLECTION } from "../src/lib/guides";
import { NEWS_COLLECTION } from "../src/lib/news";
import { renamedContentRedirect } from "../src/server/renamed-content";

const redirectOf = (path: string, method = "GET") =>
  renamedContentRedirect(new Request(`https://api.pokebots.xyz${path}`, { method }));

describe("moved article addresses", () => {
  it.each([
    ["/guides/openbot-101", "/guides/pokebots-101"],
    ["/guides/openbot-101/", "/guides/pokebots-101"],
    ["/guides/wtf-is-openbot.md", "/guides/wtf-is-pokebots.md"],
    ["/guides/og/openbot-marketplace.png", "/guides/og/pokebots-marketplace.png"],
    ["/guides/art/card/openbot-101.webp", "/guides/art/card/pokebots-101.webp"],
    ["/guides/art/featured/wtf-is-openbot.webp", "/guides/art/featured/wtf-is-pokebots.webp"],
    ["/guides/art/article/openbot-marketplace.webp", "/guides/art/article/pokebots-marketplace.webp"],
    ["/guides/openbot-101?ref=x", "/guides/pokebots-101?ref=x"],
    ["/guides/install-openbot-vps", "/guides/install-pokebots-vps"],
    ["/guides/art/card/install-openbot-vps.webp", "/guides/art/card/install-pokebots-vps.webp"],
    ["/guides/openbot-hosted-servers.md", "/guides/install-pokebots-vps.md"],
    ["/news/introducing-openbot", "/guides/wtf-is-pokebots"],
    ["/news/og/introducing-openbot.png", "/guides/og/wtf-is-pokebots.png"],
  ])("moves %s for good", (from, to) => {
    const response = redirectOf(from);

    expect(response?.status).toBe(301);
    expect(response?.headers.get("location")).toBe(to);
  });

  it("moves each old address to an article that exists", () => {
    const live = [
      ...GUIDES_COLLECTION.articles.map((guide) => `/guides/${guide.slug}`),
      ...NEWS_COLLECTION.articles.map((article) => `/news/${article.slug}`),
    ];

    for (const old of [
      "/guides/openbot-101",
      "/guides/wtf-is-openbot",
      "/guides/openbot-marketplace",
      "/guides/install-openbot-vps",
      "/guides/openbot-hosted-servers",
      "/news/introducing-openbot",
    ]) {
      expect(live).not.toContain(old);
      expect(live).toContain(redirectOf(old)?.headers.get("location"));
    }
  });

  it.each(["/guides/pokebots-101", "/guides/install-pokebots-vps", "/guides", "/news", "/news/openbot-101"])(
    "leaves %s alone",
    (path) => {
      expect(redirectOf(path)).toBeNull();
    },
  );

  it("leaves a form submission alone", () => {
    expect(redirectOf("/guides/openbot-101", "POST")).toBeNull();
  });
});
