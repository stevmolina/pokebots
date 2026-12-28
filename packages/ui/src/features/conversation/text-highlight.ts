/**
 * A `::highlight()` rule that applies to every element makes the browser work out one more style for each
 * element of each new chat row, also while nothing is highlighted. So each rule applies only inside an
 * element that has the mark of its highlight, and that mark is there only while the highlight shows.
 */
export interface TextHighlight {
  /** The name in `::highlight()`. */
  name: string;
  /** The attribute that the rule of the highlight looks for. */
  mark: `data-${string}`;
}

const markedElements = new Map<string, Element[]>();

/** Gives `false` when the browser has no highlights or there is nothing to highlight. */
export function showTextHighlight(highlight: TextHighlight, ranges: readonly Range[], priority = 0): boolean {
  clearTextHighlight(highlight);
  const registry = globalThis.CSS?.highlights;
  if (!registry || ranges.length === 0) return false;
  const painted = new Highlight(...ranges);
  painted.priority = priority;
  registry.set(highlight.name, painted);
  const elements = ranges.flatMap(({ commonAncestorContainer: node }) => {
    const element = node instanceof Element ? node : node.parentElement;
    return element ? [element] : [];
  });
  for (const element of elements) element.setAttribute(highlight.mark, "");
  markedElements.set(highlight.name, elements);
  return true;
}

export function clearTextHighlight(highlight: TextHighlight): void {
  globalThis.CSS?.highlights?.delete(highlight.name);
  for (const element of markedElements.get(highlight.name) ?? []) element.removeAttribute(highlight.mark);
  markedElements.delete(highlight.name);
}
