// Guides whose address held the old product name. Each old address moves for good: the page, its
// Markdown copy, its preview image and its artwork, so shared links and search results keep working.

import { movedPermanently } from "./moved-content";

const RENAMED_GUIDES = new Map([
  ["openbot-101", "pokebots-101"],
  ["wtf-is-openbot", "wtf-is-pokebots"],
  ["openbot-marketplace", "pokebots-marketplace"],
]);

const GUIDE_ADDRESS = /^\/guides\/(og\/|art\/(?:featured|card|article)\/)?([a-z0-9-]+)(\.md|\.png|\.webp)?\/?$/u;

export function renamedContentRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const [, folder = "", slug = "", extension = ""] = GUIDE_ADDRESS.exec(url.pathname) ?? [];
  const renamed = RENAMED_GUIDES.get(slug);
  return renamed ? movedPermanently(`/guides/${folder}${renamed}${extension}${url.search}`) : null;
}
