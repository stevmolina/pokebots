import {
  elementScroll,
  measureElement as measureRowElement,
  observeElementOffset,
  observeElementRect,
  type VirtualItem,
  Virtualizer,
} from "@tanstack/virtual-core";
import { createEffect, createMemo, createSignal, createStore, onSettled, untrack } from "solid-js";

interface ChatVirtualizerOptions<TScrollElement extends Element, TItemElement extends Element> {
  count: () => number;
  getScrollElement: () => TScrollElement | null;
  estimateSize: (index: number) => number;
  getItemKey: (index: number) => string | number;
  keyVersion: () => unknown;
  scrollMargin: () => number;
  /** Whether the reader is following new messages instead of reading older ones. */
  stickToLatest?: () => boolean;
  /** The first nonempty page will jump to the latest row before paint. */
  openAtEnd?: () => boolean;
  /** True while an older page is in flight. */
  loadingOlder?: () => boolean;
  /**
   * Moves a following reader to the end, for a chat that animates the move. With it the virtualizer
   * does not jump to the end itself when a row is added or grows.
   */
  followLatest?: (element: TScrollElement) => void;
  onChange?: (virtualizer: Virtualizer<TScrollElement, TItemElement>) => void;
}

export interface ChatVirtualizer<TItemElement extends Element> {
  getVirtualItems: () => VirtualItem[];
  getTotalSize: () => number;
  isVirtualized: () => boolean;
  measureElement: (element: TItemElement | null) => void;
  scrollMargin: () => number;
  /**
   * Where a row starts in the scroll content: measured once the row has rendered, estimated before.
   * Read it with `getTotalSize`, which changes when a measurement does.
   */
  itemStart: (index: number) => number | undefined;
  /** Opens a row at the top of the list, rendered or not. A smooth scroll animates there. */
  scrollToIndex: (index: number, options?: { smooth?: boolean }) => void;
  /** Scrolls to a position in the scroll content. It replaces the target of an earlier `scrollToIndex`. */
  scrollToOffset: (offset: number) => void;
}

const STATIC_CHAT_LIMIT = 25;
/**
 * A virtual chat draws all its rows again when it becomes static. A send adds a row and a reply can
 * remove one, so a chat near the limit would change mode at each turn: the chat stops for a moment
 * and leaves the end. It becomes static again only when it is this many rows below the limit.
 */
const STATIC_CHAT_RETURN = 5;
const MAX_ITEM_SIZE_CACHE_ENTRIES = 500;
const SCROLL_END_THRESHOLD = 80;
/** The rows that a chat draws outside the visible part, on each side. */
const OVERSCAN_ROWS = 5;
/** How long the chat keeps the reader's row in place after an older page, for its rows and images to settle. */
const OLDER_PAGE_SETTLE_MS = 2000;

