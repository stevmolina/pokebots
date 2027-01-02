// Guides and news articles whose address held the old product name. Each old address moves for good:
// the page, its Markdown copy, its preview image and its artwork, so shared links and search results
// keep working. A removed article moves to the live page closest to it.

import { movedPermanently } from "./moved-content";

const MOVED_ARTICLES = new Map([
  ["guides/openbot-101", "guides/pokebots-101"],
  ["guides/wtf-is-openbot", "guides/wtf-is-pokebots"],
  ["guides/openbot-marketplace", "guides/pokebots-marketplace"],
  ["guides/install-openbot-vps", "guides/install-pokebots-vps"],
  ["guides/openbot-hosted-servers", "guides/install-pokebots-vps"],
  ["news/introducing-openbot", "guides/wtf-is-pokebots"],
]);

const ARTICLE_ADDRESS =
  /^\/(guides|news)\/(og\/|art\/(?:featured|card|article)\/)?([a-z0-9-]+)(\.md|\.png|\.webp)?\/?$/u;

export function renamedContentRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const [, collection = "", folder = "", slug = "", extension = ""] = ARTICLE_ADDRESS.exec(url.pathname) ?? [];
  const moved = MOVED_ARTICLES.get(`${collection}/${slug}`);
  if (!moved) return null;
  const [newCollection = "", newSlug = ""] = moved.split("/");
  return movedPermanently(`/${newCollection}/${folder}${newSlug}${extension}${url.search}`);
}
