import { describe, expect, it } from "vitest";
import { articleHead } from "../src/lib/content-metadata";
import { GUIDES_COLLECTION } from "../src/lib/guides";

const structuredAuthor = (slug: string) => {
  const article = GUIDES_COLLECTION.articles.find((entry) => entry.slug === slug);
  if (!article) throw new Error(`No guide ${slug}`);
  return JSON.stringify(articleHead(GUIDES_COLLECTION, article, "https://pokebots.xyz/"));
};

describe("author of an adapted article", () => {
  it("does not name the original author as the person who wrote the changed text", () => {
    const head = structuredAuthor("pokebots-101");
    expect(head).toContain("Pokebots, adapted from Norbert Bodziony");
    expect(head).not.toContain('"@type":"Person"');
  });

  it("keeps the author of an unchanged article", () => {
    expect(structuredAuthor("openbot-hosted-servers")).toContain('{"@type":"Person","name":"Norbert Bodziony"}');
  });
});