export function createChatVirtualizer<TScrollElement extends Element, TItemElement extends Element>(
  options: ChatVirtualizerOptions<TScrollElement, TItemElement>,
): ChatVirtualizer<TItemElement> {
  // The first rows only; the effect below tracks the count, keys and margin from here on.
  const initialCount = untrack(options.count);
  const [virtualItems, setVirtualItems] = createSignal<VirtualItem[]>(
    untrack(() => fallbackItems(initialCount, options.estimateSize, options.getItemKey, options.scrollMargin())),
  );
  const [totalSize, setTotalSize] = createSignal(initialCount * options.estimateSize(0));
  const stableItems = new Map<
    VirtualItem["key"],
    { element?: WeakRef<TItemElement>; item: VirtualItem; update: (next: VirtualItem) => void }
  >();
  // Within this threshold of the end, the virtualizer keeps the reader at the end when a row grows or
  // one is added. The rows end above the activity line, so a reader who scrolled up a little still
  // counts as at the end, and each growth of a streaming reply would move them down. Only a reader who
  // follows the latest message counts. It is set before each measurement and each change of rows.
  const syncScrollEndThreshold = (instance: Virtualizer<TScrollElement, TItemElement>): void => {
    instance.options.scrollEndThreshold = options.stickToLatest?.() === false ? -1 : SCROLL_END_THRESHOLD;
  };
  /* Keep the visible message in place while an older page and its measurements arrive. The
   * date marker can move to the new page, so anchor the message itself rather than its row.
   * A new scroll input selects a new anchor while the request is still running.
   */
  let releaseOlderPage: (() => void) | undefined;
  let reanchorFrame: number | undefined;
  let endPointerGesture: (() => void) | undefined;
  /* The key of the first row: an older page puts other rows before it. */
  let firstRowKey: VirtualItem["key"] | undefined;
  const holdReaderOnOlderPage = (scrollElement: TScrollElement): void => {
    const anchor = visibleRowAnchor(scrollElement, virtualizer.elementsCache.entries());
    if (!anchor) return;
    const keep = (): void => {
      const remaining = scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight;
      if (options.stickToLatest?.() || remaining <= SCROLL_END_THRESHOLD) {
        release();
        return;
      }
      const row = virtualizer.elementsCache.get(anchor.key);
      if (!row?.isConnected) return;
      const content = row.querySelector(".message-entry") ?? row;
      const top = content.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top;
      const shift = top - anchor.top;
      if (Math.abs(shift) >= 0.5) scrollElement.scrollTop += shift;
    };
    const resizeObserver = new ResizeObserver(keep);
    resizeObserver.observe(scrollElement);
    const root = anchor.element.parentElement;
    if (root) resizeObserver.observe(root);
    let frame = requestAnimationFrame(function tick() {
      keep();
      if (releaseOlderPage === release) frame = requestAnimationFrame(tick);
    });
    let timeout: ReturnType<typeof setTimeout>;
    const checkSettled = (): void => {
      if (options.loadingOlder?.()) timeout = setTimeout(checkSettled, OLDER_PAGE_SETTLE_MS);
      else release();
    };
    timeout = setTimeout(checkSettled, OLDER_PAGE_SETTLE_MS);
    const stopForInput = (): void => {
      release();
      if (reanchorFrame !== undefined) cancelAnimationFrame(reanchorFrame);
      reanchorFrame = requestAnimationFrame(() => {
        reanchorFrame = undefined;
        if (options.loadingOlder?.() && !releaseOlderPage && scrollElement.isConnected) {
          holdReaderOnOlderPage(scrollElement);
        }
      });
    };
    scrollElement.addEventListener("wheel", stopForInput, { passive: true });
    scrollElement.addEventListener("touchstart", stopForInput, { passive: true });
    scrollElement.addEventListener("touchmove", stopForInput, { passive: true });
    const stopForPointer = (): void => {
      release();
      if (reanchorFrame !== undefined) cancelAnimationFrame(reanchorFrame);
      endPointerGesture?.();
      // While the reader drags through older messages, the first measurements of rows
      // above the pointer must not change the scroll position set by the reader.
      const adjust = virtualizer.shouldAdjustScrollPositionOnItemSizeChange;
      virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
      const finish = (): void => {
        endPointerGesture?.();
        if (options.loadingOlder?.() && !releaseOlderPage && scrollElement.isConnected) {
          reanchorFrame = requestAnimationFrame(() => {
            reanchorFrame = undefined;
            if (options.loadingOlder?.() && !releaseOlderPage && scrollElement.isConnected) {
              holdReaderOnOlderPage(scrollElement);
            }
          });
        }
      };
      endPointerGesture = () => {
        virtualizer.shouldAdjustScrollPositionOnItemSizeChange = adjust;
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        endPointerGesture = undefined;
      };
      window.addEventListener("pointerup", finish, { once: true });
      window.addEventListener("pointercancel", finish, { once: true });
    };
    scrollElement.addEventListener("pointerdown", stopForPointer, { passive: true });
    scrollElement.addEventListener("keydown", stopForInput);
    function release(): void {
      if (releaseOlderPage !== release) return;
      releaseOlderPage = undefined;
      resizeObserver.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      scrollElement.removeEventListener("wheel", stopForInput);
      scrollElement.removeEventListener("touchstart", stopForInput);
      scrollElement.removeEventListener("touchmove", stopForInput);
      scrollElement.removeEventListener("pointerdown", stopForPointer);
      scrollElement.removeEventListener("keydown", stopForInput);
    }
    releaseOlderPage = release;
  };
  const virtualizer = new Virtualizer<TScrollElement, TItemElement>({
    count: 0,
    getScrollElement: options.getScrollElement,
    estimateSize: options.estimateSize,
    getItemKey: options.getItemKey,
    observeElementRect,
    observeElementOffset,
    measureElement: (element, entry, instance) => {
      syncScrollEndThreshold(instance);
      // A new row gets its ResizeObserver size before paint. A read of its height when it mounts
      // lays out the page again while the chat still renders. The size that the virtualizer has now
      // changes nothing, so the first real size stays a first measurement.
      // A hidden chat, such as the one under the chat list of a phone, reports a size of 0 for each
      // row. Its sizes from before stay, so the rows and the reader's place are the same when it shows.
      // The observer calls this after layout, so the read of the boxes does not lay out the page.
      if (!entry || element.getClientRects().length === 0) {
        const index = instance.indexFromElement(element);
        return (
          instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
          instance.measurementsCache[index]?.size ??
          instance.options.estimateSize(index)
        );
      }
      return measureRowElement(element, entry, instance);
    },
    scrollToFn: (offset, scroll, instance) => {
      const element = instance.scrollElement;
      if (releaseOlderPage) {
        if (options.stickToLatest?.()) releaseOlderPage();
        else if (!untrack(virtualized)) return;
      }
      if (element && scroll.adjustments !== undefined && options.stickToLatest?.()) {
        // Rows end above the activity line. An estimate correction that follows the last row
        // leaves that line below the view, then the chat's own follow pulls back to the real
        // bottom, and the two move the chat up and down while a turn runs.
        if (options.followLatest) {
          options.followLatest(element);
          return;
        }
        elementScroll(element.scrollHeight - element.clientHeight, { ...scroll, adjustments: 0 }, instance);
        return;
      }
      elementScroll(offset, scroll, instance);
    },
    overscan: OVERSCAN_ROWS,
    anchorTo: "end",
    followOnAppend: "auto",
    scrollEndThreshold: SCROLL_END_THRESHOLD,
    initialRect: { width: 1, height: 600 },
  });
  const virtualized = createMemo((previous?: boolean) => {
    const count = options.count();
    return previous ? count > STATIC_CHAT_LIMIT - STATIC_CHAT_RETURN : count > STATIC_CHAT_LIMIT;
  });
  let refreshQueued = false;
  const detachedRows = new Set<TItemElement>();
  let attachmentObserver: ResizeObserver | undefined;
  let disposed = false;

  function observeDetachedRow(row: TItemElement): void {
    detachedRows.add(row);
    attachmentObserver ??= new ResizeObserver(measureAttachedRows);
    attachmentObserver.observe(row, { box: "border-box" });
  }

  function measureAttachedRows(): void {
    const scrollElement = options.getScrollElement();
    for (const row of detachedRows) {
      const rowIsCurrent = scrollElement?.contains(row);
      if (rowIsCurrent && !row.isConnected) continue;
      detachedRows.delete(row);
      attachmentObserver?.unobserve(row);
      if (rowIsCurrent) virtualizer.measureElement(row);
    }
    if (detachedRows.size === 0) {
      attachmentObserver?.disconnect();
      attachmentObserver = undefined;
    }
  }

  function removeUnmountedRows(): void {
    if (disposed) return;
    const scrollElement = options.getScrollElement();
    if (scrollElement && !scrollElement.isConnected) {
      // Removing a whole chat also disconnects its mounted rows.
      for (const row of virtualizer.elementsCache.values()) {
        if (scrollElement.contains(row)) observeDetachedRow(row);
      }
    }
    virtualizer.measureElement(null);
    if (detachedRows.size > 0) measureAttachedRows();
    // The virtualizer drops each row that leaves the document, also one that comes back. Solid does not
    // run the ref of that row again, so its size would stay the old one. Register only the lost rows.
    if (!scrollElement?.isConnected || virtualizer.elementsCache.size >= stableItems.size) return;
    for (const [key, { element }] of stableItems) {
      if (virtualizer.elementsCache.has(key)) continue;
      const row = element?.deref();
      if (row && scrollElement.contains(row) && options.getItemKey(virtualizer.indexFromElement(row)) === key) {
        virtualizer.measureElement(row);
      }
    }
  }

  let openingPage = false;
  let cancelOpeningStep: (() => void) | undefined;
  /**
   * A chat that opens draws only its last screen, so its text shows at once. After that frame it draws
   * the rows outside the screen, one for each frame, so a next click does not wait for all of them.
   */
  function startOpening(): void {
    cancelOpeningStep?.();
    openingPage = true;
    const step = (): void => {
      virtualizer.options.overscan = openingPage ? 1 : virtualizer.options.overscan + 1;
      openingPage = false;
      cancelOpeningStep = virtualizer.options.overscan < OVERSCAN_ROWS ? afterNextFrame(step) : undefined;
      refresh();
    };
    cancelOpeningStep = afterNextFrame(step);
  }
  /** All the rows around the screen draw from now on, as in a chat that is open for some time. */
  function endOpening(): void {
    if (!openingPage) return;
    openingPage = false;
    cancelOpeningStep?.();
    cancelOpeningStep = undefined;
    virtualizer.options.overscan = OVERSCAN_ROWS;
  }
  /** Whether a row on the screen is also in the new list: the chat is the same, and its first page moved. */
  function drawsRowOf(count: number): boolean {
    for (let index = count - 1; index >= 0; index -= 1) if (stableItems.has(options.getItemKey(index))) return true;
    return false;
  }
  const refresh = (): void => {
    const measured = virtualizer.getVirtualItems();
    const count = options.count();
    if (openingPage && !options.openAtEnd?.()) endOpening();
    let items = measured;
    if (!untrack(virtualized) || measured.length === 0) {
      endOpening();
      items = fallbackItems(count, options.estimateSize, options.getItemKey, options.scrollMargin());
    } else if (openingPage && virtualizer.measurementsCache.length === count) {
      // Until the chat follows its latest message, the scroll offset is zero or the one of the chat
      // before it. The rows there would be built and discarded.
      items = lastScreen(virtualizer.measurementsCache, virtualizer.scrollRect?.height ?? 0, virtualizer.itemSizeCache);
    }
    const activeKeys = new Set(items.map((item) => item.key));
    const nextItems = items.map((item) => {
      const existing = stableItems.get(item.key);
      if (existing) {
        if (!virtualItemsEqual(existing.item, item)) existing.update(item);
        return existing.item;
      }
      const [stored, setStored] = createStore(Object.assign({}, item));
      stableItems.set(item.key, { item: stored, update: (next) => setStored(() => next) });
      return stored;
    });
    for (const key of stableItems.keys()) {
      if (!activeKeys.has(key)) stableItems.delete(key);
    }
    if (virtualizer.itemSizeCache.size > MAX_ITEM_SIZE_CACHE_ENTRIES) {
      for (const key of virtualizer.itemSizeCache.keys()) {
        if (virtualizer.itemSizeCache.size <= MAX_ITEM_SIZE_CACHE_ENTRIES) break;
        if (!activeKeys.has(key)) virtualizer.itemSizeCache.delete(key);
      }
    }
    setVirtualItems((current) =>
      current.length === nextItems.length && current.every((item, index) => item === nextItems[index])
        ? current
        : nextItems,
    );
    setTotalSize(virtualizer.getTotalSize() || count * options.estimateSize(0));
    // SolidJS `ref` callbacks never invoke with `null` on unmount, so `@tanstack/virtual-core`'s
    // `elementsCache` + `ResizeObserver` otherwise pin every unmounted `.virtual-chat-row` subtree
    // forever across scrolls and agent switches (measured at 114k-567k leaked DOM nodes).
    // Calling `measureElement(null)` after the DOM update evicts and unobserves every disconnected node.
    removeUnmountedRows();
    queueMicrotask(removeUnmountedRows);
  };

  const scheduleRefresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refresh();
    });
  };

  createEffect(
    () => {
      const count = options.count();
      return {
        count,
        keyVersion: options.keyVersion(),
        scrollMargin: options.scrollMargin(),
        loadingOlder: options.loadingOlder?.() === true,
      };
    },
    ({ count, scrollMargin, loadingOlder }) => {
      // The virtualizer calls `getItemKey` here; `keyVersion` above is what tracks the keys.
      untrack(() => {
        const firstKey = count > 0 ? options.getItemKey(0) : undefined;
        const olderPage =
          firstRowKey !== undefined &&
          firstKey !== firstRowKey &&
          rowKeyFollows(firstRowKey, count, options.getItemKey);
        // The rows can arrive before the chat is ready. Check the opening position
        // in the queued refresh, after the pending changes for this page have settled.
        if (loadingOlder || olderPage) endOpening();
        else if (firstRowKey !== firstKey && options.openAtEnd && !drawsRowOf(count)) startOpening();
        firstRowKey = firstKey;
        const scrollElement = options.getScrollElement();
        const awayFromLatest =
          scrollElement !== null &&
          scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight > SCROLL_END_THRESHOLD;
        if (
          (loadingOlder || olderPage) &&
          !releaseOlderPage &&
          !endPointerGesture &&
          scrollElement &&
          awayFromLatest &&
          !options.stickToLatest?.()
        ) {
          holdReaderOnOlderPage(scrollElement);
        }
        syncScrollEndThreshold(virtualizer);
        virtualizer.setOptions({
          ...virtualizer.options,
          // A reader who does not follow is never at the end (see `syncScrollEndThreshold`). Without a
          // follow behavior, the virtualizer does not lay out the page to read where the end is.
          // A chat that follows the end itself gets no jump from here either.
          followOnAppend: options.followLatest || options.stickToLatest?.() === false ? false : "auto",
          count,
          getScrollElement: options.getScrollElement,
          estimateSize: options.estimateSize,
          getItemKey: options.getItemKey,
          scrollMargin,
          onChange: (instance) => {
            scheduleRefresh();
            untrack(() => options.onChange?.(instance));
          },
        });
        virtualizer._willUpdate();
      });
      scheduleRefresh();
    },
  );

  onSettled(() => {
    const cleanup = virtualizer._didMount();
    virtualizer._willUpdate();
    scheduleRefresh();
    return () => {
      disposed = true;
      cancelOpeningStep?.();
      releaseOlderPage?.();
      if (reanchorFrame !== undefined) cancelAnimationFrame(reanchorFrame);
      endPointerGesture?.();
      attachmentObserver?.disconnect();
      detachedRows.clear();
      virtualizer.measureElement(null);
      virtualizer.elementsCache.clear();
      virtualizer.itemSizeCache.clear();
      cleanup();
    };
  });

  return {
    getVirtualItems: () => {
      return virtualItems();
    },
    getTotalSize: totalSize,
    isVirtualized: virtualized,
    measureElement: (element) => {
      if (!element) {
        virtualizer.measureElement(null);
        return;
      }
      // Solid can run a ref before data-index and the row contents are committed.
      queueMicrotask(() => {
        if (disposed || !options.getScrollElement()?.contains(element)) return;
        const record = stableItems.get(options.getItemKey(virtualizer.indexFromElement(element)));
        if (record) record.element = new WeakRef(element);
        if (element.isConnected) {
          virtualizer.measureElement(element);
          return;
        }
        // A chat can finish rendering before its container enters the document.
        // Register these rows once attached so ResizeObserver can measure them.
        observeDetachedRow(element);
      });
    },
    scrollMargin: options.scrollMargin,
    itemStart: (index) => virtualizer.measurementsCache[index]?.start,
    scrollToIndex: (index, scroll) => {
      releaseOlderPage?.();
      virtualizer.scrollToIndex(index, { align: "start", behavior: scroll?.smooth ? "smooth" : "auto" });
    },
    scrollToOffset: (offset) => {
      releaseOlderPage?.();
      virtualizer.scrollToOffset(offset, { align: "start", behavior: "auto" });
    },
  };
}

