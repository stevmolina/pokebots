import { describe, expect, it } from "vitest";
import { GUIDES_COLLECTION } from "../src/lib/guides";
import { renamedContentRedirect } from "../src/server/renamed-content";

const redirectOf = (path: string, method = "GET") =>
  renamedContentRedirect(new Request(`https://api.pokebots.xyz${path}`, { method }));

describe("renamed guide addresses", () => {
  it.each([
    ["/guides/openbot-101", "/guides/pokebots-101"],
    ["/guides/openbot-101/", "/guides/pokebots-101"],
    ["/guides/wtf-is-openbot.md", "/guides/wtf-is-pokebots.md"],
    ["/guides/og/openbot-marketplace.png", "/guides/og/pokebots-marketplace.png"],
    ["/guides/art/card/openbot-101.webp", "/guides/art/card/pokebots-101.webp"],
    ["/guides/art/featured/wtf-is-openbot.webp", "/guides/art/featured/wtf-is-pokebots.webp"],
    ["/guides/art/article/openbot-marketplace.webp", "/guides/art/article/pokebots-marketplace.webp"],
    ["/guides/openbot-101?ref=x", "/guides/pokebots-101?ref=x"],
  ])("moves %s for good", (from, to) => {
    const response = redirectOf(from);

    expect(response?.status).toBe(301);
    expect(response?.headers.get("location")).toBe(to);
  });

  it("moves each old address to a guide that exists", () => {
    const slugs = GUIDES_COLLECTION.articles.map((guide) => guide.slug);

    for (const old of ["openbot-101", "wtf-is-openbot", "openbot-marketplace"]) {
      expect(slugs).not.toContain(old);
      expect(slugs).toContain(redirectOf(`/guides/${old}`)?.headers.get("location")?.replace("/guides/", ""));
    }
  });

  it.each(["/guides/pokebots-101", "/guides/install-openbot-vps", "/guides", "/news/openbot-101"])(
    "leaves %s alone",
    (path) => {
      expect(redirectOf(path)).toBeNull();
    },
  );

  it("leaves a form submission alone", () => {
    expect(redirectOf("/guides/openbot-101", "POST")).toBeNull();
  });
});
