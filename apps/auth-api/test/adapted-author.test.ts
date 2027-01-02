import { describe, expect, it } from "vitest";
import { articleHead } from "../src/lib/content-metadata";
import { GUIDES_COLLECTION } from "../src/lib/guides";
import { NEWS_COLLECTION } from "../src/lib/news";

const structuredAuthor = (collection: typeof GUIDES_COLLECTION | typeof NEWS_COLLECTION, slug: string) => {
  const article = collection.articles.find((entry) => entry.slug === slug);
  if (!article) throw new Error(`No article ${slug}`);
  return JSON.stringify(articleHead(collection, article, "https://pokebots.xyz/"));
};

describe("author of an adapted article", () => {
  it("does not name the original author as the person who wrote the changed text", () => {
    const head = structuredAuthor(GUIDES_COLLECTION, "pokebots-101");
    expect(head).toContain("Pokebots, adapted from Norbert Bodziony");
    expect(head).not.toContain('"@type":"Person"');
  });

  it("keeps the author of an unchanged article", () => {
    expect(structuredAuthor(NEWS_COLLECTION, "channels-put-agents-in-one-room")).toContain(
      '{"@type":"Person","name":"Norbert Bodziony"}',
    );
  });
});