/* The reader is at the start of the loaded transcript when the first rows are on the screen. */
const HISTORY_BOUNDARY_ROWS = 5;
const HISTORY_BOUNDARY_DISTANCE = 80;

/**
 * Whether the reader has reached the start of the loaded transcript, which is what asks the chat
 * for the next older page.
 *
 * Both the distance and the row index are needed. A transcript that is short against its viewport
 * renders its first row at every scroll position, so the row index alone reports the boundary
 * while the reader sits at the newest message: the chat then pages in its history under a reply
 * that is still arriving, and each page moves the transcript under the reader. The distance alone
 * reports the boundary in a virtualized transcript that keeps its first row far above the screen.
 *
 * A chat that follows the latest message is on its way to the bottom, so the bottom is where the
 * reader is. A chat that opens paints at the top for a frame before its follow lands, and a slow
 * server then sends an older page that nobody asked for. While it arrives, the transcript moves.
 */
export function chatHistoryBoundaryReached(
  scrollElement: HTMLElement | undefined,
  firstRenderedIndex: number,
  followsLatest = false,
): boolean {
  // A hidden chat, such as the one under the chat list of a phone, has no height and reads as the
  // top. It would ask for every older page in turn, and draw them, while nobody sees it.
  if (!scrollElement || scrollElement.clientHeight === 0) return false;
  const readerTop = followsLatest ? scrollElement.scrollHeight - scrollElement.clientHeight : scrollElement.scrollTop;
  return readerTop <= HISTORY_BOUNDARY_DISTANCE && firstRenderedIndex <= HISTORY_BOUNDARY_ROWS;
}

export function calculateChatScrollMargin(
  scrollElement: HTMLElement | undefined,
  virtualRoot: HTMLElement | undefined,
): number {
  if (!scrollElement || !virtualRoot) return 0;
  return Math.max(
    0,
    virtualRoot.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop,
  );
}

interface RowAnchor {
  key: VirtualItem["key"];
  element: Element;
  top: number;
}

function visibleRowAnchor(
  scrollElement: Element,
  rows: Iterable<[VirtualItem["key"], Element]>,
): RowAnchor | undefined {
  const view = scrollElement.getBoundingClientRect();
  let top: RowAnchor | undefined;
  for (const [key, element] of rows) {
    if (!element.isConnected) continue;
    const box = element.getBoundingClientRect();
    if (box.height === 0 || box.bottom <= view.top || box.top >= view.bottom) continue;
    const content = element.querySelector(".message-entry") ?? element;
    const contentTop = content.getBoundingClientRect().top - view.top;
    if (!top || contentTop < top.top) top = { key, element, top: contentTop };
  }
  return top;
}

/** The height that a row without a measured size counts for: a short message with its space. */
const SHORT_ROW_PX = 64;

/** The rows at the end of the chat that fill a screen, also when the rows without a measured size are short. */
function lastScreen(
  rows: readonly VirtualItem[],
  height: number,
  measuredSizes: ReadonlyMap<VirtualItem["key"], number>,
): VirtualItem[] {
  let first = rows.length;
  let filled = 0;
  while (first > 0 && filled < height) {
    first -= 1;
    const row = rows[first];
    if (row) filled += measuredSizes.get(row.key) ?? SHORT_ROW_PX;
  }
  return rows.slice(first);
}

/** Runs `run` after the browser finished the next frame. A hidden page gets no frames, so there a timer runs it. */
function afterNextFrame(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (document.visibilityState === "hidden") {
    timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

function rowKeyFollows(
  key: VirtualItem["key"],
  count: number,
  getItemKey: (index: number) => VirtualItem["key"],
): boolean {
  for (let index = 1; index < count; index++) if (getItemKey(index) === key) return true;
  return false;
}

function virtualItemsEqual(left: VirtualItem, right: VirtualItem): boolean {
  return (
    left.key === right.key &&
    left.index === right.index &&
    left.start === right.start &&
    left.end === right.end &&
    left.size === right.size &&
    left.lane === right.lane
  );
}

function fallbackItems(
  count: number,
  estimateSize: (index: number) => number,
  getItemKey: (index: number) => string | number,
  scrollMargin: number,
): VirtualItem[] {
  const startIndex = count <= 100 ? 0 : Math.max(0, count - 10);
  return Array.from({ length: count - startIndex }, (_, offset): VirtualItem => {
    const index = startIndex + offset;
    const size = estimateSize(index);
    const start = scrollMargin + index * size;
    return { key: getItemKey(index), index, start, end: start + size, size, lane: 0 };
  });
}
